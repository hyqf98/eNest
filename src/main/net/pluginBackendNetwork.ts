/** 插件后端受控网络：走宿主 Electron 网络栈与用户代理，统一重定向、鉴权注入、超时、配额和资源回收。 */
import { net as electronNet } from 'electron'
import { randomUUID } from 'node:crypto'
import type { PluginManifest } from '@shared/types/plugin/manifest'

const DEFAULT_TIMEOUT_MS = 15_000
const MAX_TIMEOUT_MS = 120_000
const MAX_BODY_BYTES = 8 * 1024 * 1024
const FETCH_DEFAULT_MAX = 2 * 1024 * 1024
const FETCH_MAX_LIMIT = 4 * 1024 * 1024
const STREAM_DEFAULT_MAX = 256 * 1024 * 1024
const STREAM_MAX_LIMIT = 2 * 1024 * 1024 * 1024
const READ_MAX_CHUNK = 256 * 1024
const MAX_REQUESTS = 8
const MAX_REDIRECTS = 5
const MAX_HEADER_BYTES = 64 * 1024
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization'])
const BODY_HEADERS = new Set(['content-type', 'content-length', 'transfer-encoding'])

export interface BackendNetworkOwner {
  pluginId: string
  getManifest: () => PluginManifest | null | undefined
  assertCurrent: () => void
  acquireActivity?: () => () => void
  signal?: AbortSignal
}

interface PreparedRequest {
  url: string
  method: string
  headers: Record<string, string>
  body?: string | Uint8Array
}

interface StreamReadResult {
  done: boolean
  value?: Uint8Array
}

interface StreamBuffer {
  pending: Uint8Array
}

interface StreamEntry {
  streamId: string
  reader?: ReadableStreamDefaultReader<Uint8Array>
  controller: AbortController
  release: () => void
  maxBytes: number
  timeoutMs: number
  received: number
  buffer: StreamBuffer
  closed: boolean
}

const text = (value: unknown, max: number, label: string): string => {
  if (typeof value !== 'string' || !value || value.length > max || value.includes('\0')) throw new Error(`Invalid backend network ${label}`)
  return value
}

const headersOf = (value: unknown): Record<string, string> => {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid backend network headers')
  const out: Record<string, string> = {}
  let size = 0
  for (const [name, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!HEADER_NAME.test(name) || typeof raw !== 'string' || raw.length > 8192 || /[\r\n\0]/.test(raw)) throw new Error('Invalid backend network header')
    size += name.length + raw.length
    if (size > MAX_HEADER_BYTES) throw new Error('Backend network headers exceed 64 KiB')
    out[name] = raw
  }
  return out
}

const hasHeader = (headers: Record<string, string>, name: string): boolean =>
  Object.keys(headers).some(key => key.toLowerCase() === name)

const stripHeaders = (headers: Record<string, string>, names: Set<string>): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) if (!names.has(key.toLowerCase())) out[key] = value
  return out
}

const timeoutOf = (value: unknown): number => {
  if (value === undefined) return DEFAULT_TIMEOUT_MS
  if (!Number.isSafeInteger(value) || Number(value) < 1_000 || Number(value) > MAX_TIMEOUT_MS) throw new Error('Invalid backend network timeout')
  return Number(value)
}

/** 独立网络流在提交/关闭时回收；不持有插件页面对象。 */
export class PluginBackendNetwork {
  private streams = new Map<string, StreamEntry>()
  private controllers = new Set<AbortController>()
  private pending = new Set<Promise<unknown>>()
  private count = 0
  private closed = false
  private detachSignal?: () => void

  constructor(private owner: BackendNetworkOwner) {
    if (owner.signal) {
      const abort = (): void => { this.beginClose() }
      if (owner.signal.aborted) this.closed = true
      else {
        owner.signal.addEventListener('abort', abort, { once: true })
        this.detachSignal = () => owner.signal?.removeEventListener('abort', abort)
      }
    }
  }

  private assertOpen(): void {
    this.owner.assertCurrent()
    if (this.closed) throw new Error('Plugin backend is closing')
  }

  private acquire(): () => void {
    this.assertOpen()
    if (this.count >= MAX_REQUESTS) throw new Error('network request limit (8) reached')
    this.count++
    const releaseActivity = this.owner.acquireActivity?.() ?? (() => {})
    let released = false
    return () => {
      if (released) return
      released = true
      releaseActivity()
      this.count = Math.max(0, this.count - 1)
    }
  }

