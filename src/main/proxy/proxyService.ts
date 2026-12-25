/**
 * proxyService — 应用级网络代理
 * 职责：解析/校验代理配置，经 session.setProxy 即时作用于 webContents 与
 * electron net（electron-updater 默认走 defaultSession），并提供连通性测试。
 * 被 index.ts 启动时应用、shellHandlers 读写、PluginHost 新建 session 时注入。
 * 关键依赖：electron session/net、settingsStore、logService。
 */
import { execFile } from 'node:child_process'
import { Socket } from 'node:net'
import { session } from 'electron'
import type { Dispatcher } from 'undici'
import { SHELL_PARTITION } from '@shared/shell/application'
import type { ProxyConfig, ProxyType } from '@shared/types/proxy'
import { logInfo, logWarn } from '@main/logs/logService'
import { settingsStore } from '@main/settings/SettingsStore'

/** 缺省自动识别系统代理 */
export const DEFAULT_PROXY: ProxyConfig = { type: 'system' }

export type ProxyTestResult = {
  ok: boolean
  latencyMs?: number
  error?: string
}

const PROXY_TYPES: ProxyType[] = ['system', 'none', 'http']

/** 归一化任意入参为合法 ProxyConfig；非法回落自动识别 */
export function normalizeProxy(raw: unknown): ProxyConfig {
  const r = (raw ?? {}) as Partial<ProxyConfig> & { type?: string }
  const type = (PROXY_TYPES as string[]).includes(r.type ?? '') ? (r.type as ProxyType) : 'system'
  if (type === 'system' || type === 'none') return { type }
  const host = typeof r.host === 'string' ? r.host.trim() : ''
  const port = Number(r.port)
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    return { type: 'system' }
  }
  return { type, host, port }
}

/** 将配置序列化为 session.setProxy 配置；system 表示自动识别 */
export function buildProxyRules(config: ProxyConfig): string {
  const c = normalizeProxy(config)
  if (c.type === 'system') return 'system'
  return c.type === 'none' ? '' : buildProxyEnvUrl(c)
}

/** Node/子进程代理变量只接受单个代理 URL，不能传 Chromium 的分号规则串。 */
export function buildProxyEnvUrl(config: ProxyConfig): string {
  const c = normalizeProxy(config)
  if (c.type !== 'http') return ''
  const host = c.host!.includes(':') && !c.host!.startsWith('[') ? `[${c.host}]` : c.host
  return `${c.type}://${host}:${c.port}`
}

/** 从配置中解析可 TCP 探测的 host:port；自动模式交给系统解析 */
function resolveEndpoint(config: ProxyConfig): { host: string; port: number } | null {
  const c = normalizeProxy(config)
  return c.type === 'http' ? { host: c.host!, port: c.port! } : null
}

let current: ProxyConfig = DEFAULT_PROXY
let envSnapshot: { HTTP_PROXY?: string; HTTPS_PROXY?: string; ALL_PROXY?: string; NO_PROXY?: string } | null = null
let systemProbe: Promise<string> | undefined
let latestApplication = Promise.resolve(DEFAULT_PROXY)
let ownedDispatcher: Dispatcher | undefined
const pluginSessions = new Map<string, WeakRef<Electron.Session>>()

export function getActiveProxy(): ProxyConfig {
  return { ...current }
}

/**
 * 当前实际生效的代理 URL（供插件后端进程注入环境变量）。
 * - `http`：配置里的显式地址
 * - `system`：优先宿主环境变量，其次从进程环境里已有的代理值取；无法确定时返回空
 * - `none`：空
 * 说明：`system` 模式下 Chromium 走 OS 设置，Node 侧没有等价自动机制，
 * 因此这里只返回能确定的值，插件后端据此决定是否启用 ProxyAgent。
 */
export function resolveEffectiveProxyUrl(): string {
  return current.type === 'system' ? proxyFromEnvironment(process.env) : buildProxyEnvUrl(current)
}

