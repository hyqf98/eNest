/**
 * 常驻服务运行时：按清单声明拉起插件的 Node 服务进程，不依赖任何页面运行实例。
 *
 * 与 pluginBackendRpc 的实例后端是两套所有者：那边绑定 PluginRuntimeScope（实例休眠即停），
 * 这边绑定 `pluginId + 构建修订`，页面关闭、实例被回收都不影响服务；应用重启后按用户的
 * 开关恢复。停用、卸载、关闭开关与退出应用时停止。
 *
 * 约定：
 * - 只认用户显式打开的开关：没有页面实例可以弹窗，常驻与否只看设置里声明的开关键；
 * - 不使用活动租约：服务不阻止渲染实例按常规回收；
 * - 崩溃后自动重启有上限，已停止、已关闭或构建修订变化后不再重启。
 */
import { utilityProcess, type UtilityProcess } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { PluginBackendContext, PluginServiceDeclaration, PluginServiceStatus } from '@shared/types/plugin/backend'
import { resolveBackendFile } from '@main/plugin/pluginBackendPath'
import { allowPluginEndpoint } from '@main/plugin/pluginSessionPolicy'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { pluginHost } from '@main/plugin/PluginHost'
import { registerPluginProcess } from '@main/plugin/pluginOwnedProcesses'
import { settingsStore } from '@main/settings/SettingsStore'
import { resolveEffectiveProxyUrl } from '@main/proxy/proxyService'
import { ensurePluginBackendPaths } from '@main/plugin/pluginPrivatePaths'
import { backendStorageMethods, requestBackendStorage } from './pluginBackendStorage'
import { getAppPaths, retainAppPaths } from '@main/paths/pathsService'
import { getFixedDataRoot } from '@main/paths/dataProfile'
import { logInfo, logWarn } from '@main/logs/logService'
import { captureProcessOutput, emitCrash } from './processLogCapture'
import { PluginBackendNetwork } from '@main/net/pluginBackendNetwork'
import { desiredServiceSetting, serviceDeclarationOf } from './pluginServiceDeclaration'

/** 自动重启的退避间隔；用尽后停在 failed，等用户重新开启或应用重启。 */
const RESTART_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 16_000] as const
const MAX_STATE_TEXT = 512

interface ServiceProcess {
  pluginId: string
  buildRevision: string
  child: UtilityProcess
  exited: boolean
  closing: boolean
  /** 用户主动停止或已不再期望运行：退出后不重启 */
  intentional: boolean
  restarts: number
  restartTimer?: ReturnType<typeof setTimeout>
  address: string
  /** 本进程登记的回环端点释放函数；进程退出时全部撤销 */
  endpoints: Map<string, () => void>
  /** 本进程启动的后端网络请求与流；关闭或退出时中止 */
  network: PluginBackendNetwork
  exit: Promise<void>
  resolveExit: () => void
  unregister: () => void
  releasePaths: () => void
  /** 启动时刻；异常退出时用来算存活时长。 */
  startedAt: number
}

const services = new Map<string, ServiceProcess>()
const failures = new Map<string, string>()

function errorText(error: unknown): string {
  return String(error instanceof Error ? error.message : error).slice(0, MAX_STATE_TEXT)
}

/** 解析服务入口：与实例后端同一套包内路径校验，但不要求存在运行实例。 */
function resolveServiceEntry(pluginId: string): { entry: string; root: string } {
  const manifest = pluginRegistry.getManifest(pluginId), summary = pluginRegistry.get(pluginId), root = pluginRegistry.getRootPath(pluginId)
  if (!manifest?.backend || !summary || !root) throw new Error('插件缺少本机后端，请更新或重新构建插件')
  const runtimeRoot = summary.devSource === true
    ? summary.devOutputPath ?? join(summary.sourcePath ?? root, 'dist')
    : root
  if (!existsSync(join(runtimeRoot, manifest.backend.entry))) {
    throw new Error(summary.sourcePath
      ? '插件的本机后端尚未构建，请在源码目录运行构建命令后重新开启服务'
      : '插件缺少本机后端入口，请重新安装插件后再试')
  }
  return { entry: resolveBackendFile(runtimeRoot, manifest.backend.entry), root: runtimeRoot }
}

/**
 * 服务现在是否应当运行：已安装、已启用、清单声明了服务、用户开关为真。
 * 返回 null 表示应当停止，附带原因用于状态展示。
 */
