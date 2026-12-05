/** 将已获授权的文件快照流入插件私有存储；读取中换文件或换代均放弃半成品。 */
import { createHash } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { ImportedPrivateFile } from '@shared/types/file-stream'
import { getRuntimeScope } from './PluginRuntimeScope'
import { resolveLocalFileHandle } from './localFiles'
import { reserveFileStream, writeFileStream, finishFileStream, abortFileStream } from './pluginFileStreams'

const importing = new Map<string, number>()
let active = 0
export async function importPrivateSnapshot(pluginId: string, path: string, expected: Stats, guard: () => void, validHeader?: (bytes: Buffer) => boolean): Promise<ImportedPrivateFile> {
  guard()
  if ((importing.get(pluginId) ?? 0) >= 2 || active >= 16) throw new Error('文件导入繁忙，请稍后重试')
  if (expected.size > 1024 ** 3) throw new Error('每个暂存文件不能超过 1 GiB')
  active++; importing.set(pluginId, (importing.get(pluginId) ?? 0) + 1)
  try { return await copySnapshot(pluginId, path, expected, guard, validHeader) }
  finally {
    active--; const left = (importing.get(pluginId) ?? 1) - 1
    if (left) importing.set(pluginId, left); else importing.delete(pluginId)
  }
}
async function copySnapshot(pluginId: string, path: string, expected: Stats, guard: () => void, validHeader?: (bytes: Buffer) => boolean): Promise<ImportedPrivateFile> {
  const current = (value: Stats): boolean => value.isFile() && value.dev === expected.dev && value.ino === expected.ino && value.size === expected.size && value.mtimeMs === expected.mtimeMs && value.ctimeMs === expected.ctimeMs
  guard()
  if (!current(expected) || await realpath(path) !== path) throw new Error('文件已移动或不是普通文件')
  const source = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  let streamId: string | undefined
  try {
    if (!current(await source.stat())) throw new Error('选择的文件已更换')
    if (validHeader) {
      const header = Buffer.alloc(256), { bytesRead } = await source.read(header, 0, header.length, 0)
      if (!validHeader(header.subarray(0, bytesRead))) throw new Error('文件内容不是受支持的图片')
    }
    guard()
    const suffix = extname(path).slice(1).toLowerCase(), extension = /^[a-z0-9]{1,12}$/.test(suffix) && suffix !== 'part' ? suffix : 'bin'
    streamId = (await reserveFileStream(pluginId, { extension }, expected.size)).streamId
    const hash = createHash('sha256'), buffer = new ArrayBuffer(512 * 1024), bytes = Buffer.from(buffer)
    let position = 0, sequence = 0
    while (position < expected.size) {
      guard()
      const { bytesRead } = await source.read(bytes, 0, Math.min(bytes.length, expected.size - position), position)
      if (!bytesRead) throw new Error('文件在暂存时发生变化')
      hash.update(bytes.subarray(0, bytesRead))
      await writeFileStream(pluginId, streamId, sequence++, bytesRead === bytes.length ? buffer : buffer.slice(0, bytesRead))
      position += bytesRead
    }
    if (!current(await source.stat()) || await realpath(path) !== path || !current(await lstat(path))) throw new Error('文件在暂存时发生变化')
    guard()
    const result = await finishFileStream(pluginId, streamId)
    return { id: result.id, name: basename(path), size: result.size, hash: hash.digest('hex') }
  } catch (error) { if (streamId) await abortFileStream(pluginId, streamId).catch(() => {}); throw error }
  finally { await source.close() }
}

export async function importGrantedFile(pluginId: string, id: string): Promise<ImportedPrivateFile> {
  const scope = getRuntimeScope(pluginId)
  const guard = (): void => { if (!scope?.isCurrent() || scope.signal.aborted || scope.isClosing) throw new Error('文件导入已取消') }
  guard()
  const path = await resolveLocalFileHandle(pluginId, id)
  return importPrivateSnapshot(pluginId, path, await lstat(path), guard)
}
