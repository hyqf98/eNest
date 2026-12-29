/**
 * Dev server 自动拉起与进程回收。
 * 自建进程从 spawn 返回起即登记；用户手动启动的服务只复用、不接管。
 * 新检出仓库没有 node_modules 时先自动执行一次包管理器 install，再拉起开发服务。
 */
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { net } from 'electron'
import { logInfo, writeLog } from '@main/logs/logService'
import { getRuntimeScope, type PluginRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { registerPluginProcess } from '@main/plugin/pluginOwnedProcesses'
import type { DevCommandSpec, DevPackageManager, DevPluginKind } from '@shared/types/plugin/development'
import type { PluginManifest } from '@shared/types/plugin/manifest'
import { buildSpawnCandidates, formatPortArgs, killTree, pipeOutput, spawnCommand } from './devSpawn'
import { detectDevWorkspace, workspaceDirectories } from './devCommandResolver'
import { mayHaveDevServer, releaseDevPort, reserveDevPort, viteDevUrls } from './devServerPorts'
import { openViteService, stopViteGroups } from './viteDevPool'

const READY_TIMEOUT_MS = 20_000
const POLL_INTERVAL_MS = 500
/** 拉起失败后的冷却期：避免 watcher 触发的每次重载都重新等待一次就绪超时 */
const RETRY_COOLDOWN_MS = 60_000
/** Only new process startup is bounded; already-running services never wait for a slot. */
const MAX_CONCURRENT_STARTS = 2
/** 自动依赖安装的最长等待：新机器冷装大依赖可能要几分钟，超时只放弃当次拉起 */
const INSTALL_TIMEOUT_MS = 10 * 60_000
/** 安装中途退出可能留下半个 node_modules，后续启动必须等一次安装成功才能复用。 */
type InstallResult = 'ready' | 'cancelled' | 'failed'
const workspaceInstalls = new Map<string, Promise<InstallResult> | 'ready' | 'incomplete'>()

export interface DevServerEnsureOptions {
  framework?: DevPluginKind
  signal?: AbortSignal
  isCurrent?: () => boolean
  /** 仅将本次实际创建的开发进程交给临时实例回收，外部服务和复用的进程不转移归属。 */
  onStarted?: (release: () => Promise<void>) => void
  /** Internal diagnostic label, never a path, URL or command. */
  reason?: string
  /** Explicit user retry may bypass a previous startup failure's cooldown. */
  retry?: boolean
}

class DevServerRetirementError extends Error {
  constructor() {
    super('Previous development process tree exit was not confirmed; retry after it has stopped')
    this.name = 'DevServerRetirementError'
  }
}

interface ManagedServer {
  url: string
  getPid: () => number | undefined
  stop: () => void
  launch: Launch
  startupHint: AbortController
  ready: boolean
  exited: boolean
  closed: boolean
  close: Promise<void>
}
interface Launch {
  controller: AbortController
  scope?: PluginRuntimeScope
  promise: Promise<string | null>
  children: Set<ManagedServer>
  reservedPort?: number
  finished: boolean
  cancelRequested: boolean
  detach: () => void
  options: DevServerEnsureOptions
  startedAt: number
  queueMs: number
  reason: string
}
interface StartWaiter {
  launch: Launch
  grant: () => void
  cancel: () => void
}
const managed = new Map<string, Set<ManagedServer>>()
const pending = new Map<string, Launch>()
const lastFailedAt = new Map<string, number>()
const startQueue: StartWaiter[] = []
let activeStarts = 0
let spawnedTotal = 0

/** A listening port alone does not identify a plugin development server. */
export async function matchesDevelopmentServer(url: string, pluginId: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const timeout = AbortSignal.timeout(1200)
    const response = await net.fetch(new URL('plugin.json', url).href, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'error', credentials: 'omit' })
    if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 65536) return false
    const reader = response.body?.getReader()
    if (!reader) return false
    const chunks: Uint8Array[] = []
    let length = 0
    try {
      while (true) {
        const part = await reader.read()
        if (part.done) break
        length += part.value.length
        if (length > 65536) return false
        chunks.push(part.value)
      }
    } finally { await reader.cancel().catch(() => undefined) }
    const manifest = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Partial<PluginManifest>
    return manifest.id === pluginId && manifest.main === 'index.html'
  } catch { return false }
}