function proxyFromEnvironment(environment: Record<string, string | undefined>): string {
  return environment.HTTPS_PROXY || process.env.https_proxy
    || environment.HTTP_PROXY || process.env.http_proxy
    || environment.ALL_PROXY || process.env.all_proxy || ''
}

function macProxyUrl(output: string): string {
  for (const protocol of ['HTTPS', 'HTTP']) {
    if (!new RegExp(`\\b${protocol}Enable\\s*:\\s*1\\b`).test(output)) continue
    const host = new RegExp(`\\b${protocol}Proxy\\s*:\\s*(\\S+)`).exec(output)?.[1]
    const port = Number(new RegExp(`\\b${protocol}Port\\s*:\\s*(\\d+)`).exec(output)?.[1])
    const url = buildProxyEnvUrl({ type: 'http', host, port })
    if (url) return url
  }
  return ''
}

async function resolveProxyEnvironment(config: ProxyConfig): Promise<string> {
  if (config.type !== 'system') return buildProxyEnvUrl(config)
  const inherited = proxyFromEnvironment(envSnapshot ?? process.env)
  if (inherited || process.platform !== 'darwin') return inherited
  systemProbe ??= new Promise<string>(resolve => {
    execFile('scutil', ['--proxy'], { encoding: 'utf8', timeout: 1500 }, (error, output) => {
      resolve(error ? '' : macProxyUrl(output))
    })
  }).catch(() => '').finally(() => { systemProbe = undefined })
  return systemProbe
}

function restoreEnv(): void {
  if (!envSnapshot) return
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY'] as const) {
    const prev = envSnapshot[k]
    if (prev === undefined) delete process.env[k]
    else process.env[k] = prev
  }
  envSnapshot = null
}

function applyEnv(proxyUrl: string): void {
  if (!envSnapshot) {
    envSnapshot = {
      HTTP_PROXY: process.env.HTTP_PROXY,
      HTTPS_PROXY: process.env.HTTPS_PROXY,
      ALL_PROXY: process.env.ALL_PROXY,
      NO_PROXY: process.env.NO_PROXY
    }
  }
  if (!proxyUrl) {
    restoreEnv()
    return
  }
  // Node 侧 undici / electron-updater 部分路径会读环境变量。
  // NO_PROXY 补上内网段与本机回环：这些地址不该绕代理（Clash 的例外列表也是这套）。
  process.env.HTTP_PROXY = proxyUrl
  process.env.HTTPS_PROXY = proxyUrl
  process.env.ALL_PROXY = proxyUrl
  process.env.NO_PROXY = process.env.NO_PROXY
    ?? 'localhost,127.0.0.1,::1,192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,*.local'
}

/**
 * Node global fetch does not consume proxy environment variables by default.
 * Keep a normal system/direct dispatcher for those modes and install an explicit
 * undici proxy dispatcher for a configured HTTP endpoint.
 *
 * system 模式必须自己解析出代理地址：`EnvHttpProxyAgent` 只在构造那一刻读环境变量，
 * 而从 Dock/Finder 启动的 Electron 不继承终端的环境变量，结果是 Node 侧一直直连——
 * 表现就是 Chromium 能打开网页、主进程 fetch 却报 `fetch failed`。
 * 调用方（applyProxy）已把地址写进环境变量，
 * 这里统一用 EnvHttpProxyAgent 构造，NO_PROXY 的本机回环与内网例外才会生效。
 */
function applyNodeDispatcher(config: ProxyConfig, api: typeof import('undici')): void {
  let next: Dispatcher
  if (config.type === 'http') next = new api.ProxyAgent({ uri: buildProxyEnvUrl(config) })
  else if (config.type === 'system') next = new api.EnvHttpProxyAgent()
  else next = new api.Agent()

  const previous = ownedDispatcher
  api.setGlobalDispatcher(next)
  ownedDispatcher = next
  // 只回收宿主自己建的连接池。close 等在途请求完成，切换设置无需等待旧连接。
  if (previous?.close) void previous.close().catch(() => logWarn('proxy', 'previous dispatcher close failed'))
}

