/** 插件后端按授权目标分块写入：同目录临时文件，提交时 fsync + 原子替换，取消或关闭时回收。 */
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, rename, rm, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { syncDirectory } from './pluginStorageIO'

const MAX_WRITES = 4
const MAX_CHUNK_BYTES = 256 * 1024
const DEFAULT_MAX_BYTES = 1024 * 1024 * 1024
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024

interface WriteEntry {
  file: FileHandle
  temp: string
  target: string
  name: string
  maxBytes: number
  written: number
  sequence: number
  failure?: string
  closing?: Promise<unknown>
  writes: Set<Promise<unknown>>
}

const text = (value: unknown, max: number, label: string): string => {
  if (typeof value !== 'string' || !value || value.length > max || value.includes('\0')) throw new Error(`Invalid backend write ${label}`)
  return value
}

/** 写入流只接受当前实例的授权句柄，不接受路径字符串；资源在提交、取消或后端关闭时回收。 */
export class PluginBackendWrites {
  private entries = new Map<string, WriteEntry>()
  private openings = new Set<Promise<unknown>>()
  private closed = false

  constructor(private pluginId: string, private assertCurrent: () => void) {}

  private assertOpen(): void {
    this.assertCurrent()
    if (this.closed) throw new Error('Plugin backend is closing')
  }