function emitLog(pluginId: string, level: 'info' | 'warn', message: string): void {
  writeLog({ kind: 'runtime', level, source: 'dev-server', pluginId, message: message.slice(0, 2000) })
}

function requestCurrent(options: DevServerEnsureOptions): boolean {
  if (options.signal?.aborted) return false
  try { return options.isCurrent?.() !== false }
  catch { return false }
}

function requestCancelled(launch: Launch): boolean {
  return launch.cancelRequested || !!launch.scope && (!launch.scope.isCurrent() || launch.scope.signal.aborted)
    || !launch.finished && !requestCurrent(launch.options)
}

function cancelled(launch: Launch): boolean {
  return launch.controller.signal.aborted || requestCancelled(launch)
}

function cancellationError(): Error {
  const error = new Error('Development service startup cancelled')
  error.name = 'AbortError'
  return error
}

function assertCurrent(launch: Launch): void {
  if (!requestCancelled(launch)) return
  stopLaunch(launch)
  throw cancellationError()
}

function stopLaunch(launch: Launch, cancelledByCaller = true): void {
  if (cancelledByCaller) launch.cancelRequested = true
  launch.controller.abort()
  for (const server of launch.children) server.stop()
}

function drainStarts(): void {
  while (activeStarts < MAX_CONCURRENT_STARTS && startQueue.length) {
    const waiter = startQueue.shift()!
    if (cancelled(waiter.launch)) waiter.cancel()
    else waiter.grant()
  }
}

function acquireStartSlot(pluginId: string, launch: Launch): Promise<() => void> {
  assertCurrent(launch)
  const queuedAt = performance.now()
  return new Promise((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setInterval> | undefined
    const cleanup = () => {
      if (timer) clearInterval(timer)
      launch.controller.signal.removeEventListener('abort', waiter.cancel)
      const index = startQueue.indexOf(waiter)
      if (index !== -1) startQueue.splice(index, 1)
      launch.queueMs += Math.round(performance.now() - queuedAt)
    }
    const waiter: StartWaiter = {
      launch,
      cancel: () => {
        if (settled) return
        settled = true
        cleanup()
        reject(cancellationError())
        drainStarts()
      },
      grant: () => {
        if (settled) return
        if (cancelled(launch)) { waiter.cancel(); return }
        settled = true
        cleanup()
        activeStarts++
        let released = false
        resolve(() => {
          if (released) return
          released = true
          activeStarts--
          drainStarts()
        })
      }
    }
    launch.controller.signal.addEventListener('abort', waiter.cancel, { once: true })
    startQueue.push(waiter)
    if (activeStarts >= MAX_CONCURRENT_STARTS) {
      logInfo('dev', `${pluginId}: dev server queued reason=${launch.reason} active=${activeStarts}/${MAX_CONCURRENT_STARTS} queued=${startQueue.length}`)
      // A generation guard may retire without an AbortSignal event.
      timer = setInterval(() => { if (cancelled(launch)) stopLaunch(launch) }, POLL_INTERVAL_MS)
      timer.unref()
    }
    drainStarts()
  })
}

/** 同一开发服务或同一工作区安装的等待者可以单独退出，只有发起者才能停止对应进程。 */
function waitForPending<T>(pending: Promise<T>, options: DevServerEnsureOptions): Promise<T> {
  if (!requestCurrent(options)) return Promise.reject(cancellationError())
  if (!options.signal && !options.isCurrent) return pending
  return new Promise((resolve, reject) => {
    const abort = () => reject(cancellationError())
    options.signal?.addEventListener('abort', abort, { once: true })
    void pending.then(value => {
      if (requestCurrent(options)) resolve(value)
      else reject(cancellationError())
    }, reject).finally(() => options.signal?.removeEventListener('abort', abort))
  })
}

async function waitForClose(server: ManagedServer): Promise<void> {
  if (server.closed) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([server.close, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DevServerRetirementError()), 1500) })])
  } finally { if (timer) clearTimeout(timer) }
}