export function serviceDesired(pluginId: string): { declaration: PluginServiceDeclaration } | { reason: string } {
  const manifest = pluginRegistry.getManifest(pluginId)
  const declaration = serviceDeclarationOf(manifest)
  if (!declaration) return { reason: '插件没有声明常驻服务' }
  if (!pluginRegistry.isEnabled(pluginId)) return { reason: '插件已停用' }
  if (!desiredServiceSetting(manifest, settingsStore.getPluginSettings(pluginId))) return { reason: '服务未开启' }
  return { declaration }
}

function publish(pluginId: string): void {
  // 状态只投递给仍存活的插件页面；没有页面时静默丢弃是预期行为。
  pluginHost.sendEvent(pluginId, { type: 'service.changed', status: serviceStatus(pluginId) })
}

/**
 * 当前状态快照：页面据此显示「未开启 / 启动中 / 运行中 / 启动失败 / 已停止」。
 * 进程异常退出后的重启等待期仍算 starting；用户开着开关但没有进程，说明启动失败或已停止重启。
 */
export function serviceStatus(pluginId: string): PluginServiceStatus {
  const manifest = pluginRegistry.getManifest(pluginId)
  const enabled = desiredServiceSetting(manifest, settingsStore.getPluginSettings(pluginId))
  const error = enabled ? failures.get(pluginId) ?? '' : ''
  const process = services.get(pluginId)
  if (process && !process.exited && !process.closing) {
    return { state: process.address ? 'running' : 'starting', address: process.address, error, enabled, updatedAt: Date.now() }
  }
  if (process?.restartTimer) return { state: 'starting', address: '', error, enabled, updatedAt: Date.now() }
  return { state: enabled && error ? 'failed' : 'stopped', address: '', error, enabled, updatedAt: Date.now() }
}

/**
 * 服务进程的宿主控制：常驻服务没有页面句柄可换，只开放与实例无关的几项——
 * 读写本插件的键值存储、解保险库引用、登记回环端点（让插件页面能访问服务）、访问网络、写日志。
 * 不提供文件句柄、选择器与确认框：那些都要求一个可交互的页面实例。
 */
const SERVICE_HOST_METHODS: ReadonlySet<string> = new Set([...backendStorageMethods, 'secret.resolve', 'endpoint.allow', 'endpoint.revoke', 'log.write', 'network.resolveProxy', 'network.fetch', 'network.open', 'network.read', 'network.close'])

function handleHostRequest(process: ServiceProcess, message: { id?: number; method?: unknown; params?: unknown }): void {
  const reply = (result: object): void => { if (!process.exited) { try { process.child.postMessage({ type: 'host.response', id: message.id, ...result }) } catch { /* 进程正在退出 */ } } }
  if (!Number.isSafeInteger(message.id) || typeof message.method !== 'string' || !SERVICE_HOST_METHODS.has(message.method)) {
    reply({ ok: false, error: 'Unsupported service host capability' })
    return
  }
  const params = (message.params ?? {}) as Record<string, unknown>
  const pluginId = process.pluginId
  // 端点登记与释放只改变本进程持有的回环白名单，不触达其它宿主状态，关闭期间也允许（用于收尾）。
  if (message.method === 'endpoint.allow' || message.method === 'endpoint.revoke') {
    const token = typeof params.token === 'string' ? params.token : ''
    if (!token || token.length > 128 || process.exited) { reply({ ok: false, error: 'Invalid service endpoint token' }); return }
    if (message.method === 'endpoint.revoke') {
      process.endpoints.get(token)?.(); process.endpoints.delete(token); reply({ ok: true, data: true }); return
    }
    const declaration = serviceDeclarationOf(pluginRegistry.getManifest(pluginId))
    const url = sanitizeServiceAddress(params.url, declaration?.loopbackOnly !== false)
    if (!url || process.closing || process.endpoints.has(token) || process.endpoints.size >= 32 || params.pid !== process.child.pid) {
      reply({ ok: false, error: 'Service endpoint must be an explicit loopback HTTP port owned by this service' }); return
    }
    try {
      process.endpoints.set(token, allowPluginEndpoint(pluginId, url, 'subFrame'))
      reply({ ok: true, data: true })
    } catch (error) { reply({ ok: false, error: errorText(error) }) }
    return
  }
  void (async () => {
    if (process.exited) throw new Error('Plugin service is closing')
    if (process.closing && message.method !== 'network.close') throw new Error('Plugin service is closing')
    if (typeof message.method === 'string' && backendStorageMethods.has(message.method)) {
      return requestBackendStorage(pluginId, message.method, params, () => {
        if (process.exited || process.closing) throw new Error('Plugin service is closing')
      })
    }
    if (message.method === 'secret.resolve') {
      const { resolveSecret } = await import('@main/vault/secretVault')
      if (typeof params.ref !== 'string' || !params.ref || params.ref.length > 512) throw new Error('Invalid secret reference')
      return resolveSecret(pluginId, params.ref, () => { if (process.exited || process.closing) throw new Error('Plugin service is closing') })
    }
    if (message.method === 'log.write') {
      // 动态导入：加载本模块的测试把日志服务换成只有两个函数的空壳，静态依赖链会在打包时缺导出。
      const { writePluginLog } = await import('./pluginLog')
      writePluginLog(pluginId, params)
      return true
    }
    if (message.method === 'network.resolveProxy') {
      const { session } = await import('electron')
      const url = new URL(String(params.url ?? ''))
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid backend network URL')
      return { proxy: await session.defaultSession.resolveProxy(url.href) }
    }
    if (message.method === 'network.fetch') return process.network.fetch(params)
    if (message.method === 'network.open') return process.network.open(params)
    if (message.method === 'network.read') return process.network.read(params)
    if (message.method === 'network.close') return process.network.close(params)
    throw new Error('Unsupported service host capability')
  })().then(
    data => reply({ ok: true, data }),
    error => reply({ ok: false, error: errorText(error) })
  )
}

