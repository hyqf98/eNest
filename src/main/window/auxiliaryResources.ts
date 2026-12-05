/** 仅给一个辅助窗口委派媒体读取与拖出副本；URL 不是通用文件 URL，撤销会中断在途流。 */
import { randomUUID } from 'node:crypto'
import { mkdtemp, open, rm } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { app, nativeImage, type BrowserWindow } from 'electron'
import type { AuxiliaryResource } from '@shared/types/auxiliary'
import { openPrivateFileReader } from '@main/plugin/pluginFileStreams'
import { openPrivateImageReader } from '@main/plugin/pluginPrivateDocuments'
import { systemImagePreview } from './auxiliaryImagePreview'
import type { PluginRuntimeScope } from '@main/plugin/PluginRuntimeScope'

const formats: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', heic: 'image/heic', heif: 'image/heif', tif: 'image/tiff', tiff: 'image/tiff', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg', ogg: 'video/ogg', mkv: 'video/x-matroska', mpeg: 'video/mpeg', mpg: 'video/mpeg' }
const keyPattern = /^[a-zA-Z0-9_-]{1,80}$/
type Lease = { resource: AuxiliaryResource; abort: AbortController }
let activeCopies = 0
const stagedDirs = new Set<string>()
let cleanupBound = false

export function createAuxiliaryResources(scope: PluginRuntimeScope, windowId: string, current: () => boolean) {
  const leases = new Map<string, Lease>(), prefix = `enest://aux-resource/${windowId}/`, owner = scope.owner.pluginId
  let reading = 0, pendingCopy = false
  let drag: { key: string; path: string; icon: Electron.NativeImage; remove: () => void } | undefined
  const resetDrag = (): void => { drag?.remove(); drag = undefined }
  function assign(resources: AuxiliaryResource[]): void {
    if (!Array.isArray(resources) || resources.length > 32) throw new Error('辅助窗口最多委派 32 个资源')
    const next = new Map<string, AuxiliaryResource>()
    for (const value of resources) {
      if (!value || typeof value.key !== 'string' || !keyPattern.test(value.key) || next.has(value.key) || !['file', 'backgroundImage'].includes(value.kind) || typeof value.id !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(value.id) || ['.', '..'].includes(value.id) || typeof value.name !== 'string' || !value.name || value.name.length > 255) throw new Error('辅助资源描述无效')
      next.set(value.key, value)
    }
    for (const [key, lease] of leases) {
      const value = next.get(key)
      if (value && value.kind === lease.resource.kind && value.id === lease.resource.id && value.name === lease.resource.name) { next.delete(key); continue }
      lease.abort.abort(); leases.delete(key); if (drag?.key === key) resetDrag()
    }
    for (const [key, resource] of next) leases.set(key, { resource, abort: new AbortController() })
  }
  const find = (key: string): Lease => {
    const lease = leases.get(key)
    if (!current() || !lease || lease.abort.signal.aborted) throw new Error('资源不属于当前辅助窗口')
    return lease
  }
  const keyFromUrl = (url: string): string => url.startsWith(prefix) ? url.slice(prefix.length) : ''
  const allows = (url: string, type: string): boolean => (type === 'image' || type === 'media') && leases.has(keyFromUrl(url))
  const reader = (lease: Lease) => lease.resource.kind === 'backgroundImage'
    ? openPrivateImageReader({ pluginId: owner, current, signal: lease.abort.signal }, lease.resource.id) : openPrivateFileReader(owner, lease.resource.id)
  async function respond(request: Request): Promise<Response> {
    if (!['GET', 'HEAD'].includes(request.method) || reading >= 20) return new Response(null, { status: 429 })
    reading++
    let streaming = false
    try {
      const lease = find(keyFromUrl(request.url)), resource = lease.resource
      const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" })
      const { handle, meta } = await reader(lease)
      try {
        find(resource.key); lease.abort.signal.throwIfAborted()
        const mime = formats[meta.extension]
        if (!mime) return new Response(null, { status: 415 })
        if (['heic', 'heif', 'tif', 'tiff'].includes(meta.extension) && ['darwin', 'win32'].includes(process.platform)) {
          headers.set('Content-Type', 'image/png')
          return new Response(request.method === 'HEAD' ? null : await systemImagePreview(handle, meta.extension, meta.size, AbortSignal.any([lease.abort.signal, request.signal, scope.signal])), { headers })
        }
        headers.set('Content-Type', mime); headers.set('Accept-Ranges', 'bytes')
        const range = request.headers.get('range'), match = range && /^bytes=(\d*)-(\d*)$/.exec(range)
        let start = 0, end = meta.size - 1
        if (range) {
          if (match) {
            start = match[1] ? Number(match[1]) : Math.max(0, meta.size - Number(match[2]))
            if (match[1] && match[2]) end = Math.min(end, Number(match[2]))
          }
          if (!match || !match[1] && !match[2] || !Number.isSafeInteger(start) || start > end) {
            headers.set('Content-Range', `bytes */${meta.size}`); return new Response(null, { status: 416, headers })
          }
          headers.set('Content-Range', `bytes ${start}-${end}/${meta.size}`)
        }
        const status = range ? 206 : 200
        headers.set('Content-Length', String(end - start + 1))
        if (!meta.size || request.method === 'HEAD') return new Response(null, { status, headers })
        const signal = AbortSignal.any([lease.abort.signal, request.signal, scope.signal])
        const stream = handle.createReadStream({ start, end, signal, highWaterMark: 64 * 1024 })
        streaming = true; stream.once('close', () => { reading-- })
        return new Response(Readable.toWeb(stream, { strategy: { highWaterMark: 64 * 1024, size: (chunk: Uint8Array) => chunk.byteLength } }) as ReadableStream, { status, headers })
      } finally { if (!streaming) await handle.close() }
    } catch { return new Response(null, { status: 404 }) }
    finally { if (!streaming) reading-- }
  }
  async function prepare(key: string): Promise<void> {
    const lease = find(key)
    if (drag?.key === key) return
    if (pendingCopy || activeCopies >= 4) throw new Error('拖出副本正在准备，请稍后重试')
    resetDrag(); pendingCopy = true; activeCopies++
    let dir: string | undefined, retained = false, removed = false
    const remove = (): void => { if (!removed) { removed = true; activeCopies--; if (dir) { const path = dir; void rm(path, { recursive: true, force: true }).then(() => stagedDirs.delete(path)).catch(() => {}) } } }
    try {
      dir = await mkdtemp(join(tmpdir(), 'enest-drag-'))
      stagedDirs.add(dir)
      if (!cleanupBound) { cleanupBound = true; app.once('will-quit', () => { for (const path of stagedDirs) { try { rmSync(path, { recursive: true, force: true }) } catch { /* 系统目标仍可能占用拖出中的临时文件。 */ } } }) }
      let name = basename(lease.resource.name).replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 160)
      if (!name || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name)) name = `file-${randomUUID()}`
      const { handle, meta } = await reader(lease)
      const suffix = extname(name).slice(1).toLowerCase()
      if (meta.extension !== 'bin' && suffix !== meta.extension && !(meta.extension === 'jpg' && suffix === 'jpeg')) name = `${name}.${meta.extension}`
      if (meta.extension === 'bin' && /^[a-z0-9]{1,12}$/.test(suffix) && suffix !== 'bin' && suffix !== 'part') name = `${name}.bin`
      const path = join(dir, name)
      try {
        const file = await open(path, 'wx', 0o600)
        try { await pipeline(handle.createReadStream(), file.createWriteStream(), { signal: AbortSignal.any([lease.abort.signal, scope.signal]) }) }
        finally { await file.close() }
      } finally { await handle.close() }
      let icon = await app.getFileIcon(path, { size: 'small' }).catch(() => nativeImage.createEmpty())
      if (icon.isEmpty()) icon = nativeImage.createFromBuffer(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64'))
      find(key); lease.abort.signal.throwIfAborted()
      drag = { key, path, icon, remove }; retained = true
    } finally { pendingCopy = false; if (!retained) remove() }
  }
  function start(key: string, win: BrowserWindow): boolean {
    find(key)
    if (!win.isVisible() || !drag || drag.key !== key) throw new Error('副本尚未就绪，请再拖一次')
    const staged = drag; drag = undefined
    try { win.webContents.startDrag({ file: staged.path, icon: staged.icon }); return true }
    finally { setTimeout(staged.remove, 60000).unref() }
  }
  return { assign, respond, allows, prepare, start, close() { assign([]); resetDrag() } }
}