/** 按服务登记归属。多个服务可共用诊断进程号，停止操作只交给本次启动的所有者。 */
function trackServer(pluginId: string, url: string, launch: Launch, getPid: ManagedServer['getPid'], stop: () => void) {
  let resolveClose!: () => void
  const close = new Promise<void>(resolve => { resolveClose = resolve })
  const startupHint = new AbortController()
  const server: ManagedServer = { url, getPid, stop, launch, close, startupHint, ready: false, exited: false, closed: false }
  launch.children.add(server)
  const servers = managed.get(pluginId) ?? new Set<ManagedServer>()
  managed.set(pluginId, servers)
  servers.add(server)
  const unregister = registerPluginProcess({
    pluginId, generation: launch.scope?.owner.generation, kind: 'development',
    getPid: () => server.exited || server.closed ? undefined : getPid(),
    stop: async () => { stopLaunch(launch); await waitForClose(server) }
  })
  const finished = () => {
    if (server.closed) return
    server.closed = true
    startupHint.abort()
    unregister()
    servers.delete(server)
    launch.children.delete(server)
    if (managed.get(pluginId) === servers && !servers.size) managed.delete(pluginId)
    if (launch.finished && !launch.children.size) launch.detach()
    resolveClose()
  }
  return { server, finished }
}

function trackChild(pluginId: string, url: string, child: ChildProcess, launch: Launch): ManagedServer {
  const { server, finished } = trackServer(pluginId, url, launch, () => child.pid, () => killTree(child))
  const { startupHint } = server
  const origin = new URL(url).origin
  let spawned = false
  child.once('spawn', () => { spawned = true; spawnedTotal++; if (cancelled(launch)) killTree(child) })
  child.once('exit', () => { server.exited = true; startupHint.abort() })
  child.once('error', () => {
    // A spawn failure owns no OS process. A post-spawn error still needs real exit/close.
    if (!spawned && child.pid === undefined) finished()
    else stopLaunch(launch, false)
  })
  // Keep the tree record until stdio also closes: a reaped wrapper can leave descendants.
  // Never signal its former PID/PGID after exit; a missing close is reported, not guessed.
  child.once('close', finished)
  pipeOutput(child, (level, text) => {
    // 启动日志只唤醒一次探测。需要读到同一插件的清单才能放行，输出本身不授予任何信任。
    if (!server.ready && !startupHint.signal.aborted && (text.includes(origin) || text.includes('ready in '))) startupHint.abort()
    emitLog(pluginId, level, text)
  })
  if (cancelled(launch)) killTree(child)
  return server
}

function pause(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
    const timer = setTimeout(done, POLL_INTERVAL_MS)
    signal.addEventListener('abort', done, { once: true })
  })
}

/** 组内服务要先确认自己的监听成功，再走原有的清单校验。失败时等端口释放后再启动独立命令。 */
async function startPooledVite(pluginId: string, sourcePath: string, declaredUrl: string, targetUrl: string,
  port: number, start: DevCommandSpec, launch: Launch): Promise<ManagedServer | undefined> {
  if (launch.options.framework !== 'vite') return
  const service = await openViteService(sourcePath, declaredUrl, port, start, launch.controller.signal,
    (level, text) => emitLog(pluginId, level, text), () => { spawnedTotal++ })
  if (!service) return
  const { server, finished } = trackServer(pluginId, targetUrl, launch, service.getPid, service.stop)
  void service.close.then(finished)
  const guard = setInterval(() => { if (cancelled(launch)) stopLaunch(launch) }, POLL_INTERVAL_MS)
  const timeout = AbortSignal.timeout(READY_TIMEOUT_MS)
  timeout.addEventListener('abort', service.stop, { once: true })
  try {
    if (cancelled(launch)) service.stop()
    if (await service.listening) {
      const signal = AbortSignal.any([launch.controller.signal, timeout, server.startupHint.signal])
      while (!signal.aborted && service.getPid() && !cancelled(launch)) {
        const matches = await matchesDevelopmentServer(targetUrl, pluginId, signal)
        if (matches && !signal.aborted && service.getPid() && !cancelled(launch)) {
          emitLog(pluginId, 'info', '已连接工作区共享 Vite 进程')
          return server
        }
        await pause(signal)
      }
    }
    service.stop()
    await waitForClose(server)
    if (!cancelled(launch)) emitLog(pluginId, 'warn', '工作区 Vite 服务未能启动，正在使用插件自己的启动命令')
  } finally {
    clearInterval(guard)
    timeout.removeEventListener('abort', service.stop)
  }
}