/**
 * 服务上报或申请登记的监听地址：只接受不带凭据、路径与查询的 http origin。
 * `loopbackOnly` 时主机限定回环地址；URL 对 IPv6 回环的 hostname 带方括号。
 */
export function sanitizeServiceAddress(value: unknown, loopbackOnly: boolean): string {
  if (typeof value !== 'string' || value.length > 512) return ''
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' || url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) return ''
    const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]' || url.hostname === '[0:0:0:0:0:0:0:1]'
    if (loopbackOnly && !loopback) return ''
    return url.origin
  } catch { return '' }
}

function startService(pluginId: string): void {
  // 设置变化和崩溃重试都可能撞上清理，等数据锁释放后再按最新的开关决定是否启动。
  if (pluginHost.isBlockedForOpen(pluginId)) return
  const current = services.get(pluginId)
  if (current && !current.closing && !current.exited) return
  const desired = serviceDesired(pluginId)
  if (!('declaration' in desired)) { failures.set(pluginId, desired.reason); publish(pluginId); return }
  const build = pluginRegistry.getBuildRevision(pluginId)
  let entry: { entry: string; root: string }
  try { entry = resolveServiceEntry(pluginId) }
  catch (error) { failures.set(pluginId, errorText(error)); publish(pluginId); return }
  failures.delete(pluginId)

  // 与实例后端一样注入宿主当前代理：Node 的 fetch 不会自动使用 Chromium 的会话代理。
  const proxy = resolveEffectiveProxyUrl()
  const proxyEnv = proxy ? { HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy } : {}
  const context: PluginBackendContext = {
    protocolVersion: 1, pluginId, mode: 'service',
    allowLegacyHomeMigration: getFixedDataRoot() === undefined,
    appDataPath: getAppPaths().data, packagePath: entry.root, appExecPath: process.execPath,
    pageOrigin: null, ...ensurePluginBackendPaths(pluginId)
  }
  const child = utilityProcess.fork(entry.entry, [], {
    serviceName: `eNest service ${pluginId}`, stdio: 'pipe', execArgv: ['--max-old-space-size=256'],
    env: { ...process.env, ...proxyEnv, NODE_USE_ENV_PROXY: '1' }
  })
  const releasePaths = retainAppPaths()
  let resolveExit!: () => void
  const exit = new Promise<void>(resolve => { resolveExit = resolve })
  let service!: ServiceProcess
  const network = new PluginBackendNetwork({
    pluginId,
    getManifest: () => pluginRegistry.getManifest(pluginId),
    assertCurrent: () => { if (!service || service.exited || service.closing) throw new Error('Plugin service is closing') }
  })
  service = {
    pluginId, buildRevision: build, child, exited: false, closing: false, intentional: false,
    restarts: current?.restarts ?? 0, address: '', endpoints: new Map(), network, exit, resolveExit,
    unregister: () => {}, releasePaths, startedAt: Date.now()
  }
  if (current?.restartTimer) { clearTimeout(current.restartTimer); delete current.restartTimer }
  services.set(pluginId, service)
  const shutdown = async (): Promise<void> => { await stopService(pluginId, 'service stopped'); await exit }
  // resident：关闭页面实例时的「停止该插件全部进程」不带走常驻服务（它由本模块独立启停）
  service.unregister = registerPluginProcess({ pluginId, kind: 'runtime', resident: true, getPid: () => service.exited ? undefined : child.pid, stop: shutdown })
  logInfo('plugin-service', `started ${pluginId} build=${build}`)
  // 服务进程的输出原先被丢弃；限流后写进插件日志，排查时才看得到它自己打的报错。
  captureProcessOutput(child, pluginId, 'service')

  child.once('error', () => { logWarn('plugin-service', `failed ${pluginId}`) })
  child.once('exit', code => {
    service.exited = true
    // 非主动停止的退出单独落一条崩溃记录；下面的重启警告只说明「将要重启」，不说明「为什么退出」。
    if (!service.intentional) emitCrash('plugin-service', pluginId,
      `service exited unexpectedly code=${Number.isFinite(code) ? code : 'none'} after ${Math.round((Date.now() - service.startedAt) / 1000)}s restarts=${service.restarts}`)
    service.network.beginClose()
    void service.network.dispose().catch(() => {})
    for (const release of service.endpoints.values()) release()
    service.endpoints.clear()
    service.unregister(); service.releasePaths()
    if (services.get(pluginId) === service) services.delete(pluginId)
    resolveExit()
    const next = serviceDesired(pluginId)
    const stillWanted = !service.intentional && 'declaration' in next
      && pluginRegistry.getBuildRevision(pluginId) === service.buildRevision
    if (!stillWanted) { publish(pluginId); return }
    if (service.restarts >= RESTART_DELAYS_MS.length) {
      failures.set(pluginId, `服务多次异常退出，已停止自动重启（退出码 ${code ?? '?'}）`)
      publish(pluginId); return
    }
    const delay = RESTART_DELAYS_MS[service.restarts] ?? RESTART_DELAYS_MS[RESTART_DELAYS_MS.length - 1]
    service.restarts++
    logWarn('plugin-service', `${pluginId} exited (code ${code ?? '?'}), restarting in ${delay}ms`)
    const holder: ServiceProcess = { ...service, restartTimer: undefined, endpoints: new Map() }
    services.set(pluginId, holder)
    holder.restartTimer = setTimeout(() => { delete holder.restartTimer; startService(pluginId) }, delay)
    holder.restartTimer.unref?.()
    publish(pluginId)
  })
  child.on('message', (message: { type?: string; id?: number; method?: string; params?: unknown; event?: string; data?: unknown }) => {
    if (service.exited) return
    try {
      if (!message || typeof message !== 'object') throw new Error('invalid service message')
      if (message.type !== 'host.request' && Buffer.byteLength(JSON.stringify(message)) > 64 * 1024) throw new Error('service message exceeds 64 KiB')
      if (message.type === 'host.request' && Buffer.byteLength(JSON.stringify(message)) > 16 * 1024 * 1024) throw new Error('service host request exceeds 16 MiB')
      if (message.type === 'host.request') { handleHostRequest(service, message); return }
      if (message.type === 'shutdown.complete') return
      if (message.type === 'service.ready') {
        const declaration = serviceDeclarationOf(pluginRegistry.getManifest(pluginId))
        const address = sanitizeServiceAddress(message.data, declaration?.loopbackOnly !== false)
        if (address) { service.address = address; service.restarts = 0; publish(pluginId) }
        return
      }
      if (message.type === 'service.error') {
        failures.set(pluginId, errorText(message.data)); publish(pluginId)
        return
      }
      if (typeof message.event === 'string' && /^[\w.-]{1,80}$/.test(message.event)) {
        // 服务事件按 pluginId 投递给本插件页面；发送方身份由宿主绑定，载荷不能冒充壳事件。
        pluginHost.sendEvent(pluginId, { type: 'service.event', event: message.event, data: message.data })
      }
    } catch (error) { logWarn('plugin-service', `${pluginId} dropped invalid message: ${errorText(error)}`) }
  })
  try {
    child.postMessage({ type: 'init', pluginId, generation: 0, wcId: 0, context, service: desired.declaration })
  } catch (error) {
    service.intentional = true
    failures.set(pluginId, errorText(error)); publish(pluginId)
  }
  publish(pluginId)
}

