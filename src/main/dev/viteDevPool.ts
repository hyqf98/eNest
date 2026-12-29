/** 同一工作区可显式共用少量 Node 进程。每份租用只控制一个独立端口上的 Vite 实例。 */
import { randomUUID } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import { readFile, realpath } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import type { DevCommandSpec } from '@shared/types/plugin/development'
import { detectDevWorkspace } from './devCommandResolver'
import { killTree, pipeOutput, spawnCommand } from './devSpawn'

const MAX_GROUPS = 2
const RUNNER = 'scripts/vite-pool.mjs'
const PREFIX = '@enest-vite '
const groups = new Set<ViteGroup>()
type Log = (level: 'info' | 'warn', text: string) => void

/** 只有直接属于持锁工作区且使用约定命令的源码才能参加。自定义启动环境仍由原命令处理。 */
async function findWorkspace(sourcePath: string, url: string, start: DevCommandSpec) {
  if (start.kind !== 'script' || start.command !== 'dev' || start.manager !== 'npm' || start.env || start.portArgs) return
  const declared = new URL(url)
  if (!declared.port || url !== 'http://127.0.0.1:' + declared.port + '/') return
  const { root, manager } = await detectDevWorkspace(sourcePath)
  if (root === sourcePath || manager !== 'npm') return
  const project = relative(root, sourcePath).split(sep).join('/')
  if (!/^[\w-]+\/[\w-]+$/.test(project)) return
  try {
    const [workspaceJson, packageJson, directory, source, runner] = await Promise.all([
      readFile(join(root, 'package.json'), 'utf8'), readFile(join(sourcePath, 'package.json'), 'utf8'),
      realpath(root), realpath(sourcePath), realpath(join(root, RUNNER))
    ])
    const workspace = JSON.parse(workspaceJson)
    const pkg = JSON.parse(packageJson)
    if (workspace.enest?.vitePool !== true || !Array.isArray(workspace.workspaces)
      || !workspace.workspaces.includes(project.split('/')[0] + '/*')
      || source !== join(directory, project) || runner !== join(directory, RUNNER)) return
    if (pkg.enest?.dev !== undefined || pkg.scripts?.predev || pkg.scripts?.postdev
      || pkg.scripts?.dev !== 'vite --host 127.0.0.1 --port ' + declared.port + ' --strictPort') return
    return { directory, project }
  } catch { return undefined }
}

interface Member {
  log: Log
  listening: (ok: boolean) => void
  closed: () => void
  stopping: boolean
}

export interface ViteService {
  getPid: () => number | undefined
  listening: Promise<boolean>
  close: Promise<void>
  stop: () => void
}

/** 开发脚本仅获得普通命令行环境和私有输入管道，不能调用 Electron 宿主接口。 */
function workerEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  const allowed = new Set([
    'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'TZ', 'USERPROFILE',
    'APPDATA', 'LOCALAPPDATA', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'SYSTEMDRIVE',
    'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY'
  ])
  for (const [key, value] of Object.entries(process.env)) {
    if (allowed.has(key.toUpperCase()) || /^(LC_|XDG_|VITE_)/.test(key)) env[key] = value
  }
  return env
}

class ViteGroup {
  private readonly members = new Map<string, Member>()
  private readonly spawning = new AbortController()
  private readonly started: Promise<void>
  private child?: ChildProcess
  private deadline?: ReturnType<typeof setTimeout>

  constructor(readonly directory: string, log: Log, onSpawn: () => void) {
    const commands = [{ command: 'node', args: [RUNNER] }]
    if (process.platform !== 'win32') commands.push({
      command: process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash', args: ['-lc', 'exec node ' + RUNNER]
    })
    this.started = spawnCommand(directory, commands, workerEnvironment(), text => log('warn', text), {
      pipeInput: true, signal: this.spawning.signal
    }).then(child => {
      if (!child) { this.finish(); return }
      this.child = child
      let replied = false
      let startupError = ''
      child.once('exit', () => { groups.delete(this) })
      child.once('close', () => {
        this.finish()
        if (!replied && startupError) log('warn', startupError)
      })
      child.stdin?.on('error', () => this.terminate())
      onSpawn()
      pipeOutput(child, (level, line) => {
        if (level === 'info' && line.startsWith(PREFIX)) {
          replied = true
          this.receive(line.slice(PREFIX.length))
        } else if (!replied && level === 'warn' && startupError.length < 800) {
          // 脚本顶层加载失败时还没有请求标识，给创建组的插件保留一条有界诊断。
          startupError = (startupError + ' ' + line).trim().slice(0, 800)
        }
      })
      if (!groups.has(this)) this.terminate()
    }).catch(error => {
      log('warn', String(error))
      this.terminate()
      if (!this.child) this.finish()
    })
  }