function markReady(pluginId: string, server: ManagedServer): string {
  server.ready = true
  lastFailedAt.delete(pluginId)
  logInfo('dev', `${pluginId}: dev server started pid=${server.getPid()} url=${server.url} spawnedTotal=${spawnedTotal}`)
  emitLog(pluginId, 'info', `开发服务已就绪 ${server.url}，框架 HMR 生效`)
  return server.url
}

async function launchAndWait(pluginId: string, sourcePath: string, declaredUrl: string, start: DevCommandSpec, launch: Launch): Promise<string | null> {
  let targetUrl = declaredUrl
  let extraArgs: string[] = []
  const declared = new URL(declaredUrl)
  const declaredPort = Number(declared.port || (declared.protocol === 'https:' ? 443 : 80))
  const targetPort = await reserveDevPort(declaredPort, launch.controller.signal)
  if (targetPort !== null) launch.reservedPort = targetPort
  if (cancelled(launch)) return null
  if (targetPort !== declaredPort) {
    // An external service may have appeared while this launch waited for a slot.
    if (await matchesDevelopmentServer(declaredUrl, pluginId, launch.controller.signal)) {
      if (cancelled(launch)) return null
      return declaredUrl
    }
    if (cancelled(launch)) return null
    if (targetPort === null) {
      emitLog(pluginId, 'warn', `端口 ${declaredPort} 被占用且附近无空闲端口，已回退`)
      lastFailedAt.set(pluginId, Date.now())
      return null
    }
    declared.port = String(targetPort)
    targetUrl = declared.toString()
    if (start.kind === 'script') extraArgs = formatPortArgs(start.portArgs, targetPort, start.manager)
    emitLog(pluginId, 'info', `声明端口 ${declaredPort} 被占用，改用 ${targetPort}`)
  }
  if (start.kind === 'raw') start = { ...start, command: start.command.replaceAll('{port}', String(targetPort)) }
  if (cancelled(launch)) return null
  // 新检出的源码没有 node_modules：先自动安装依赖，再拉服务（10 分钟上限）。
  if (!await ensureDependenciesInstalled(pluginId, sourcePath, start, launch)) {
    if (!cancelled(launch)) lastFailedAt.set(pluginId, Date.now())
    return null
  }
  if (cancelled(launch)) return null
  emitLog(pluginId, 'info', `开发服务未运行，正在启动 ${start.label} …`)
  logInfo('dev', `${pluginId}: dev server starting reason=${launch.reason} active=${activeStarts}/${MAX_CONCURRENT_STARTS} queued=${startQueue.length} queueMs=${launch.queueMs}`)
  const pooled = await startPooledVite(pluginId, sourcePath, declaredUrl, targetUrl, targetPort, start, launch)
  if (cancelled(launch)) { stopLaunch(launch); return null }
  if (pooled) return markReady(pluginId, pooled)
  const env = { ...process.env, ...start.env, ENEST_DEV_PORT: String(targetPort) }
  let server: ManagedServer | undefined
  const child = await spawnCommand(sourcePath, buildSpawnCandidates(start, extraArgs), env, warn => emitLog(pluginId, 'warn', warn), {
    signal: launch.controller.signal,
    onChild: child => { server = trackChild(pluginId, targetUrl, child, launch) }
  })
  if (cancelled(launch)) { if (child) killTree(child); return null }
  if (!child || !server) { lastFailedAt.set(pluginId, Date.now()); return null }
  const deadline = Date.now() + READY_TIMEOUT_MS
  // 服务可能在上一轮连接等待或休眠期间才开始监听，收到提示后立即发起一次新的身份校验。
  const untilHint = AbortSignal.any([launch.controller.signal, server.startupHint.signal])
  while (!cancelled(launch) && Date.now() < deadline) {
    if (server.exited || server.closed || child.exitCode !== null || child.signalCode !== null) {
      emitLog(pluginId, 'warn', '开发服务主进程已退出（端口被占用或依赖未安装？）；后代仍需等待管道关闭确认')
      stopLaunch(launch, false)
      lastFailedAt.set(pluginId, Date.now())
      return null
    }
    const signal = untilHint.aborted ? launch.controller.signal : untilHint
    const ready = await matchesDevelopmentServer(targetUrl, pluginId, signal)
    if (cancelled(launch)) return null
    if (ready && !server.exited && !server.closed) return markReady(pluginId, server)
    await pause(signal)
  }
  if (!cancelled(launch)) {
    emitLog(pluginId, 'warn', `开发服务 ${READY_TIMEOUT_MS / 1000}s 内未就绪，已停止并回退；${RETRY_COOLDOWN_MS / 1000}s 内不再自动重试`)
    lastFailedAt.set(pluginId, Date.now())
  }
  stopLaunch(launch, false)
  return null
}