/** 停止服务并确认进程真正退出；关闭流程与实例后端一致（900ms 协作关闭，随后 TERM/KILL）。 */
export async function stopService(pluginId: string, reason = 'service stopped'): Promise<void> {
  const holder = services.get(pluginId)
  if (!holder) return
  if (holder.restartTimer) { clearTimeout(holder.restartTimer); services.delete(pluginId); publish(pluginId); return }
  if (holder.exited) { if (services.get(pluginId) === holder) services.delete(pluginId); return }
  const service = holder
  service.intentional = true
  if (!service.closing) {
    service.closing = true
    service.network.beginClose()
    try { service.child.postMessage({ type: 'shutdown', reason, deadlineAt: Date.now() + 900 }) } catch { /* 进程可能已退出，exit 事件负责收尾 */ }
  }
  let grace: ReturnType<typeof setTimeout> | undefined
  await Promise.race([service.exit, new Promise<void>(resolve => { grace = setTimeout(resolve, 900) })])
  if (grace) clearTimeout(grace)
  if (!service.exited) { try { service.child.kill() } catch { /* exit 监听器负责收尾 */ } }
  let hard: ReturnType<typeof setTimeout> | undefined
  await Promise.race([service.exit, new Promise<void>(resolve => { hard = setTimeout(resolve, 2000) })])
  if (hard) clearTimeout(hard)
  if (!service.exited) throw new Error('plugin service exit not confirmed')
}