/** 将当前代理应用到指定 session（webContents / net） */
export async function applyProxyToSession(
  ses: Electron.Session,
  config: ProxyConfig = current
): Promise<void> {
  const rules = buildProxyRules(config)
  await ses.setProxy(
    rules
      ? rules === 'system'
        ? { mode: 'system' }
        : { proxyRules: rules, proxyBypassRules: '<local>;localhost;127.0.0.1' }
      : { proxyRules: '', proxyBypassRules: '' }
  )
}

export function applyProxy(config: ProxyConfig): Promise<ProxyConfig> {
  const next = normalizeProxy(config)
  const application: Promise<ProxyConfig> = resolveProxyEnvironment(next).then(async envUrl => {
    if (latestApplication !== application) return latestApplication
    // 系统模式首次启动且没有代理时沿用 Node 默认连接池。曾经接管过则必须显式切回。
    const useDefault = next.type === 'system' && !envUrl && !ownedDispatcher
    const api = useDefault ? undefined : await import('undici')
    if (latestApplication !== application) return latestApplication
    return applyResolvedProxy(next, envUrl, api)
  })
  latestApplication = application
  return application
}

async function applyResolvedProxy(next: ProxyConfig, envUrl: string, api: typeof import('undici') | undefined): Promise<ProxyConfig> {
  current = next
  applyEnv(envUrl)
  if (api) applyNodeDispatcher(next, api)
  logInfo('proxy', `applied mode=${next.type}, node proxy=${envUrl ? 'configured' : 'direct'}`)

  const targets = new Set([session.defaultSession, session.fromPartition(SHELL_PARTITION)])
  for (const [pluginId, reference] of pluginSessions) {
    const existing = reference.deref()
    if (existing) targets.add(existing)
    else pluginSessions.delete(pluginId)
  }

  await Promise.all(Array.from(targets, ses => applyProxyToSession(ses, next)))
  return next
}

/** 启动时从 settings 读取并应用；缺省自动识别系统代理 */
export async function applyProxyFromSettings(): Promise<void> {
  try {
    const general = settingsStore.getAll().general as { proxy?: unknown }
    const config = normalizeProxy(general.proxy)
    await applyProxy(config)
  } catch (err) {
    logWarn('proxy', `apply from settings failed: ${(err as Error).message}`)
  }
}

/**
 * 连通性测试：指定代理对 host:port 做 TCP 握手。
 * 自动模式由系统代理决定，无法单独探测；直连视为可用。
 */
export async function testProxyConnectivity(config?: ProxyConfig): Promise<ProxyTestResult> {
  const target = normalizeProxy(config ?? current)
  if (target.type === 'system') {
    return { ok: true, latencyMs: 0 }
  }
  if (target.type === 'none') {
    return { ok: true, latencyMs: 0 }
  }
  const endpoint = resolveEndpoint(target)
  if (!endpoint) {
    return { ok: false, error: 'invalid proxy address' }
  }
  const started = Date.now()
  return new Promise<ProxyTestResult>((resolve) => {
    const sock = new Socket()
    const done = (result: ProxyTestResult): void => {
      sock.destroy()
      resolve(result)
    }
    sock.setTimeout(5000)
    sock.once('connect', () => done({ ok: true, latencyMs: Date.now() - started }))
    sock.once('timeout', () => done({ ok: false, error: 'timeout (5s)' }))
    sock.once('error', (err: Error) => done({ ok: false, error: err.message }))
    try {
      sock.connect(endpoint.port, endpoint.host)
    } catch (err) {
      done({ ok: false, error: (err as Error).message })
    }
  })
}

/** 插件 partition：由 PluginHost 在 session.fromPartition 后调用 */
export async function applyProxyToPluginPartition(pluginId: string, ses: Electron.Session): Promise<void> {
  pluginSessions.set(pluginId, new WeakRef(ses))
  if (current.type === 'system') return
  try {
    await applyProxyToSession(ses, current)
  } catch (err) {
    logWarn('proxy', `plugin partition apply failed: ${(err as Error).message}`)
  }
}