/**
 * 依赖就位检测：插件目录声明了 package.json 依赖却没有可解析的 node_modules。
 * workspace 成员的依赖装在持锁的仓库根（向上 4 级与锁文件检测层级一致）。
 */
async function dependencyState(sourcePath: string, start: DevCommandSpec): Promise<'unmanaged' | 'present' | 'missing'> {
  if (start.kind === 'raw') return 'unmanaged'
  const present = (path: string) => access(path).then(() => true, () => false)
  if (!await present(join(sourcePath, 'package.json'))) return 'unmanaged'
  for (const directory of workspaceDirectories(sourcePath)) {
    if (await present(join(directory, 'node_modules'))) return 'present'
  }
  return 'missing'
}

/** 同一持锁目录串行安装。发起者被取消时，仍有效的等待者在旧进程关闭后重新竞争归属。 */
async function ensureDependenciesInstalled(pluginId: string, sourcePath: string, start: DevCommandSpec, launch: Launch): Promise<boolean> {
  const state = await dependencyState(sourcePath, start)
  if (state === 'unmanaged' || state === 'present' && !workspaceInstalls.size) return true
  const { root: installRoot, manager: detected } = await detectDevWorkspace(sourcePath)
  const key = process.platform === 'win32' ? installRoot.toLowerCase() : installRoot
  // 切换启动目标只会使代次守卫失效，未必有中止事件。安装或等待时也要及时归还启动名额和端口。
  const guard = setInterval(() => { if (cancelled(launch)) stopLaunch(launch) }, POLL_INTERVAL_MS)
  guard.unref()
  try {
    while (!cancelled(launch)) {
      const existing = workspaceInstalls.get(key)
      if (existing === 'ready') return true
      if (existing && existing !== 'incomplete') {
        const result = await waitForPending(existing, { signal: launch.controller.signal })
        if (result === 'cancelled') continue
        return result === 'ready'
      }
      if (state === 'present' && !existing) return true
      const attempt = installDependencies(pluginId, installRoot, start.manager ?? detected, launch)
      workspaceInstalls.set(key, attempt)
      let result: InstallResult = 'failed'
      try {
        result = await attempt
        return result === 'ready'
      } finally {
        workspaceInstalls.set(key, result === 'ready' ? 'ready' : 'incomplete')
      }
    }
    return false
  } finally { clearInterval(guard) }
}