  async open(params: Record<string, unknown>): Promise<{ token: string; name: string; maxBytes: number }> {
    this.assertOpen()
    const handleId = text(params.handleId, 512, 'handle')
    const rawName = params.name
    let requestedName: string | undefined
    if (rawName !== undefined && rawName !== '') {
      if (typeof rawName !== 'string' || rawName.length > 255 || rawName.includes('\0')) throw new Error('Invalid backend write name')
      requestedName = rawName
    }
    const maxBytes = params.maxBytes === undefined ? DEFAULT_MAX_BYTES : Number(params.maxBytes)
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_FILE_BYTES) throw new Error('Invalid backend write size limit')
    if (this.entries.size + this.openings.size >= MAX_WRITES) throw new Error('Backend write stream limit reached')
    const operation = (async () => {
      const files = await import('./localFiles')
      this.assertCurrent()
      const base = await files.resolveLocalFileHandle(this.pluginId, handleId, 'write')
      this.assertOpen()
      const info = await lstat(base).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      let target: string
      let name: string
      if (info?.isDirectory()) {
        if (!requestedName) throw new Error('Invalid backend write name')
        target = await files.resolveLocalDirectoryTarget(this.pluginId, handleId, requestedName)
        name = requestedName
      } else {
        if (requestedName) throw new Error('name is only valid for directory handles')
        if (info && (info.isSymbolicLink() || !info.isFile())) throw new Error('Selected target is not a supported regular file')
        target = base
        name = basename(base)
      }
      this.assertOpen()
      const existing = await lstat(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      if (existing?.isSymbolicLink() || (existing && !existing.isFile())) throw new Error('Selected target is not a supported regular file')
      const temporary = join(dirname(target), `.enest-write-${randomUUID()}.tmp`)
      const mode = existing ? (Number(existing.mode) & 0o777) || 0o600 : 0o600
      const file = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0), mode)
      try {
        this.assertOpen()
      } catch (error) {
        await file.close().catch(() => {})
        await rm(temporary, { force: true }).catch(() => {})
        throw error
      }
      const token = randomUUID()
      this.entries.set(token, { file, temp: temporary, target, name, maxBytes, written: 0, sequence: 0, writes: new Set() })
      return { token, name, maxBytes }
    })()
    this.openings.add(operation)
    try { return await operation } finally { this.openings.delete(operation) }
  }

  async write(params: Record<string, unknown>): Promise<boolean> {
    this.assertOpen()
    const token = text(params.token, 128, 'token')
    const entry = this.entries.get(token)
    if (!entry || entry.closing) throw new Error('Invalid or closed backend write token')
    if (entry.failure) throw new Error(entry.failure)
    const sequence = params.sequence
    if (!Number.isSafeInteger(sequence) || sequence !== entry.sequence) {
      entry.failure = 'Backend write sequence mismatch; abort this write'
      throw new Error(entry.failure)
    }
    const raw = params.bytes
    let chunk: Buffer
    if (raw instanceof Uint8Array) chunk = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
    else if (raw instanceof ArrayBuffer) chunk = Buffer.from(raw)
    else throw new Error('Invalid backend write bytes')
    if (!chunk.length || chunk.length > MAX_CHUNK_BYTES) throw new Error('Invalid backend write chunk')
    if (entry.written + chunk.length > entry.maxBytes) {
      entry.failure = 'Backend write exceeds size limit; abort this write'
      throw new Error(entry.failure)
    }
    if (entry.writes.size > 0) throw new Error('Concurrent backend write is not supported')
    entry.sequence++
    const operation = (async () => {
      try {
        let offset = 0
        while (offset < chunk.length) {
          const { bytesWritten } = await entry.file.write(chunk, offset, chunk.length - offset)
          if (!bytesWritten) throw new Error('Backend write made no progress')
          offset += bytesWritten
        }
        entry.written += chunk.length
        this.assertOpen()
        return true
      } catch (error) {
        entry.failure = `Backend write failed and must be aborted: ${(error as Error).message}`
        throw error
      }
    })()
    entry.writes.add(operation)
    try { return await operation } finally { entry.writes.delete(operation) }
  }

  async commit(params: Record<string, unknown>): Promise<{ name: string; size: number }> {
    this.assertOpen()
    const token = text(params.token, 128, 'token')
    const entry = this.entries.get(token)
    if (!entry || entry.closing) throw new Error('Invalid or closed backend write token')
    if (entry.failure) throw new Error(entry.failure)
    const closing = (async () => {
      await Promise.allSettled([...entry.writes])
      if (entry.failure) throw new Error(entry.failure)
      await entry.file.sync()
      await entry.file.close()
      const current = await lstat(entry.target).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      if (current?.isSymbolicLink() || (current && !current.isFile())) throw new Error('Selected target is not a supported regular file')
      this.assertOpen()
      await rename(entry.temp, entry.target)
      this.entries.delete(token)
      try { await syncDirectory(dirname(entry.target)) }
      catch (error) { throw new Error('Backend write was committed but its durability is uncertain; check the selected file before retrying', { cause: error }) }
      return { name: entry.name, size: entry.written }
    })()
    entry.closing = closing
    try { return await closing } catch (error) {
      await entry.file.close().catch(() => {})
      await rm(entry.temp, { force: true }).catch(() => {})
      if (this.entries.get(token) === entry) this.entries.delete(token)
      throw error
    }
  }

  /** 取消可在后端关闭期间调用，幂等；已提交或未知句柄返回 false。 */
  async abort(params: Record<string, unknown>): Promise<boolean> {
    const token = text(params.token, 128, 'token')
    const entry = this.entries.get(token)
    if (!entry) return false
    if (entry.closing) {
      await entry.closing.catch(() => {})
      return this.entries.get(token) === entry
    }
    entry.closing = (async () => {
      await Promise.allSettled([...entry.writes])
      await entry.file.close().catch(() => {})
      await rm(entry.temp, { force: true })
    })()
    try { await entry.closing } finally { if (this.entries.get(token) === entry) this.entries.delete(token) }
    return true
  }

  async dispose(): Promise<void> {
    this.closed = true
    await Promise.allSettled([...this.openings])
    const entries = [...this.entries]
    this.entries.clear()
    await Promise.allSettled(entries.map(async ([, entry]) => {
      await entry.closing?.catch(() => {})
      await entry.file.close().catch(() => {})
      await rm(entry.temp, { force: true }).catch(() => {})
    }))
  }
}