  private async prepare(params: Record<string, unknown>): Promise<PreparedRequest> {
    const manifest = this.owner.getManifest()
    if (!manifest) throw new Error('Plugin manifest not found')
    const allowInsecure = manifest.net?.allowInsecure === true
    const url = text(params.url, 8192, 'URL')
    if (!this.schemeOk(url, allowInsecure)) throw new Error(`only ${allowInsecure ? 'http(s)' : 'https'} urls allowed`)
    const method = String(params.method ?? 'GET').toUpperCase()
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(method)) throw new Error('only GET/POST/PUT/PATCH/DELETE/HEAD allowed')
    if (params.body !== undefined && (typeof params.body !== 'string' || Buffer.byteLength(params.body) > MAX_BODY_BYTES)) throw new Error('request body exceeds 8 MiB')
    let body: string | Uint8Array | undefined = params.body as string | undefined
    if (params.bodyBase64 !== undefined) {
      if (typeof params.bodyBase64 !== 'string' || params.bodyBase64.length > 11 * 1024 * 1024) throw new Error('request body exceeds 8 MiB')
      const decoded = new Uint8Array(Buffer.from(params.bodyBase64, 'base64'))
      if (decoded.byteLength > MAX_BODY_BYTES) throw new Error('request body exceeds 8 MiB')
      body = decoded
    }
    const headers = headersOf(params.headers)
    const auth = params.auth
    if (auth !== undefined) {
      if (!auth || typeof auth !== 'object' || Array.isArray(auth)) throw new Error('Invalid backend network auth')
      const input = auth as { secretRef?: unknown; header?: unknown; scheme?: unknown }
      if (typeof input.secretRef !== 'string' || !input.secretRef || input.secretRef.length > 512) throw new Error('Invalid backend network auth')
      if (input.header !== undefined && (typeof input.header !== 'string' || !HEADER_NAME.test(input.header))) throw new Error('Invalid backend network auth header')
      if (input.scheme !== undefined && input.scheme !== 'bearer' && input.scheme !== 'raw') throw new Error('Invalid backend network auth scheme')
      const { resolveSecret } = await import('@main/vault/secretVault')
      const secret = await resolveSecret(this.owner.pluginId, input.secretRef, () => this.assertOpen())
      this.assertOpen()
      if (!secret) throw new Error('vault secret not found; re-enter the credential in plugin settings')
      const header = (input.header ?? 'authorization').toLowerCase()
      if (hasHeader(headers, header)) throw new Error('auth header conflicts with explicit header')
      headers[header] = input.scheme === 'raw' ? secret : `Bearer ${secret}`
    }
    return { url, method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : body }
  }

  private schemeOk(url: string, allowInsecure: boolean): boolean {
    return allowInsecure ? /^https?:\/\//i.test(url) : /^https:\/\//i.test(url)
  }

  private redirect(request: PreparedRequest, status: number, location: string): PreparedRequest {
    const nextUrl = new URL(location, request.url).href
    let method = request.method
    let body = request.body
    let headers = { ...request.headers }
    const toGet = ((status === 301 || status === 302) && method === 'POST') || (status === 303 && method !== 'GET' && method !== 'HEAD')
    if (toGet) {
      method = 'GET'
      body = undefined
      headers = stripHeaders(headers, BODY_HEADERS)
    }
    if (new URL(nextUrl).origin !== new URL(request.url).origin) headers = stripHeaders(headers, SENSITIVE_HEADERS)
    return { url: nextUrl, method, headers, body }
  }

  private async send(initial: PreparedRequest, controller: AbortController, allowInsecure: boolean): Promise<{ res: Response; request: PreparedRequest }> {
    let request = initial
    for (let hop = 0; ; hop++) {
      this.assertOpen()
      const res = await electronNet.fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        signal: controller.signal,
        redirect: 'manual'
      })
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => {})
        const location = res.headers.get('location')
        if (!location) throw new Error('redirect without location')
        if (hop >= MAX_REDIRECTS) throw new Error('too many redirects')
        request = this.redirect(request, res.status, location)
        if (!this.schemeOk(request.url, allowInsecure)) throw new Error(`only ${allowInsecure ? 'http(s)' : 'https'} urls allowed`)
        continue
      }
      return { res, request }
    }
  }

  async fetch(params: Record<string, unknown>): Promise<{ status: number; headers: Record<string, string>; bodyBase64: string; size: number }> {
    this.assertOpen()
    const maxBytes = params.maxBytes === undefined ? FETCH_DEFAULT_MAX : Number(params.maxBytes)
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > FETCH_MAX_LIMIT) throw new Error('Invalid backend network response size limit')
    const timeoutMs = timeoutOf(params.timeoutMs)
    const release = this.acquire()
    const operation = this.doFetch(params, maxBytes, timeoutMs)
    this.pending.add(operation)
    try { return await operation } finally { this.pending.delete(operation); release() }
  }

  private async doFetch(params: Record<string, unknown>, maxBytes: number, timeoutMs: number): Promise<{ status: number; headers: Record<string, string>; bodyBase64: string; size: number }> {
    const controller = new AbortController()
    this.controllers.add(controller)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const initial = await this.prepare(params)
      let timedOut = false
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { timedOut = true; controller.abort(); reject(new Error('net.fetch timeout')) }, timeoutMs)
      })
      timer?.unref?.()
      const { res, request } = await Promise.race([this.send(initial, controller, this.owner.getManifest()?.net?.allowInsecure === true), timeout])
      if (request.method === 'HEAD' || res.status === 204 || res.status === 304) {
        return { status: res.status, headers: this.headersToObject(res.headers), bodyBase64: '', size: 0 }
      }
      const declared = Number(res.headers.get('content-length') ?? '0')
      if (Number.isFinite(declared) && declared > maxBytes) {
        await res.body?.cancel().catch(() => {})
        throw new Error('response body too large')
      }
      const reader = res.body?.getReader()
      if (!reader) return { status: res.status, headers: this.headersToObject(res.headers), bodyBase64: '', size: 0 }
      const chunks: Uint8Array[] = []
      let size = 0
      try {
        while (true) {
          const result = await Promise.race([reader.read(), timeout])
          if (result.done) break
          size += result.value.byteLength
          if (size > maxBytes) throw new Error('response body too large')
          chunks.push(result.value)
        }
      } catch (error) {
        await reader.cancel().catch(() => {})
        throw error
      } finally { reader.releaseLock() }
      if (timedOut) throw new Error('net.fetch timeout')
      const buf = Buffer.concat(chunks)
      return { status: res.status, headers: this.headersToObject(res.headers), bodyBase64: buf.toString('base64'), size: buf.length }
    } catch (error) {
      if ((error as Error).name === 'AbortError') throw new Error(this.closed ? 'Plugin backend is closing' : 'net.fetch timeout')
      throw new Error((error as Error).message)
    } finally {
      if (timer) clearTimeout(timer)
      this.controllers.delete(controller)
    }
  }

  async open(params: Record<string, unknown>): Promise<{ streamId: string; status: number; headers: Record<string, string>; declaredSize?: number }> {
    this.assertOpen()
    const maxBytes = params.maxBytes === undefined ? STREAM_DEFAULT_MAX : Number(params.maxBytes)
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > STREAM_MAX_LIMIT) throw new Error('Invalid backend network stream size limit')
    const timeoutMs = timeoutOf(params.timeoutMs)
    const release = this.acquire()
    const operation = (async (): Promise<{ streamId: string; status: number; headers: Record<string, string>; declaredSize?: number }> => {
      const controller = new AbortController()
      this.controllers.add(controller)
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const initial = await this.prepare(params)
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => { controller.abort(); reject(new Error('net.fetch timeout')) }, timeoutMs)
        })
        timer?.unref?.()
        const { res, request } = await Promise.race([this.send(initial, controller, this.owner.getManifest()?.net?.allowInsecure === true), timeout])
        const headers = this.headersToObject(res.headers)
        const declared = Number(res.headers.get('content-length') ?? '')
        const declaredSize = Number.isFinite(declared) && res.headers.get('content-length') !== null ? declared : undefined
        if (declaredSize !== undefined && declaredSize > maxBytes) {
          await res.body?.cancel().catch(() => {})
          this.controllers.delete(controller)
          throw new Error('response body too large')
        }
        const noBody = request.method === 'HEAD' || res.status === 204 || res.status === 304
        const reader = noBody ? undefined : res.body?.getReader()
        if (!reader && !noBody) this.controllers.delete(controller)
        const streamId = randomUUID()
        const entry: StreamEntry = { streamId, reader, controller, release, maxBytes, timeoutMs, received: 0, buffer: { pending: new Uint8Array(0) }, closed: false }
        this.streams.set(streamId, entry)
        return { streamId, status: res.status, headers, ...(declaredSize === undefined ? {} : { declaredSize }) }
      } catch (error) {
        this.controllers.delete(controller)
        release()
        if ((error as Error).name === 'AbortError') throw new Error(this.closed ? 'Plugin backend is closing' : 'net.fetch timeout')
        throw new Error((error as Error).message)
      } finally { if (timer) clearTimeout(timer) }
    })()
    this.pending.add(operation)
    try { return await operation } finally { this.pending.delete(operation) }
  }

  async read(params: Record<string, unknown>): Promise<{ bytes: Uint8Array; bytesRead: number; done: boolean }> {
    this.assertOpen()
    const streamId = text(params.streamId, 128, 'stream token')
    const entry = this.streams.get(streamId)
    if (!entry || entry.closed) throw new Error('Invalid or closed backend network stream token')
    const maxBytes = params.maxBytes === undefined ? READ_MAX_CHUNK : Number(params.maxBytes)
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > READ_MAX_CHUNK) throw new Error('Invalid backend network read size')
    if (!entry.reader) {
      this.finish(entry, true)
      return { bytes: new Uint8Array(0), bytesRead: 0, done: true }
    }
    if (entry.buffer.pending.byteLength) {
      const bytes = entry.buffer.pending.slice(0, maxBytes)
      entry.buffer.pending = entry.buffer.pending.slice(bytes.byteLength)
      entry.received += bytes.byteLength
      return { bytes, bytesRead: bytes.byteLength, done: false }
    }
    let result: StreamReadResult
    try {
      result = await this.readWithTimeout(entry)
    } catch (error) {
      this.finish(entry, true)
      throw error
    }
    if (result.done) {
      if (entry.buffer.pending.byteLength) {
        const bytes = entry.buffer.pending.slice(0, maxBytes)
        entry.buffer.pending = entry.buffer.pending.slice(bytes.byteLength)
        entry.received += bytes.byteLength
        if (!entry.buffer.pending.byteLength) this.finish(entry, true)
        return { bytes, bytesRead: bytes.byteLength, done: !entry.buffer.pending.byteLength }
      }
      this.finish(entry, true)
      return { bytes: new Uint8Array(0), bytesRead: 0, done: true }
    }
    const incoming = result.value ?? new Uint8Array(0)
    if (entry.received + entry.buffer.pending.byteLength + incoming.byteLength > entry.maxBytes) {
      this.finish(entry, true)
      throw new Error('response body too large')
    }
    const combined = entry.buffer.pending.byteLength
      ? new Uint8Array(entry.buffer.pending.byteLength + incoming.byteLength)
      : incoming
    if (entry.buffer.pending.byteLength) {
      combined.set(entry.buffer.pending)
      combined.set(incoming, entry.buffer.pending.byteLength)
    }
    const bytes = combined.slice(0, maxBytes)
    entry.buffer.pending = combined.slice(bytes.byteLength)
    entry.received += bytes.byteLength
    return { bytes, bytesRead: bytes.byteLength, done: false }
  }

  private async readWithTimeout(entry: StreamEntry): Promise<StreamReadResult> {
    return new Promise((resolve, reject) => {
      let settled = false
      const cleanup = (): void => {
        clearTimeout(timer)
        entry.controller.signal.removeEventListener('abort', onAbort)
      }
      const onAbort = (): void => {
        if (settled) return
        settled = true
        cleanup()
        reject(new Error(this.closed ? 'Plugin backend is closing' : 'network stream aborted'))
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        cleanup()
        entry.controller.abort()
        reject(new Error('network stream read timeout'))
      }, entry.timeoutMs)
      timer.unref?.()
      entry.controller.signal.addEventListener('abort', onAbort, { once: true })
      entry.reader!.read().then(
        value => { if (settled) return; settled = true; cleanup(); resolve(value) },
        error => { if (settled) return; settled = true; cleanup(); reject(error) }
      )
    })
  }

  async close(params: Record<string, unknown>): Promise<boolean> {
    const streamId = text(params.streamId, 128, 'stream token')
    const entry = this.streams.get(streamId)
    if (!entry) return false
    this.finish(entry, true)
    return true
  }

  private finish(entry: StreamEntry, cancel: boolean): void {
    if (entry.closed) return
    entry.closed = true
    this.streams.delete(entry.streamId)
    this.controllers.delete(entry.controller)
    if (cancel && entry.reader) void entry.reader.cancel().catch(() => {})
    entry.reader = undefined
    entry.release()
  }

  private headersToObject(headers: Headers): Record<string, string> {
    const out: Record<string, string> = {}
    headers.forEach((value, key) => { out[key.toLowerCase()] = value })
    return out
  }

  /** 关闭期间仍允许 network.close 与 abort 清理；新请求全部拒绝。 */
  beginClose(): void {
    if (this.closed) return
    this.closed = true
    this.detachSignal?.()
    this.detachSignal = undefined
    for (const entry of [...this.streams.values()]) {
      entry.controller.abort()
      this.finish(entry, true)
    }
    for (const controller of [...this.controllers]) controller.abort()
  }

  async dispose(): Promise<void> {
    this.beginClose()
    await Promise.allSettled([...this.pending])
  }
}