async function installDependencies(pluginId: string, installRoot: string, manager: DevPackageManager, launch: Launch): Promise<InstallResult> {
  const command = `${manager} install`
  emitLog(pluginId, 'info', `正在 ${installRoot} 执行 ${command} 安装依赖…`)
  logInfo('dev', `${pluginId}: auto install dependencies root=${installRoot} manager=${manager}`)
  const { signal } = launch.controller
  let closed: Promise<number | null> | undefined
  // 安装是包管理器命令，不能拼成 npm run install。
  const candidates = buildSpawnCandidates({ kind: 'raw', command, label: command }, [])
  const child = await spawnCommand(installRoot, candidates, { ...process.env }, warn => emitLog(pluginId, 'warn', warn), {
    signal,
    onChild: child => {
      const abort = () => killTree(child)
      signal.addEventListener('abort', abort, { once: true })
      const unregister = registerPluginProcess({
        pluginId, generation: launch.scope?.owner.generation, kind: 'development',
        getPid: () => child.exitCode === null && child.signalCode === null ? child.pid : undefined,
        stop: () => stopLaunch(launch)
      })
      // 创建阶段就可能被取消。spawnCommand 会立即返回 null，但要等旧进程真正关闭后才能交接目录。
      closed = new Promise(resolve => child.once('close', () => {
        signal.removeEventListener('abort', abort)
        unregister()
        resolve(child.exitCode)
      }))
    }
  })
  if (child) pipeOutput(child, (level, text) => emitLog(pluginId, level, text))
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    if (child) killTree(child)
  }, INSTALL_TIMEOUT_MS)
  timer.unref()
  try {
    const code = await closed
    if (cancelled(launch)) return 'cancelled'
    if (!child || timedOut || code !== 0) {
      emitLog(pluginId, 'warn', `依赖安装未成功（退出码 ${code ?? 'unknown'}），请在该目录手动运行 ${command} 后重试`)
      return 'failed'
    }
    emitLog(pluginId, 'info', '依赖安装完成，正在启动开发服务…')
    return 'ready'
  } finally { clearTimeout(timer) }
}