  get size() { return this.members.size }
  get draining() { return !!this.deadline }

  add(project: string, port: number, log: Log): ViteService {
    const key = randomUUID()
    let listening!: Member['listening']
    let closed!: Member['closed']
    const ready = new Promise<boolean>(resolve => { listening = resolve })
    const close = new Promise<void>(resolve => { closed = resolve })
    const member = { log, listening, closed, stopping: false }
    this.members.set(key, member)
    let sent = false
    void this.started.then(() => {
      if (member.stopping || !this.members.has(key) || this.spawning.signal.aborted) return
      sent = true
      this.send({ key, action: 'start', project, port })
    })
    return {
      getPid: () => this.members.has(key) && this.child?.exitCode === null && this.child.signalCode === null ? this.child.pid : undefined,
      listening: ready, close,
      stop: () => {
        if (member.stopping || !this.members.has(key)) return
        member.stopping = true
        listening(false)
        if (!sent) { this.release(key); return }
        this.send({ key, action: 'stop' })
        this.checkDrain()
      }
    }
  }

  private send(message: object) {
    const input = this.child?.stdin
    if (!input?.writable) { this.terminate(); return }
    input.write(JSON.stringify(message) + '\n')
  }

  /** 组内仍有其他服务时，单个服务卡在关闭中也不能结束整组。退出应用时仍可找到正在排空的组。 */
  private checkDrain() {
    if (this.deadline || ![...this.members.values()].every(item => item.stopping)) return
    this.deadline = setTimeout(() => this.terminate(), 800)
    this.deadline.unref()
  }

  /** 只认本进程分配的本次请求标识。就绪消息只用于唤醒宿主的清单校验。 */
  private receive(line: string) {
    let reply
    try { reply = JSON.parse(line) } catch { return }
    const member = this.members.get(reply?.key)
    if (!member) return
    if (reply.type === 'closed') this.release(reply.key)
    else if (reply.type === 'listening') member.listening(true)
    else if ((reply.type === 'info' || reply.type === 'warn') && typeof reply.text === 'string') member.log(reply.type, reply.text)
  }

  private release(key: string) {
    const member = this.members.get(key)
    if (!member) return
    member.listening(false)
    // 最后一个服务还要等待自建进程树的输出管道关闭，防止下一代实例接管正在回收的端口。
    if (this.members.size === 1) { this.terminate(); return }
    this.members.delete(key)
    member.closed()
    this.checkDrain()
  }

  private finish() {
    groups.delete(this)
    if (this.deadline) clearTimeout(this.deadline)
    for (const member of this.members.values()) {
      member.listening(false)
      member.closed()
    }
    this.members.clear()
  }

  terminate() {
    groups.delete(this)
    if (this.deadline) clearTimeout(this.deadline)
    this.spawning.abort()
    if (this.child) killTree(this.child)
  }
}

export async function openViteService(sourcePath: string, url: string, port: number, start: DevCommandSpec,
  signal: AbortSignal, log: Log, onSpawn: () => void): Promise<ViteService | undefined> {
  const workspace = await findWorkspace(sourcePath, url, start)
  if (!workspace || signal.aborted) return
  const candidates = [...groups].filter(group => group.directory === workspace.directory && !group.draining)
  const group = candidates.length < MAX_GROUPS ? new ViteGroup(workspace.directory, log, onSpawn)
    : candidates.reduce((a, b) => a.size <= b.size ? a : b)
  groups.add(group)
  return group.add(workspace.project, port, log)
}

export function stopViteGroups(): void {
  for (const group of groups) group.terminate()
}
