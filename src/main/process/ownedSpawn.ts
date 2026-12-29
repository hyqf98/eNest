/**
 * ownedSpawn — 宿主自建子进程的通用启动、输出转发与整树终止。
 * 不关心命令的语义（开发服务、构建、依赖安装、git 都由调用方决定），只负责：
 * 候选命令回退、平台差异、取消信号，以及「只终止自己创建的进程」这一归属边界。
 *
 * 归属：只有经本模块 spawnCommand 创建的子进程才会进入 ownedChildren，
 * killTree 据此拒绝终止扫描发现的或已被回收的 PID，避免 PID 复用误杀。
 */
import { spawn, type ChildProcess } from 'node:child_process'

export interface SpawnCandidate {
  command: string
  args: string[]
  useShell?: boolean
}

interface OwnedChild {
  group: boolean
  exited: boolean
  stopping: boolean
  killing?: boolean
  killTimer?: ReturnType<typeof setTimeout>
}
const ownedChildren = new WeakMap<ChildProcess, OwnedChild>()
const KILL_DEADLINE_MS = 250
const MAX_OUTPUT_BYTES = 8 * 1024

/** 依次尝试候选命令（ENOENT 才前进）；取消后不再回退，迟到的 spawn 仍须回收。 */
export async function spawnCommand(
  cwd: string,
  candidates: SpawnCandidate[],
  env: NodeJS.ProcessEnv,
  onWarn: (message: string) => void,
  options: { signal?: AbortSignal; onChild?: (child: ChildProcess) => void; pipeInput?: boolean } = {}
): Promise<ChildProcess | null> {
  const isWin = process.platform === 'win32'
  return new Promise(resolve => {
    let settled = false
    let activeChild: ChildProcess | undefined
    const finish = (child: ChildProcess | null) => {
      if (settled) return
      settled = true
      options.signal?.removeEventListener('abort', abort)
      resolve(child)
    }
    const abort = () => {
      if (activeChild) killTree(activeChild)
      finish(null)
    }
    const attempt = (index: number) => {
      if (settled || options.signal?.aborted) { finish(null); return }
      const candidate = candidates[index]
      if (!candidate) {
        onWarn('启动命令不可用（未安装或不在 PATH）；请手动启动后重载')
        finish(null)
        return
      }
      let child: ChildProcess
      try {
        child = spawn(candidate.command, candidate.args, {
          cwd,
          detached: !isWin, // 只向这里创建的 posix 进程组发送组信号
          // 只有需要接收宿主命令的进程保留输入管道，普通命令仍在启动时得到 EOF。
          stdio: [options.pipeInput ? 'pipe' : 'ignore', 'pipe', 'pipe'],
          env,
          ...(candidate.useShell || isWin ? { shell: true, windowsHide: true } : {})
        })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') attempt(index + 1)
        else { onWarn(`启动开发命令失败：${String(error)}`); finish(null) }
        return
      }
      activeChild = child
      const ownership: OwnedChild = { group: !isWin, exited: false, stopping: false }
      ownedChildren.set(child, ownership)
      const exited = () => {
        ownership.exited = true
        if (ownership.killTimer) clearTimeout(ownership.killTimer)
      }
      child.once('exit', exited)
      child.once('close', exited)
      let spawned = false
      child.once('error', error => {
        // A failed signal/IPC operation is not evidence that a spawned child exited.
        if (spawned) return
        ownership.exited = true
        if (ownership.killTimer) clearTimeout(ownership.killTimer)
        if (settled || options.signal?.aborted) { finish(null); return }
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') attempt(index + 1)
        else { onWarn(`启动开发命令失败：${error.message}`); finish(null) }
      })
      child.once('spawn', () => {
        spawned = true
        if (ownership.stopping || options.signal?.aborted) { killTree(child); finish(null) }
        else finish(child)
      })
      // Ownership/output must be installed immediately, not after readiness polling.
      options.onChild?.(child)
      if (options.signal?.aborted) abort()
    }
    options.signal?.addEventListener('abort', abort, { once: true })
    attempt(0)
  })
}

/** 子进程 stdout/stderr 按行转发；无换行输出也只保留/转发有界尾部。 */
export function pipeOutput(child: ChildProcess, onLine: (level: 'info' | 'warn', text: string) => void): void {
  const tail = (text: string): string => {
    const bytes = Buffer.from(text, 'utf8')
    return bytes.length > MAX_OUTPUT_BYTES ? bytes.subarray(-MAX_OUTPUT_BYTES).toString('utf8') : text
  }
  for (const [stream, level] of [[child.stdout, 'info'], [child.stderr, 'warn']] as const) {
    if (!stream) continue
    stream.setEncoding('utf8')
    let buffer = ''
    const flush = () => {
      const text = tail(buffer).trim()
      buffer = ''
      if (text) onLine(level, text)
    }
    stream.on('data', (chunk: string) => {
      let start = 0
      let newline: number
      while ((newline = chunk.indexOf('\n', start)) !== -1) {
        buffer = tail(buffer + chunk.slice(start, newline))
        flush()
        start = newline + 1
      }
      buffer += chunk.slice(start)
      if (Buffer.byteLength(buffer, 'utf8') >= MAX_OUTPUT_BYTES) flush()
    })
    stream.once('end', flush)
  }
}

/** Never signal a discovered PID or an already-reaped group leader (PID/PGID reuse). */
export function killTree(child: ChildProcess): void {
  const ownership = ownedChildren.get(child)
  if (!ownership || ownership.exited || child.exitCode !== null || child.signalCode !== null) return
  ownership.stopping = true
  const pid = child.pid
  if (pid === undefined) return // spawn listener retries termination when the PID becomes available
  const alive = () => !ownership.exited && child.pid === pid && child.exitCode === null && child.signalCode === null
  if (process.platform === 'win32') {
    if (ownership.killing) return
    ownership.killing = true
    try {
      const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true })
      killer.once('error', () => { if (alive()) { try { child.kill() } catch { /* already gone */ } } })
    } catch { if (alive()) { try { child.kill() } catch { /* already gone */ } } }
  } else {
    try {
      if (ownership.group) process.kill(-pid, 'SIGTERM')
      else child.kill('SIGTERM')
    } catch { if (alive()) { try { child.kill('SIGTERM') } catch { /* already gone */ } } }
    if (!alive() || ownership.killTimer) return
    ownership.killTimer = setTimeout(() => {
      if (!alive()) return
      try {
        if (ownership.group) process.kill(-pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch { /* exit/close listeners own cleanup; never retry a reaped PID */ }
    }, KILL_DEADLINE_MS)
    ownership.killTimer.unref()
  }
}