/** 确保开发服务在线；pending 在任何异步探测前发布，停止可取消整个启动过程。 */
export function ensureDevServer(pluginId: string, sourcePath: string, url: string, start: DevCommandSpec, options: DevServerEnsureOptions = {}): Promise<string | null> {
  const running = pending.get(pluginId)
  if (running) return waitForPending(running.promise, options)
  const scope = getRuntimeScope(pluginId)
  const launch: Launch = {
    controller: new AbortController(), scope, promise: Promise.resolve(null), children: new Set(), finished: false, cancelRequested: false, detach: () => {},
    options, startedAt: performance.now(), queueMs: 0,
    reason: /^[a-z0-9_.-]{1,64}$/i.test(options.reason ?? '') ? options.reason! : 'prepare'
  }
  const abort = () => stopLaunch(launch)
  const detach = scope?.addDisposer(async () => {
    stopLaunch(launch)
    await Promise.all([...launch.children].map(waitForClose))
  })
  launch.detach = () => { scope?.signal.removeEventListener('abort', abort); detach?.() }
  scope?.signal.addEventListener('abort', abort, { once: true })
  options.signal?.addEventListener('abort', abort, { once: true })
  let outcome = 'failed'
  launch.promise = Promise.resolve().then(async () => {
    assertCurrent(launch)
    if (options.retry) lastFailedAt.delete(pluginId)
    // A cancelled prior preparation may settle before its owned process tree closes.
    // Do not mistake that retiring server for an external service or spawn a replacement.
    const retiring = [...managed.get(pluginId) ?? []].filter(server => cancelled(server.launch) || server.exited || !server.getPid())
    await Promise.all(retiring.map(waitForClose))
    assertCurrent(launch)
    const servers = managed.get(pluginId)
    const ready = [...servers ?? []].find(server => server.ready && !server.exited && !server.closed && server.getPid() && !cancelled(server.launch))
    if (ready) {
      const healthy = await matchesDevelopmentServer(ready.url, pluginId, launch.controller.signal)
      assertCurrent(launch)
      if (healthy && !ready.closed && !ready.exited && ready.getPid() && !cancelled(ready.launch)) {
        outcome = 'reused'
        return ready.url
      }
      // 组进程存活也可能只有这个端口已失联。显式重试只回收宿主登记的旧服务，确认关闭后再找外部服务。
      if (options.retry) {
        stopLaunch(ready.launch)
        await waitForClose(ready)
        assertCurrent(launch)
      }
    }
    if ((!ready || ready.closed || ready.url !== url) && await mayHaveDevServer(url) && await matchesDevelopmentServer(url, pluginId, launch.controller.signal)) {
      assertCurrent(launch)
      outcome = 'reused'
      return url
    }
    assertCurrent(launch)
    // Do not lose or replace an unconfirmed, still-retiring tree.
    if (managed.get(pluginId)?.size) return null
    if (options.framework === 'vite') {
      for (const candidate of await viteDevUrls(sourcePath, url)) {
        assertCurrent(launch)
        if (!await mayHaveDevServer(candidate) || !await matchesDevelopmentServer(candidate, pluginId, launch.controller.signal)) continue
        assertCurrent(launch)
        outcome = 'reused'
        emitLog(pluginId, 'info', `已连接此项目的开发服务 ${candidate}`)
        return candidate
      }
      assertCurrent(launch)
    }
    const failedAt = lastFailedAt.get(pluginId)
    if (failedAt !== undefined && Date.now() - failedAt < RETRY_COOLDOWN_MS) { outcome = 'cooldown'; return null }
    const release = await acquireStartSlot(pluginId, launch)
    try {
      assertCurrent(launch)
      if (managed.get(pluginId)?.size) return null
      const latestFailure = lastFailedAt.get(pluginId)
      if (latestFailure !== undefined && Date.now() - latestFailure < RETRY_COOLDOWN_MS) { outcome = 'cooldown'; return null }
      const result = await launchAndWait(pluginId, sourcePath, url, start, launch)
      assertCurrent(launch)
      if (result && launch.children.size) options.onStarted?.(async () => {
        if (!launch.children.size) return
        stopLaunch(launch)
        await Promise.all([...launch.children].map(waitForClose))
      })
      if (result) outcome = launch.children.size ? 'ready' : 'reused'
      return result
    } finally {
      if (launch.reservedPort !== undefined) releaseDevPort(launch.reservedPort)
      release()
    }
  }).catch(error => {
    const wasCancelled = requestCancelled(launch) || error instanceof Error && error.name === 'AbortError'
    stopLaunch(launch, wasCancelled)
    if (wasCancelled) { outcome = 'cancelled'; throw cancellationError() }
    emitLog(pluginId, 'warn', `开发服务启动失败：${String(error)}`)
    if (error instanceof DevServerRetirementError) throw error
    return null
  }).finally(() => {
    // Request guards describe this preparation only; live services retain their scope owner.
    options.signal?.removeEventListener('abort', abort)
    launch.finished = true
    launch.options = {}
    if (pending.get(pluginId) === launch) pending.delete(pluginId)
    if (!launch.children.size) launch.detach()
    logInfo('dev', `${pluginId}: dev server prepare reason=${launch.reason} outcome=${outcome} elapsedMs=${Math.round(performance.now() - launch.startedAt)} queueMs=${launch.queueMs} active=${activeStarts}/${MAX_CONCURRENT_STARTS} queued=${startQueue.length} spawnedTotal=${spawnedTotal}`)
  })
  pending.set(pluginId, launch)
  return launch.promise
}

export function forgetDevServer(pluginId: string): void {
  stopDevServer(pluginId)
  lastFailedAt.delete(pluginId)
}

export function stopDevServer(pluginId: string): void {
  const launch = pending.get(pluginId)
  if (launch) stopLaunch(launch)
  for (const server of managed.get(pluginId) ?? []) stopLaunch(server.launch)
  if (managed.has(pluginId)) logInfo('dev', `${pluginId}: dev server stopping`)
}

/** A scope-less initial launch also needs an explicit, bounded real-close barrier. */
export async function stopDevServerAndWait(pluginId: string): Promise<void> {
  stopDevServer(pluginId)
  const launch = pending.get(pluginId)
  const servers = [...managed.get(pluginId) ?? []]
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      Promise.allSettled([launch?.promise]).then(async () => {
        const all = new Set([...servers, ...managed.get(pluginId) ?? []])
        await Promise.all([...all].map(server => server.close))
      }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('development process tree exit not confirmed')), 1500) })
    ])
  } finally { if (timer) clearTimeout(timer) }
}

export function stopAllDevServers(): void {
  for (const pluginId of new Set([...pending.keys(), ...managed.keys()])) stopDevServer(pluginId)
  stopViteGroups()
}