/** 让实际运行状态追上期望状态：开启则拉起，关闭/停用则停止。单插件串行，避免启动与停止交错。 */
const reconciling = new Map<string, Promise<void>>()
export function reconcileService(pluginId: string): Promise<void> {
  const running = reconciling.get(pluginId)
  if (running) return running
  const task = (async () => {
    const desired = serviceDesired(pluginId)
    const service = services.get(pluginId)
    if ('declaration' in desired) {
      if (!service || service.exited) startService(pluginId)
      return
    }
    if (desired.reason !== '服务未开启') failures.set(pluginId, desired.reason)
    await stopService(pluginId)
    publish(pluginId)
  })().catch(error => {
    failures.set(pluginId, errorText(error))
    logWarn('plugin-service', `reconcile ${pluginId} failed: ${errorText(error)}`)
  }).finally(() => { if (reconciling.get(pluginId) === task) reconciling.delete(pluginId) })
  reconciling.set(pluginId, task)
  return task
}

/* ---------------- 订阅：启动恢复与变更协调 ---------------- */

let listening = false
const offHandlers: Array<() => void> = []

/** 已安装插件里声明了服务的那些；不按插件 ID 区分，全部走同一条声明判定。 */
function declaredServicePluginIds(): string[] {
  return pluginRegistry.getInstalledDescriptors().flatMap(descriptor =>
    serviceDeclarationOf(descriptor.manifest) ? [descriptor.id] : [])
}

/**
 * 应用启动后恢复：只恢复用户已开启的服务，不弹窗、不聚焦窗口。
 * 与插件后台一样惰性订阅——没有声明服务的插件不产生任何开销。
 */
export function startPluginServices(): void {
  if (listening) return
  listening = true
  // 注册表变化覆盖停用、启用、安装、卸载与升级（构建修订变化）；逐个对账，期望状态变了才动进程。
  offHandlers.push(pluginRegistry.onInstalledChanged(() => {
    for (const pluginId of new Set([...declaredServicePluginIds(), ...services.keys()])) void reconcileService(pluginId)
  }))
  // 开关存在按插件设置里；只对声明了服务的插件做对账。
  offHandlers.push(settingsStore.onPluginSettingChanged(pluginId => {
    if (serviceDeclarationOf(pluginRegistry.getManifest(pluginId))) void reconcileService(pluginId)
  }))
  offHandlers.push(pluginHost.onPluginUnblocked(pluginId => {
    if (serviceDeclarationOf(pluginRegistry.getManifest(pluginId))) void reconcileService(pluginId)
  }))
  for (const pluginId of declaredServicePluginIds()) void reconcileService(pluginId)
}

/** 应用退出：停止全部服务进程并等待确认退出；返回未确认退出的错误，不因单个失败而中断其它。 */
export async function disposePluginServices(): Promise<Error[]> {
  for (const off of offHandlers.splice(0)) { try { off() } catch { /* 订阅已释放 */ } }
  listening = false
  const results = await Promise.allSettled([...services.keys()].map(pluginId => stopService(pluginId, 'app quit')))
  return results.flatMap(result => result.status === 'rejected' ? [result.reason instanceof Error ? result.reason : new Error(String(result.reason))] : [])
}
