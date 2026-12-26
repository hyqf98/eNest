/** 在主进程执行插件 HTTP 请求，统一超时、流式回执及响应配额，不向渲染器开放网络。 */
import { net as electronNet } from 'electron'
import { randomUUID } from 'node:crypto'
import type { PluginEventPayload } from '@shared/types/ipc/pluginEvents'
import type { PluginManifest } from '@shared/types/plugin/manifest'
import { getRuntimeScope, type PluginRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { trackHostRpc } from '@main/plugin/pluginInteractionPolicy'
import { consumeFetchStream } from './fetchStream'

/** net.fetch 响应体上限（2MB），防止插件拉超大资源 */
const NET_FETCH_MAX_BODY = 2 * 1024 * 1024
/** net.fetch 流式（stream: true）响应体上限（32MB），经 net.chunk 分片推送 */
const NET_FETCH_STREAM_MAX_BODY = 32 * 1024 * 1024
const netFetchCounts = new WeakMap<PluginRuntimeScope, number>()
const NET_FETCH_DEFAULT_TIMEOUT = 15_000

export async function fetchForPlugin(pluginId: string, input: unknown, manifest: PluginManifest, emitEvent: (payload: PluginEventPayload) => void): Promise<unknown> {
  const requestScope = getRuntimeScope(pluginId)
  const assertRequestCurrent = (): void => {
    if (!requestScope?.isCurrent() || requestScope.isClosing || requestScope.signal.aborted) throw new Error('plugin runtime closed')
  }
  assertRequestCurrent()
  const req = (input ?? {}) as {
    url?: string
    method?: string
    headers?: Record<string, string>
    body?: string
    /** 二进制请求体（base64）：优先于 body，解码后原样发送（multipart 等场景） */
    bodyBase64?: string
    /** 鉴权注入：主进程从本插件 vault 解引用后写入请求头，密钥不回到页面 */
    auth?: { secretRef: string; header?: string; scheme?: 'bearer' | 'raw' }
    timeoutMs?: number
    stream?: boolean
  }
  // 明文 http 仅在 manifest 声明 net.allowInsecure 时放行（PluginInstaller 已校验形状）
  const allowInsecure = manifest.net?.allowInsecure === true
  const schemeOk = (u: string): boolean =>
    allowInsecure ? /^https?:\/\//i.test(u) : /^https:\/\//i.test(u)
  const schemeName = allowInsecure ? 'http(s)' : 'https'
  if (req.body !== undefined && (typeof req.body !== 'string' || Buffer.byteLength(req.body) > 8 * 1024 * 1024)) throw new Error('request body exceeds 8 MiB')
  let binaryBody: Uint8Array | undefined
  if (req.bodyBase64 !== undefined) {
    if (typeof req.bodyBase64 !== 'string' || req.bodyBase64.length > 11 * 1024 * 1024) throw new Error('request body exceeds 8 MiB')
    binaryBody = new Uint8Array(Buffer.from(req.bodyBase64, 'base64'))
    if (binaryBody.byteLength > 8 * 1024 * 1024) throw new Error('request body exceeds 8 MiB')
  }
  const requestHeaders: Record<string, string> = { ...(req.headers ?? {}) }
  if (req.auth && typeof req.auth.secretRef === 'string' && req.auth.secretRef) {
    const { resolveSecret } = await import('@main/vault/secretVault')
    const secret = await resolveSecret(pluginId, req.auth.secretRef.slice(0, 512), assertRequestCurrent)
    assertRequestCurrent()
    if (!secret) throw new Error('vault secret not found; re-enter the credential in plugin settings')
    const header = (req.auth.header ?? 'authorization').toLowerCase()
    const scheme = req.auth.scheme ?? 'bearer'
    if (requestHeaders[header] !== undefined) throw new Error('auth header conflicts with explicit header')
    requestHeaders[header] = scheme === 'raw' ? secret : `Bearer ${secret}`
  }
  let url = String(req.url ?? '')
  if (!schemeOk(url)) throw new Error(`only ${schemeName} urls allowed`)
  const method = (req.method ?? 'GET').toUpperCase()
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(method)) {
    throw new Error('only GET/POST/PUT/PATCH/DELETE/HEAD allowed')
  }
  const timeoutMs = Math.min(120_000, Math.max(1_000, req.timeoutMs ?? NET_FETCH_DEFAULT_TIMEOUT))
  const controller = new AbortController()
  assertRequestCurrent()
  const scope = requestScope!
  const abort = () => controller.abort()
  scope.signal.addEventListener('abort', abort, { once: true })
  if ((netFetchCounts.get(scope) ?? 0) >= 8) { scope.signal.removeEventListener('abort', abort); throw new Error('network request limit (8) reached') }
  const releaseNetworkActivity = scope.acquireActivity('network request')
  const releaseNetworkRpc = trackHostRpc(scope)
  netFetchCounts.set(scope, (netFetchCounts.get(scope) ?? 0) + 1)
  let released = false
  const releaseActivity = (): void => { if (released) return; released = true; releaseNetworkActivity(); releaseNetworkRpc(); netFetchCounts.set(scope, Math.max(0, (netFetchCounts.get(scope) ?? 1) - 1)) }
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const streamMode = req.stream === true
  let detachedStream = false
  const reqId = randomUUID()
  const emitChunk = (chunk: string, done = false, error?: string): void => {
    if (!scope.isCurrent() || scope.signal.aborted) return
    emitEvent({
      type: 'net.chunk',
      reqId,
      chunk,
      ...(done ? { done: true } : {}),
      ...(error !== undefined ? { error } : {})
    })
  }
  try {
    // 有限次手动跟随重定向：每跳重校验协议，跨源剥离凭据头，303/301/302 按标准改写方法
    let res: Response | null = null
    let currentUrl = url
    let currentMethod = method
    let currentHeaders = { ...requestHeaders }
    let currentBody: string | Uint8Array | undefined = method === 'GET' || method === 'HEAD' ? undefined : (binaryBody ?? req.body)
    for (let redirects = 0; ; redirects++) {
      res = await electronNet.fetch(currentUrl, {
        method: currentMethod,
        headers: currentHeaders,
        body: currentBody,
        signal: controller.signal,
        redirect: 'manual'
      })
      if (!(res.status >= 300 && res.status < 400)) break
      await res.body?.cancel()
      const loc = res.headers.get('location')
      if (!loc) throw new Error('redirect without location')
      if (redirects >= 5) throw new Error('too many redirects')
      const nextUrl = new URL(loc, currentUrl).href
      if (!schemeOk(nextUrl)) throw new Error(`only ${schemeName} urls allowed`)
      const toGet = ((res.status === 301 || res.status === 302) && currentMethod === 'POST')
        || (res.status === 303 && currentMethod !== 'GET' && currentMethod !== 'HEAD')
      if (toGet) {
        currentMethod = 'GET'
        currentBody = undefined
        currentHeaders = Object.fromEntries(Object.entries(currentHeaders).filter(([key]) => !['content-type', 'content-length', 'transfer-encoding'].includes(key.toLowerCase())))
      }
      if (new URL(nextUrl).origin !== new URL(currentUrl).origin) {
        currentHeaders = Object.fromEntries(Object.entries(currentHeaders).filter(([key]) => !['authorization', 'cookie', 'proxy-authorization'].includes(key.toLowerCase())))
      }
      currentUrl = nextUrl
    }
    if (!res) throw new Error('net.fetch failed')
    const headers: Record<string, string> = {}
    res.headers.forEach((v, k) => {
      headers[k] = v
    })
    const contentType = (headers['content-type'] ?? '').toLowerCase()
    const isSse = streamMode && contentType.includes('text/event-stream')
    // HEAD / 204/304 无响应体，直接返回
    if (currentMethod === 'HEAD' || res.status === 204 || res.status === 304) {
      return { status: res.status, headers, body: '', streamed: false, reqId }
    }
    const reader = res.body?.getReader()
    if (!reader) return { status: res.status, headers, body: '', streamed: false, reqId }
    const declared = Number(headers['content-length'] ?? '0')
    const declaredMax = streamMode ? NET_FETCH_STREAM_MAX_BODY : NET_FETCH_MAX_BODY
    if (declared > declaredMax) {
      await reader.cancel()
      throw new Error('response body too large')
    }
    // 流式模式：立即返回元信息；>2MB 的响应体经 net.chunk 分片（base64），上限 32MB
    if (streamMode) {
      detachedStream = true
      void consumeFetchStream(reader, isSse, chunk => emitChunk(chunk)).then(
        () => emitChunk('', true),
        error => emitChunk('', true, (error as Error).message)
      ).finally(() => {
        clearTimeout(timer)
        scope.signal.removeEventListener('abort', abort)
        releaseActivity()
      })
      return { status: res.status, headers, body: '', streamed: true, reqId }
    }
    // 非流式：一次性读回（2MB 上限，向后兼容旧返回形状）
    const chunks: Uint8Array[] = []
    let bytes = 0
    try {
      while (true) {
        const result = await reader.read()
        if (result.done) break
        bytes += result.value.byteLength
        if (bytes > NET_FETCH_MAX_BODY) { await reader.cancel(); throw new Error('response body too large') }
        chunks.push(result.value)
      }
    } finally { reader.releaseLock() }
    const buf = Buffer.concat(chunks)
    return { status: res.status, headers, body: buf.toString('utf-8'), streamed: false, reqId }
  } catch (err) {
    if (scope.signal.aborted) throw new Error('plugin runtime closed')
    const msg = (err as Error).name === 'AbortError' ? 'net.fetch timeout' : (err as Error).message
    throw new Error(msg)
  } finally {
    // 流式模式的释放在其内部 async 完成时执行；此处只清非流式路径
    if (!detachedStream) {
      clearTimeout(timer)
      scope.signal.removeEventListener('abort', abort)
      releaseActivity()
    }
  }
}
