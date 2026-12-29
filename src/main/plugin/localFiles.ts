/** 管理用户选定目标产生的实例文件句柄；授权与刷新按归属校验，插件不能凭路径直接读写。 */
import { randomUUID } from 'node:crypto'
import { constants, existsSync, realpathSync, statSync, watch, type BigIntStats, type FSWatcher } from 'node:fs'
import { lstat, open, realpath, readdir, rename, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { app, dialog, nativeImage, shell } from 'electron'
import type { LocalFileHandle, LocalFilePickOptions, LocalFileWatchEvent } from '@shared/types/local-files'
import type { ClipboardFileInspection } from '@shared/types/plugin-tools'
import { pluginHost } from '@main/plugin/PluginHost'
import { acquireQuickInteraction } from '@main/window/createQuickWindow'
import { getAuxiliaryDialogParent } from '@main/window/pluginAuxiliaryWindows'
import { acquirePluginActivity } from '@main/plugin/activityRegistry'
import { getRuntimeScope, type PluginRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { assertInteractive, assertInteractionEpoch, getInteractionEpoch, trackNativeInteraction } from '@main/plugin/pluginInteractionPolicy'

interface Grant {
  path: string
  root: string
  kind: LocalFileHandle['kind']
  writable: boolean
  temporary: boolean
  pendingCreate?: boolean
  /** 目录授权及派生的子句柄共用来源编号，撤销授权时一起失效。 */
  directoryOwner?: string
  directoryIdentity?: string
}
/** Internal native-backend lifetime guard; never accepted from renderer options. */
export interface LocalFileOperationControl { signal?: AbortSignal; assertCurrent?: () => void }
export type LocalFilePickerControl = LocalFileOperationControl
const grants = new Map<string, Map<string, Grant>>()
const exportsByPlugin = new Map<string, Map<string, { paths: string[]; icon: Electron.NativeImage; expiresAt: number }>>()
const activeDrags = new Map<string, () => void>()
const activePickers = new Map<string, Set<() => void>>()
const owners = new Map<string, symbol>()
const activeReads = new Map<symbol, number>()

function guardOwner(pluginId: string): () => void {
  const owner = owners.get(pluginId) ?? Symbol(pluginId)
  owners.set(pluginId, owner)
  return () => {
    if (owners.get(pluginId) !== owner) throw new Error('plugin file operation expired')
  }
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

function pickerGuard(pluginId: string, control: LocalFilePickerControl): () => void {
  const assertOwner = guardOwner(pluginId)
  return () => {
    assertOwner()
    if (control.signal?.aborted) throw new Error('file picker cancelled')
    control.assertCurrent?.()
  }
}

function waitForPicker<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending
  // Open/save dialogs have no cross-platform programmatic cancellation API.
  // Detach the operation immediately; a late native response must not mint a grant.
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(new Error('file picker cancelled')) }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    void pending.then(value => { signal.removeEventListener('abort', abort); resolve(value) },
      error => { signal.removeEventListener('abort', abort); reject(error) })
  })
}

export async function grantLocalFile(
  pluginId: string, path: string, options: { writable?: boolean; temporary?: boolean } = {}, assertCurrent?: () => void
): Promise<LocalFileHandle> {
  const assertOwner = guardOwner(pluginId)
  assertCurrent?.()
  if (!path || !isAbsolute(path)) throw new Error('an absolute selected path is required')
  const canonical = await realpath(path)
  const info = await stat(canonical)
  assertOwner()
  assertCurrent?.()
  if (!info.isFile() && !info.isDirectory()) throw new Error('unsupported file type')
  const id = randomUUID()
  const bag = grants.get(pluginId) ?? new Map<string, Grant>()
  if (bag.size >= 8192) throw new Error('local file handle limit reached; reopen the plugin')
  const kind = info.isDirectory() ? 'directory' : 'file'
  bag.set(id, { path: canonical, root: canonical, kind, writable: options.writable ?? false, temporary: options.temporary ?? false })
  grants.set(pluginId, bag)
  return { id, name: basename(canonical), kind, size: info.size, displayPath: canonical }
}

export function releaseLocalFileHandles(pluginId: string, handles: Pick<LocalFileHandle, 'id'>[]): void {
  const bag = grants.get(pluginId)
  const ids = new Set(handles.map(handle => handle.id))
  if (bag) for (const [id, grant] of bag) {
    if (grant.directoryOwner && ids.has(grant.directoryOwner)) ids.add(id)
  }
  const active = watches.get(pluginId)
  if (active) for (const watch of [...active.values()]) if (ids.has(watch.handleId)) stopLocalWatch(watch, 'released', true)
  for (const id of ids) bag?.delete(id)
}

/** 页面用这个固定标记引用自己的持续目录授权，真实句柄 id 不出宿主。 */
export const DIRECTORY_GRANT_HANDLE = 'directory-grant'
/** 每个插件当前实例的持续目录授权句柄 id；实例退役时 releaseLocalFiles 清掉。 */
const directoryGrantHandles = new Map<string, Map<string, string>>()

export function setDirectoryGrantHandle(pluginId: string, handleId: string | null, key = '', identity?: string): void {
  const handles = directoryGrantHandles.get(pluginId) ?? new Map<string, string>()
  if (handleId) {
    const grant = grants.get(pluginId)?.get(handleId)
    if (!grant) throw new Error('目录句柄已失效，请重新关联')
    grant.directoryOwner = handleId
    grant.directoryIdentity = identity
    handles.set(key, handleId)
  } else handles.delete(key)
  if (handles.size) directoryGrantHandles.set(pluginId, handles)
  else directoryGrantHandles.delete(pluginId)
}

export function hasDirectoryGrantHandle(pluginId: string, key = ''): boolean {
  const id = directoryGrantHandles.get(pluginId)?.get(key)
  return Boolean(id && grants.get(pluginId)?.has(id))
}

export function takeDirectoryGrantHandle(pluginId: string, key = ''): string | null {
  const id = directoryGrantHandles.get(pluginId)?.get(key) ?? null
  setDirectoryGrantHandle(pluginId, null, key)
  return id
}

export function releaseDirectoryGrants(pluginId: string): void {
  const handles = directoryGrantHandles.get(pluginId)
  if (handles) releaseLocalFileHandles(pluginId, Array.from(handles.values(), id => ({ id })))
  directoryGrantHandles.delete(pluginId)
}

function expandGrantHandle(pluginId: string, id: string): string {
  if (id !== DIRECTORY_GRANT_HANDLE && !id.startsWith(DIRECTORY_GRANT_HANDLE + ':')) return id
  const key = id === DIRECTORY_GRANT_HANDLE ? '' : id.slice(DIRECTORY_GRANT_HANDLE.length + 1)
  if (id !== DIRECTORY_GRANT_HANDLE && !key) throw new Error('目录授权名称不能为空')
  const real = directoryGrantHandles.get(pluginId)?.get(key)
  if (!real) throw new Error('directory grant unavailable; call localFiles.directoryGrant() to check')
  return real
}

export async function resolveLocalFileHandle(pluginId: string, id: string, access: 'read' | 'write' = 'read'): Promise<string> {
  const assertOwner = guardOwner(pluginId)
  id = expandGrantHandle(pluginId, id)
  const grant = grants.get(pluginId)?.get(id)
  if (!grant || (access === 'write' && !grant.writable)) throw new Error('invalid or expired local file handle')
  if (grant.directoryIdentity) {
    const root = await lstat(grant.root, { bigint: true })
    if (!root.isDirectory() || [root.dev, root.ino, root.birthtimeNs].join(':') !== grant.directoryIdentity) {
      throw new Error('授权目录已更换，请重新授权')
    }
  }
  const canonical = grant.pendingCreate
    ? resolve(await realpath(dirname(grant.path)), basename(grant.path))
    : await realpath(grant.path)
  if (grant.pendingCreate) {
    const info = await lstat(canonical).catch(error => { if (error.code === 'ENOENT') return null; throw error })
    if (info?.isSymbolicLink() || (info && !info.isFile())) throw new Error('selected target changed type')
  }
  assertOwner()
  if (grants.get(pluginId)?.get(id) !== grant) throw new Error('invalid or expired local file handle')
  // A selected path replaced by a symlink must not escape its original grant.
  if (!inside(grant.root, canonical)) throw new Error('selected path changed outside its granted scope')
  return canonical
}

/** Bounded content reads from an explicitly selected, runtime-owned file. */
export async function readLocalFile(pluginId: string, input: { handleId: string; encoding?: 'text' | 'dataUrl'; maxBytes?: number }): Promise<string> {
  const assertOwner = guardOwner(pluginId), owner = owners.get(pluginId)!
  const encoding = input.encoding ?? 'text'
  if (encoding !== 'text' && encoding !== 'dataUrl') throw new Error('unsupported file encoding')
  const limit = input.maxBytes ?? (encoding === 'text' ? 2 : 16) * 1024 * 1024
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 32 * 1024 * 1024) throw new Error('maxBytes must be between 1 and 32 MiB')
  if ((activeReads.get(owner) ?? 0) >= 2) throw new Error('local file read limit (2) reached')
  activeReads.set(owner, (activeReads.get(owner) ?? 0) + 1)
  const release = acquirePluginActivity(pluginId, `file-read:${randomUUID()}`, '读取已选择的文件')
  try {
    const path = await resolveLocalFileHandle(pluginId, input.handleId, 'read')
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const info = await file.stat()
      if (!info.isFile() || info.size > limit) throw new Error('selected file exceeds maxBytes or is not a regular file')
      const chunks: Buffer[] = []
      let total = 0
      while (true) {
        assertOwner()
        const block = Buffer.allocUnsafe(Math.min(64 * 1024, limit + 1 - total))
        const { bytesRead } = await file.read(block, 0, block.length, null)
        if (!bytesRead) break
        total += bytesRead
        if (total > limit) throw new Error('selected file exceeds maxBytes')
        chunks.push(block.subarray(0, bytesRead))
      }
      assertOwner()
      const bytes = Buffer.concat(chunks)
      if (encoding === 'text') return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      const prefix = bytes.subarray(0, 16)
      const mime = prefix.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png'
        : prefix[0] === 255 && prefix[1] === 216 ? 'image/jpeg'
        : prefix.toString('ascii', 0, 3) === 'GIF' ? 'image/gif'
        : prefix.toString('ascii', 0, 4) === 'RIFF' && prefix.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp'
        : prefix.toString('ascii', 0, 2) === 'BM' ? 'image/bmp' : 'application/octet-stream'
      return `data:${mime};base64,${bytes.toString('base64')}`
    } finally { await file.close() }
  } finally {
    release()
    const count = (activeReads.get(owner) ?? 1) - 1
    if (count) activeReads.set(owner, count); else activeReads.delete(owner)
  }
}

export async function pickLocalFiles(pluginId: string, options: LocalFilePickOptions = {}, control: LocalFilePickerControl = {}): Promise<LocalFileHandle[]> {
  assertInteractive(pluginId)
  const assertOwner = pickerGuard(pluginId, control)
  assertOwner()
  const kind = options.kind ?? 'file'
  if (options.access !== undefined && !['read', 'write'].includes(options.access)) throw new Error('invalid file access')
  if (!['file', 'directory', 'any'].includes(kind)) throw new Error('invalid selection kind')
  const properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> = kind === 'directory' ? ['openDirectory'] : kind === 'any' ? ['openFile', 'openDirectory'] : ['openFile']
  if (options.multiple) properties.push('multiSelections')
  const releaseWindow = pluginHost.acquireWindowInteraction(pluginId)
  const releaseFocus = acquireQuickInteraction()
  const releaseActivity = acquirePluginActivity(pluginId, `picker:${randomUUID()}`, '本地文件选择')
  const pickers = activePickers.get(pluginId) ?? new Set<() => void>()
  activePickers.set(pluginId, pickers)
  let active = true
  const release = () => {
    if (!active) return
    active = false
    pickers.delete(release)
    if (activePickers.get(pluginId) === pickers && !pickers.size) activePickers.delete(pluginId)
    releaseWindow()
    releaseFocus()
    releaseActivity()
  }
  pickers.add(release)
  const created: string[] = []
  const rollback = (): void => { for (const id of created) grants.get(pluginId)?.delete(id) }
  const abort = (): void => { rollback(); release() }
  control.signal?.addEventListener('abort', abort, { once: true })
  try {
    assertOwner()
    const container = pluginHost.getContainerWindow(pluginId)
    const parent = getAuxiliaryDialogParent(pluginId) ?? (container?.isVisible() ? container : undefined)
    assertInteractive(pluginId)
    const nativeResult = trackNativeInteraction(parent ? dialog.showOpenDialog(parent, { properties, title: options.access === 'write' ? '选择允许插件修改的文件或目录' : '选择允许插件读取的文件或目录' }) : dialog.showOpenDialog({ properties, title: options.access === 'write' ? '选择允许插件修改的文件或目录' : '选择允许插件读取的文件或目录' }))
    const result = await waitForPicker(nativeResult, control.signal)
    assertOwner()
    if (result.canceled) return []
    const results = await Promise.allSettled(result.filePaths.map(async path => {
      const handle = await grantLocalFile(pluginId, path, { writable: options.access === 'write' }, assertOwner)
      created.push(handle.id)
      try { assertOwner(); return handle }
      catch (error) { grants.get(pluginId)?.delete(handle.id); throw error }
    }))
    assertOwner()
    const failure = results.find(result => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
    return results.map(result => (result as PromiseFulfilledResult<LocalFileHandle>).value)
  } catch (error) {
    rollback()
    throw error
  } finally { control.signal?.removeEventListener('abort', abort); release() }
}

/** A save picker grants exactly one new or existing destination, never its siblings. */
export async function pickLocalSaveFile(pluginId: string, options: { defaultName?: string } = {}, control: LocalFilePickerControl = {}): Promise<LocalFileHandle | null> {
  assertInteractive(pluginId)
  if (options.defaultName !== undefined && (typeof options.defaultName !== 'string' || options.defaultName.length > 255 || options.defaultName.includes('\0'))) {
    throw new Error('invalid default file name')
  }
  const suggestedName = options.defaultName ? basename(options.defaultName) : undefined
  if (suggestedName !== undefined && (!suggestedName || suggestedName === '.' || suggestedName === '..')) {
    throw new Error('invalid default file name')
  }
  const assertOwner = pickerGuard(pluginId, control)
  const container = pluginHost.getContainerWindow(pluginId)
  const parent = getAuxiliaryDialogParent(pluginId) ?? (container?.isVisible() ? container : undefined)
  assertOwner()
  const releaseWindow = pluginHost.acquireWindowInteraction(pluginId)
  const releaseActivity = acquirePluginActivity(pluginId, `picker:${randomUUID()}`, '选择文件保存位置')
  const releaseFocus = acquireQuickInteraction()
  const pickers = activePickers.get(pluginId) ?? new Set<() => void>()
  activePickers.set(pluginId, pickers)
  let active = true
  const release = (): void => {
    if (!active) return
    active = false; pickers.delete(release)
    if (activePickers.get(pluginId) === pickers && !pickers.size) activePickers.delete(pluginId)
    releaseWindow(); releaseFocus(); releaseActivity()
  }
  pickers.add(release)
  control.signal?.addEventListener('abort', release, { once: true })
  try {
    assertOwner()
    const input = {
      title: '选择允许插件写入的文件',
      ...(suggestedName ? { defaultPath: suggestedName } : {})
    }
    assertInteractive(pluginId)
    const nativeResult = trackNativeInteraction(parent ? dialog.showSaveDialog(parent, input) : dialog.showSaveDialog(input))
    const answer = await waitForPicker(nativeResult, control.signal)
    assertOwner()
    if (answer.canceled || !answer.filePath) return null
    const path = resolve(await realpath(dirname(answer.filePath)), basename(answer.filePath))
    const info = await lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error })
    if (info?.isSymbolicLink() || (info && !info.isFile())) throw new Error('only regular file targets are supported')
    assertOwner()
    const id = randomUUID(), bag = grants.get(pluginId) ?? new Map<string, Grant>()
    if (bag.size >= 8192) throw new Error('local file handle limit reached; reopen the plugin')
    bag.set(id, { path, root: path, kind: 'file', writable: true, temporary: false, pendingCreate: !info })
    grants.set(pluginId, bag)
    return { id, name: basename(path), kind: 'file', size: info?.size ?? 0, displayPath: path }
  } finally { control.signal?.removeEventListener('abort', release); release() }
}

/** Resolve a child target without following an existing symlink out of a chosen directory. */
export async function resolveLocalDirectoryTarget(pluginId: string, handleId: string, name: string): Promise<string> {
  const assertOwner = guardOwner(pluginId)
  const directory = await resolveLocalFileHandle(pluginId, handleId, 'write')
  if (!(await stat(directory)).isDirectory() || basename(name) !== name || !name || name === '.' || name === '..') throw new Error('invalid download destination')
  const target = resolve(directory, name)
  const info = await lstat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (info?.isSymbolicLink() || (info && !info.isFile())) throw new Error('download target is not a regular file')
  assertOwner()
  return target
}

export async function localFilesFromDrop(pluginId: string, paths: string[], parentWindow?: Electron.BrowserWindow, guard?: () => void): Promise<LocalFileHandle[]> {
  assertInteractive(pluginId)
  if (!Array.isArray(paths) || !paths.length || paths.length > 20 || paths.some(path => typeof path !== 'string' || path.length > 32768 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path) || !isAbsolute(path))) throw new Error('invalid dropped files')
  const scope = getRuntimeScope(pluginId)!, epoch = getInteractionEpoch(scope), owner = guardOwner(pluginId)
  const assertOwner = (): void => { owner(); guard?.(); assertInteractionEpoch(scope, epoch) }
  const container = pluginHost.getContainerWindow(pluginId)
  const parent = parentWindow ?? (container?.isVisible() ? container : getAuxiliaryDialogParent(pluginId))
  if (!parent || parent.isDestroyed()) throw new Error('plugin window unavailable')
  const releaseWindow = pluginHost.acquireWindowInteraction(pluginId)
  const releaseFocus = acquireQuickInteraction()
  try {
    assertInteractive(pluginId)
    const answer = await trackNativeInteraction(dialog.showMessageBox(parent, { type: 'question', message: '允许插件读取这些拖入的文件？', detail: paths.slice(0, 20).join('\n'), buttons: ['取消', '允许读取'], defaultId: 0, cancelId: 0 }))
    assertOwner()
    if (answer.response !== 1) return []
    const handles: LocalFileHandle[] = []
    try {
      for (const path of new Set(paths)) handles.push(await grantLocalFile(pluginId, path, { writable: false }, assertOwner))
      assertOwner(); return handles
    } catch (error) { releaseLocalFileHandles(pluginId, handles); throw error }
  } finally { releaseWindow(); releaseFocus() }
}

function dirnameOf(path: string): string {
  const parent = resolve(path, '..')
  return parent === path ? path : parent
}

export async function listLocalFiles(pluginId: string, input: { handleId: string; relativePath?: string }): Promise<{ directory: LocalFileHandle; entries: LocalFileHandle[] }> {
  const assertOwner = guardOwner(pluginId)
  const base = await resolveLocalFileHandle(pluginId, input.handleId)
  assertOwner()
  const parentId = expandGrantHandle(pluginId, input.handleId)
  const parentGrant = grants.get(pluginId)!.get(parentId)!
  const issue = async (target: string) => {
    const handle = await grantLocalFile(pluginId, target, parentGrant, () => {
      assertOwner()
      if (grants.get(pluginId)?.get(parentId) !== parentGrant) throw new Error('目录授权已失效')
    })
    const child = grants.get(pluginId)!.get(handle.id)!
    child.root = parentGrant.root
    child.directoryOwner = parentGrant.directoryOwner
    child.directoryIdentity = parentGrant.directoryIdentity
    return handle
  }
  const path = await realpath(resolve(base, input.relativePath ?? '.'))
  if (!inside(parentGrant.root, path)) throw new Error('directory is outside selected scope')
  const dirInfo = await stat(path)
  if (!dirInfo.isDirectory()) throw new Error('not a directory')
  const names = await readdir(path)
  const entries: LocalFileHandle[] = []
  for (const name of names.sort((a, b) => a.localeCompare(b))) {
    assertOwner()
    const child = resolve(path, name)
    try {
      const info = await lstat(child)
      assertOwner()
      // Do not silently traverse links out of the user's selected directory.
      if (info.isSymbolicLink()) continue
      entries.push(await issue(child))
    } catch { /* disappeared or unreadable: another entry remains usable */ }
  }
  assertOwner()
  const directory = await issue(path)
  return { directory, entries }
}

export async function revealLocalFile(pluginId: string, handleId: string): Promise<boolean> {
  assertInteractive(pluginId)
  const scope = getRuntimeScope(pluginId)!, epoch = getInteractionEpoch(scope)
  const path = await resolveLocalFileHandle(pluginId, handleId)
  assertInteractionEpoch(scope, epoch)
  assertInteractive(scope)
  shell.showItemInFolder(path)
  return true
}

/** Guessed paths must not become a filesystem-existence oracle. */
export async function inspectGrantedFilePaths(pluginId: string, paths: string[]): Promise<ClipboardFileInspection[]> {
  if (!Array.isArray(paths) || paths.length > 10000 || paths.some(path => typeof path !== 'string' || path.length > 32768 || path.includes('\0'))) throw new Error('invalid file paths')
  const assertOwner = guardOwner(pluginId)
  const known = new Map([...grants.get(pluginId)?.entries() ?? []].map(([id, grant]) => [grant.path, id]))
  const results: ClipboardFileInspection[] = []
  for (const path of paths) {
    assertOwner()
    const id = known.get(path)
    if (!id) { results.push({ path, exists: null }); continue }
    try {
      const target = await resolveLocalFileHandle(pluginId, id)
      const info = await stat(target)
      assertOwner()
      results.push({ path, exists: true, directory: info.isDirectory() })
    } catch (error) {
      assertOwner()
      results.push({ path, exists: (error as NodeJS.ErrnoException).code === 'ENOENT' ? false : null })
    }
  }
  return results
}

// —— fs.rename / fs.renameBatch（fs.rename 权限；仅同目录改名，句柄白名单内）——

/** 合法新文件名：1–255 字符；禁路径分隔符 / 盘符冒号 / 控制字符 / 点开头与纯点 */
const INVALID_NEW_NAME = /[\\/:*?"<>|\u0000-\u001f]/

export function validateNewName(newName: string): string {
  const name = String(newName ?? '').trim()
  if (!name || name.length > 255) throw new Error('文件名需为 1–255 个字符')
  if (INVALID_NEW_NAME.test(name)) throw new Error('文件名不能包含 \\ / : * ? " < > | 或控制字符')
  if (name === '.' || name === '..' || name.startsWith('.')) throw new Error('文件名不能以点开头')
  if (/^[a-zA-Z]:/.test(name)) throw new Error('文件名不能包含盘符')
  if (name.toLowerCase() === 'con' || name.toLowerCase() === 'nul' || name.toLowerCase() === 'aux') {
    throw new Error('该名称由系统保留')
  }
  return name
}

export interface RenameResult {
  handleId: string
  oldName: string
  newName: string
}

export interface RenameBatchItemResult extends RenameResult {
  ok: boolean
  error?: string
}

/**
 * 同目录改名：newName 仅是文件名（不含路径），重命名结果仍落在句柄原目录内。
 * 目标已存在时拒绝（node rename 在 POSIX 会静默覆盖，必须先 existsSync 探测）。
 * 改名成功后句柄自身指向新路径，后续 reveal / 文件读取继续可用。
 */
export async function renameLocalFile(pluginId: string, handleId: string, newName: string): Promise<RenameResult> {
  const assertOwner = guardOwner(pluginId)
  const validName = validateNewName(newName)
  const grant = grants.get(pluginId)?.get(handleId)
  if (!grant) throw new Error('文件句柄已失效（文件可能已被移动或删除），请重新拖入')
  const oldPath = await resolveLocalFileHandle(pluginId, handleId)
  assertOwner()
  const oldName = basename(oldPath)
  if (oldName === validName) return { handleId, oldName, newName: validName }
  const target = resolve(oldPath, '..', validName)
  // 同目录校验：newName 已禁分隔符（validateNewName），dirname 相等即目标必在原目录；
  // grant.root 为文件本体（pick/drop 路径）或父目录（list 派生路径），两种形态都放行
  if (dirname(target) !== dirname(oldPath)) {
    throw new Error('仅支持同目录改名')
  }
  if (existsSync(target)) throw new Error(`目标名称已存在：${validName}`)
  try {
    await rename(oldPath, target)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') throw new Error('文件句柄已失效（文件可能已被移动或删除），请重新拖入')
    throw error
  }
  assertOwner()
  // 句柄跟随新路径（后续 reveal / 分享继续指向该文件）
  if (grants.get(pluginId)?.get(handleId) !== grant) throw new Error('文件句柄已失效，请重新选择')
  grant.path = target
  if (grant.root === oldPath) grant.root = target
  for (const active of watches.get(pluginId)?.values() ?? []) {
    if (active.handleId === handleId) stopLocalWatch(active, 'changed', true)
  }
  return { handleId, oldName, newName: validName }
}

/**
 * 批量改名：每项 { handleId, newName }，全部走同一白名单与防御校验；
 * confirmed !== true 时拒绝执行（危险操作二次确认）。单项失败不回滚其余，
 * 结果逐项返回 ok/error。
 */
export async function renameLocalFiles(
  pluginId: string,
  input: { items: Array<{ handleId: string; newName: string }>; confirmed?: boolean }
): Promise<{ results: RenameBatchItemResult[]; succeeded: number; failed: number }> {
  const items = Array.isArray(input?.items) ? input.items : []
  if (items.length < 1 || items.length > 1000) throw new Error('批量改名需 1–1000 项')
  if (input?.confirmed !== true) throw new Error('批量改名需要二次确认（confirmed: true）')
  const results: RenameBatchItemResult[] = []
  let succeeded = 0
  let failed = 0
  // 预检：批内目标名冲突（同一目录下两个句柄改成同名会互相覆盖）
  const targets = new Map<string, string>()
  for (const item of items) {
    const handleId = String(item?.handleId ?? '')
    const grant = grants.get(pluginId)?.get(handleId)
    const dir = grant ? dirnameOf(grant.path) : ''
    if (dir) {
      const key = `${dir}\u0000${String(item?.newName ?? '').trim().toLowerCase()}`
      if (targets.has(key) && targets.get(key) !== handleId) {
        throw new Error(`批量目标名冲突：${String(item?.newName ?? '')}`)
      }
      targets.set(key, handleId)
    }
  }
  for (const item of items) {
    const handleId = String(item?.handleId ?? '')
    try {
      const result = await renameLocalFile(pluginId, handleId, String(item?.newName ?? ''))
      results.push({ ...result, ok: true })
      succeeded++
    } catch (error) {
      results.push({ handleId, oldName: basename(grants.get(pluginId)?.get(handleId)?.path ?? '') || '', newName: String(item?.newName ?? ''), ok: false, error: (error as Error).message })
      failed++
    }
  }
  return { results, succeeded, failed }
}

export async function createLocalExport(pluginId: string, paths: string[], control: LocalFileOperationControl = {}): Promise<{ exportId: string }> {
  const assertOwner = guardOwner(pluginId)
  const assertCurrent = (): void => {
    assertOwner()
    if (control.signal?.aborted) throw new Error('file export cancelled')
    control.assertCurrent?.()
  }
  assertCurrent()
  if (!paths.length || paths.length > 1000) throw new Error('select between 1 and 1000 files to drag')
  const canonical = await Promise.all(paths.map(async (path) => {
    const value = await realpath(path)
    await stat(value)
    return value
  }))
  assertCurrent()
  let icon = await app.getFileIcon(canonical[0], { size: 'small' }).catch(() => nativeImage.createEmpty())
  assertCurrent()
  // Commit against the current bag only after all awaits, so parallel exports cannot replace it.
  const bag = exportsByPlugin.get(pluginId) ?? new Map()
  for (const [id, record] of bag) if (record.expiresAt < Date.now()) bag.delete(id)
  if (bag.size >= 128) throw new Error('local file export limit reached; reopen the plugin')
  const exportId = randomUUID()
  if (icon.isEmpty()) icon = nativeImage.createFromBuffer(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64'))
  bag.set(exportId, { paths: canonical, icon, expiresAt: Date.now() + 24 * 60 * 60 * 1000 })
  exportsByPlugin.set(pluginId, bag)
  return { exportId }
}

export async function prepareLocalDrag(pluginId: string, handleIds: string[]): Promise<{ exportId: string }> {
  return createLocalExport(pluginId, await Promise.all(handleIds.map((id) => resolveLocalFileHandle(pluginId, id))))
}

export function startLocalDrag(pluginId: string, exportId: string): boolean {
  assertInteractive(pluginId)
  const item = exportsByPlugin.get(pluginId)?.get(exportId)
  if (!item || item.expiresAt < Date.now()) throw new Error('drag files are not prepared; prepare them again')
  const wc = pluginHost.getWebContents(pluginId)
  if (!wc || wc.isDestroyed()) throw new Error('plugin is closed')
  for (const path of item.paths) {
    if (realpathSync(path) !== path) throw new Error('prepared drag file changed; prepare it again')
    const info = statSync(path)
    if (!info.isFile() && !info.isDirectory()) throw new Error('prepared drag file no longer exists')
  }
  endLocalDrag(pluginId)
  const releaseWindow = pluginHost.acquireWindowInteraction(pluginId)
  const releaseFocus = acquireQuickInteraction()
  const releaseActivity = acquirePluginActivity(pluginId, `drag:${exportId}`, '原生文件拖出')
  const timer = setTimeout(() => endLocalDrag(pluginId), 60_000)
  timer.unref()
  activeDrags.set(pluginId, () => { clearTimeout(timer); releaseWindow(); releaseFocus(); releaseActivity() })
  // All asynchronous preparation precedes the user's drag gesture.
  try { wc.startDrag({ file: item.paths[0], files: item.paths, icon: item.icon }); return true }
  catch (error) { endLocalDrag(pluginId); throw error }
}

export function endLocalDrag(pluginId: string): boolean {
  activeDrags.get(pluginId)?.()
  activeDrags.delete(pluginId)
  return true
}

// —— 系统默认应用打开 / 废纸篓 / 已授权文件和目录监听 ——

interface LocalWatch {
  id: string
  pluginId: string
  handleId: string
  scope: PluginRuntimeScope
  target: string
  watcher?: FSWatcher
  seen: Set<string>
  pending: Map<string, ReturnType<typeof setTimeout>>
  overflowed: boolean
  overflowTimer?: ReturnType<typeof setTimeout>
  active: boolean
  /** 递归监听时连同子目录一起盯，relativePath 是多段相对路径 */
  recursive?: boolean
}
const watches = new Map<string, Map<string, LocalWatch>>()
const OPEN_BLOCKED_EXTENSIONS = new Set([
  '.lnk', '.url', '.desktop', '.app', '.appimage', '.exe', '.bat', '.cmd', '.com', '.scr', '.msi', '.workflow',
  '.js', '.jse', '.vbs', '.vbe', '.wsf', '.wsh', '.hta', '.ps1', '.reg'
])
const WATCH_DEBOUNCE_MS = 300
const WATCH_MAX_EVENTS = 256
const WATCH_MAX_WATCHERS = 8
const WATCH_MAX_ENTRIES = 16384
/* 递归监听单独一套配额：一个目录树动辄上千个文件，沿用单层的上限立刻就满 */
const WATCH_RECURSIVE_DEBOUNCE_MS = 500
const WATCH_RECURSIVE_MAX_EVENTS = 1024
const WATCH_RECURSIVE_MAX_WATCHERS = 4
const WATCH_RECURSIVE_MAX_ENTRIES = 50000
const WATCH_RECURSIVE_MAX_DEPTH = 16

function watchBag(pluginId: string): Map<string, LocalWatch> {
  let bag = watches.get(pluginId)
  if (!bag) { bag = new Map(); watches.set(pluginId, bag) }
  return bag
}

function publishWatch(pluginId: string, event: LocalFileWatchEvent): void {
  const scope = getRuntimeScope(pluginId)
  if (!scope?.isCurrent() || scope.isClosing || scope.signal.aborted) return
  pluginHost.sendEvent(pluginId, { type: 'localFiles.watch', data: event })
}

function stopLocalWatch(watch: LocalWatch, reason: 'released' | 'changed' | 'closed', notify: boolean): void {
  if (!watch.active) return
  watch.active = false
  for (const timer of watch.pending.values()) clearTimeout(timer)
  watch.pending.clear()
  if (watch.overflowTimer) clearTimeout(watch.overflowTimer)
  watch.seen.clear()
  try { watch.watcher?.close() } catch { /* already closed */ }
  const bag = watches.get(watch.pluginId)
  if (bag?.get(watch.id) === watch) bag.delete(watch.id)
  if (bag && !bag.size) watches.delete(watch.pluginId)
  if (notify && watch.scope.isCurrent()) publishWatch(watch.pluginId, { watchId: watch.id, kind: 'closed', reason })
}

async function directoryIdentity(path: string): Promise<{ dev: string; ino: string; birth: string }> {
  const info = await lstat(path, { bigint: true })
  if (!info.isDirectory() || await realpath(path) !== path) throw new Error('watched directory changed')
  return { dev: String(info.dev), ino: String(info.ino), birth: String(info.birthtimeNs) }
}

/** 递归列出一棵目录树里的所有条目，返回以 / 分隔的相对路径。跳过符号链接，深度和数量有上限。 */
async function scanTree(root: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    if (depth > WATCH_RECURSIVE_MAX_DEPTH || out.length >= WATCH_RECURSIVE_MAX_ENTRIES) return
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (out.length >= WATCH_RECURSIVE_MAX_ENTRIES) return
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) continue
      out.push(childRel)
      if (entry.isDirectory()) await walk(join(dir, entry.name), childRel, depth + 1)
    }
  }
  await walk(root, '', 0)
  return out
}

function looksExecutable(head: Buffer): boolean {
  if (head.length >= 2 && head[0] === 0x4d && head[1] === 0x5a) return true
  if (head.length >= 4 && head.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) return true
  if (head.length >= 4) {
    const magic = head.readUInt32BE(0)
    if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(magic)) return true
  }
  return false
}

/** 仅以当前实例句柄打开用户已授权的普通文件或目录。 */
export async function openLocalFile(pluginId: string, handleId: string): Promise<boolean> {
  assertInteractive(pluginId)
  if (typeof handleId !== 'string' || !handleId || handleId.length > 512) throw new Error('invalid or expired local file handle')
  const assertOwner = guardOwner(pluginId)
  const path = await resolveLocalFileHandle(pluginId, handleId)
  assertOwner()
  const info = await lstat(path).catch(() => null)
  if (!info || info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) throw new Error('target type cannot be opened')
  if (OPEN_BLOCKED_EXTENSIONS.has(extname(path).toLowerCase())) throw new Error('target type cannot be opened')
  if (info.isFile()) {
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null)
    if (!file) throw new Error('target type cannot be opened')
    try {
      const head = Buffer.alloc(1024)
      const { bytesRead } = await file.read(head, 0, head.length, 0)
      assertOwner()
      if (looksExecutable(head.subarray(0, bytesRead))) throw new Error('target type cannot be opened')
    } finally { await file.close() }
  }
  assertOwner()
  const error = await shell.openPath(path)
  assertOwner()
  if (error) throw new Error(error)
  return true
}

/** 移入系统废纸篓并吊销目标及子树上的本插件句柄；需亲自点击，不再追加确认框。 */
export async function trashLocalFile(pluginId: string, handleId: string): Promise<boolean> {
  assertInteractive(pluginId)
  if (typeof handleId !== 'string' || !handleId || handleId.length > 512) throw new Error('invalid or expired local file handle')
  const assertOwner = guardOwner(pluginId)
  const path = await resolveLocalFileHandle(pluginId, handleId, 'write')
  assertOwner()
  return moveToTrash(pluginId, path)
}

/** 每次移入废纸篓前复核目录边界和文件身份，外部替换或已移动的项目单独跳过。 */
export async function trashLocalChildren(pluginId: string, entries: unknown): Promise<number[]> {
  assertInteractive(pluginId)
  const scope = getRuntimeScope(pluginId)
  if (!scope || !Array.isArray(entries) || !entries.length || entries.length > 500) throw new Error('每次可移入 1 至 500 项')
  const epoch = getInteractionEpoch(scope)
  const completed: number[] = []
  for (const [index, entry] of entries.entries()) {
    const { handleId, relativePath, identity } = entry ?? {}
    if (typeof handleId !== 'string' || typeof relativePath !== 'string' || typeof identity !== 'string'
      || !relativePath || relativePath.length > 32768 || isAbsolute(relativePath) || relativePath.includes('\0')
      || relativePath.split(/[\\/]/).some(segment => !segment || segment === '.' || segment === '..')) continue
    if (!scope.isCurrent() || scope.isClosing) break
    try {
      const root = await resolveLocalFileHandle(pluginId, handleId, 'write')
      const path = resolve(root, relativePath)
      if (path === root || !inside(root, path) || await realpath(path) !== path) continue
      assertInteractionEpoch(scope, epoch)
      if (await moveToTrash(pluginId, path, identity)) completed.push(index)
    } catch { /* 保留失败项，调用方按返回的下标刷新，禁止转永久删除。 */ }
  }
  return completed
}

async function moveToTrash(pluginId: string, path: string, identity?: string): Promise<boolean> {
  const scope = getRuntimeScope(pluginId)
  const assertOwner = guardOwner(pluginId)
  const info = await lstat(path, { bigint: true }).catch(() => null)
  assertOwner()
  assertInteractive(pluginId)
  if (info && identity !== undefined && [info.dev, info.ino, info.birthtimeNs, info.size, info.mtimeNs].join(':') !== identity) return false
  if (!info || info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) throw new Error('invalid or expired local file handle')
  const home = resolve(homedir())
  if (dirname(path) === path || inside(path, home)) throw new Error('refusing to move a protected directory to trash')
  const bag = grants.get(pluginId)
  await shell.trashItem(path)
  for (const [id, grant] of [...(bag ?? new Map())]) {
    if (grant.path === path || inside(path, grant.path)) bag?.delete(id)
  }
  for (const watch of [...(watches.get(pluginId)?.values() ?? [])]) {
    if (watch.scope === scope && inside(path, watch.target)) stopLocalWatch(watch, 'changed', true)
  }
  return true
}

/** 系统可能合并事件或省略文件名，只有选中文件的身份或元数据改变才通知插件。 */
function watchedFileVersion(info: BigIntStats | null): string | null {
  return info && [info.dev, info.ino, info.birthtimeNs, info.size, info.mtimeNs, info.ctimeNs].join(':')
}

/** 单文件只比较授权目标，监听它的父目录以支持原子替换。目录可选递归监听。 */
export async function startLocalWatch(pluginId: string, input: { handleId?: unknown; relativePath?: unknown; recursive?: unknown }): Promise<{ watchId: string }> {
  const scope = getRuntimeScope(pluginId)
  if (!scope?.isCurrent() || scope.isClosing || scope.signal.aborted) throw new Error('plugin runtime unavailable')
  const handleId = input?.handleId
  if (typeof handleId !== 'string' || !handleId || handleId.length > 512) throw new Error('Invalid file handle')
  if (input.relativePath !== undefined && (typeof input.relativePath !== 'string' || input.relativePath.length > 4096 || input.relativePath.includes('\0'))) {
    throw new Error('Invalid directory path')
  }
  const recursive = input.recursive === true
  const assertOwner = guardOwner(pluginId)
  const grantId = expandGrantHandle(pluginId, handleId)
  const grant = grants.get(pluginId)?.get(grantId)
  if (!grant) throw new Error('invalid or expired local file handle')
  const singleFile = grant.kind === 'file'
  if (singleFile && (recursive || input.relativePath !== undefined)) throw new Error('file watch only accepts a file handle')
  const base = await resolveLocalFileHandle(pluginId, grantId)
  assertOwner()
  if (base !== grant.path) throw new Error('selected target changed')
  const raw = resolve(base, typeof input.relativePath === 'string' ? input.relativePath : '.')
  if (!inside(grant.root, raw)) throw new Error('directory is outside selected scope')
  const rawInfo = await lstat(raw, { bigint: true }).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (singleFile) {
    if (rawInfo ? !rawInfo.isFile() : !grant.pendingCreate) throw new Error('not a regular file')
  } else if (!rawInfo?.isDirectory()) throw new Error('not a directory')
  const dir = singleFile ? dirname(base) : await realpath(raw)
  if (!singleFile && !inside(grant.root, dir)) throw new Error('directory is outside selected scope')
  const identity = await directoryIdentity(dir)
  const fileName = singleFile ? basename(base) : undefined
  let fileVersion = singleFile ? watchedFileVersion(rawInfo) : null
  // 单文件句柄不能列举父目录，初始状态也只记录已选择的文件。
  const names = singleFile ? [] : recursive ? await scanTree(dir) : await readdir(dir)
  if (fileName && rawInfo) names.push(fileName)
  const maxEntries = recursive ? WATCH_RECURSIVE_MAX_ENTRIES : WATCH_MAX_ENTRIES
  if (names.length > maxEntries) throw new Error(recursive ? 'directory tree too large to watch (50000 entries)' : 'directory too large to watch')
  // 目录扫描期间可能关闭了插件、改了文件名，或撤销后重新授予同名目录。
  assertOwner()
  const current = (): boolean => scope.isCurrent() && !scope.isClosing && !scope.signal.aborted
    && grants.get(pluginId)?.get(grantId) === grant && grant.path === base
  if (!current()) throw new Error('invalid or expired local file handle')
  const bag = watchBag(pluginId)
  const maxWatchers = recursive ? WATCH_RECURSIVE_MAX_WATCHERS : WATCH_MAX_WATCHERS
  const recursiveCount = [...bag.values()].filter(w => w.recursive).length
  if (bag.size >= WATCH_MAX_WATCHERS || (recursive && recursiveCount >= maxWatchers)) throw new Error(recursive ? 'recursive file watch limit (4) reached' : 'local file watch limit (8) reached')
  const watchId = randomUUID()
  const entry: LocalWatch = {
    id: watchId, pluginId, handleId: grantId, scope, target: singleFile ? base : dir,
    seen: new Set(names), pending: new Map(),
    overflowed: false, active: true, recursive
  }
  const valid = (): boolean => entry.active && current()
  const stillSame = async (): Promise<boolean> => {
    try {
      const current = await directoryIdentity(dir)
      return current.dev === identity.dev && current.ino === identity.ino && current.birth === identity.birth
    } catch { return false }
  }
  const failChanged = (): void => stopLocalWatch(entry, 'changed', true)
  const emitOverflow = (): void => {
    if (!valid() || entry.overflowed) return
    entry.overflowed = true
    for (const timer of entry.pending.values()) clearTimeout(timer)
    entry.pending.clear()
    publishWatch(pluginId, { watchId, kind: 'overflow' })
    entry.overflowTimer = setTimeout(() => { entry.overflowed = false }, 1000)
    entry.overflowTimer.unref?.()
  }
  const inspect = async (name: string): Promise<void> => {
    entry.pending.delete(name)
    if (!valid()) return
    if (!(await stillSame())) { if (valid()) failChanged(); return }
    const target = singleFile ? base : resolve(dir, name)
    if (!inside(dir, target)) return
    const info = await lstat(target, { bigint: true }).catch(error => { if (error.code === 'ENOENT') return null; throw error })
    if (!valid()) return
    if (singleFile) {
      if (info && !info.isFile()) { failChanged(); return }
      const version = watchedFileVersion(info)
      if (version === fileVersion) return
      fileVersion = version
    } else if (info && !info.isFile() && !info.isDirectory()) return
    let kind: 'changed' | 'created' | 'removed'
    if (info && entry.seen.has(name)) kind = 'changed'
    else if (info) {
      entry.seen.add(name); kind = 'created'
      // 递归模式下新建的可能是个目录，把它里面已有的文件也记进来，否则之后会被误报成新建
      if (recursive && info.isDirectory()) for (const child of await scanTree(target)) entry.seen.add(`${name}/${child}`)
    }
    else if (entry.seen.has(name)) { entry.seen.delete(name); kind = 'removed' }
    else return
    if (valid()) publishWatch(pluginId, { watchId, kind, relativePath: name })
  }
  const schedule = (name: string): void => {
    if (!valid() || entry.overflowed) return
    // 递归模式下 name 是多段相对路径（macOS 用 /，Windows 用 \），统一成 / 再校验不跳出目录
    const normalized = recursive ? name.split(sep === '\\' ? /[\\/]/ : /\//).filter(Boolean).join('/') : name
    const bad = !name || name.length > 4096 || name === '.' || name === '..' || name.includes('\0')
      || (!recursive && (name.includes('/') || name.includes('\\')))
      || (recursive && (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../') || !inside(dir, resolve(dir, normalized))))
    if (bad) {
      void stillSame().then(ok => { if (!ok && valid()) failChanged() })
      return
    }
    const key = recursive ? normalized : name
    const previous = entry.pending.get(key)
    if (previous) clearTimeout(previous)
    if (!previous && entry.pending.size >= (recursive ? WATCH_RECURSIVE_MAX_EVENTS : WATCH_MAX_EVENTS)) { emitOverflow(); return }
    entry.pending.set(key, setTimeout(() => { void inspect(key).catch(() => { if (valid()) failChanged() }) }, recursive ? WATCH_RECURSIVE_DEBOUNCE_MS : WATCH_DEBOUNCE_MS))
  }
  entry.watcher = watch(dir, { persistent: false, recursive }, (_event, name) => {
    if (!valid()) return
    if (fileName) {
      // Windows 可能改变大小写，macOS 可能改变组合字符。插件只会收到授权时的名称。
      if (!name || name === fileName || name === basename(dir)
        || (process.platform === 'win32' && name.toLowerCase() === fileName.toLowerCase())
        || (process.platform === 'darwin' && name.normalize() === fileName.normalize())) schedule(fileName)
      return
    }
    if (name === null || name === undefined) { void stillSame().then(ok => { if (!ok && valid()) failChanged() }); return }
    schedule(String(name))
  })
  entry.watcher.on('error', () => { if (valid()) failChanged() })
  entry.watcher.on('close', () => { if (valid()) failChanged() })
  entry.watcher.unref?.()
  bag.set(watchId, entry)
  if (fileName) schedule(fileName)
  return { watchId }
}

export function stopLocalWatchById(pluginId: string, watchId: string): boolean {
  if (typeof watchId !== 'string' || !watchId || watchId.length > 128) throw new Error('Invalid watch id')
  const entry = watches.get(pluginId)?.get(watchId)
  if (!entry) return false
  stopLocalWatch(entry, 'released', false)
  return true
}

export function releaseLocalFiles(pluginId: string): void {
  owners.delete(pluginId)
  for (const release of activePickers.get(pluginId) ?? []) release()
  activePickers.delete(pluginId)
  endLocalDrag(pluginId)
  for (const watch of [...(watches.get(pluginId)?.values() ?? [])]) stopLocalWatch(watch, 'closed', false)
  watches.delete(pluginId)
  grants.delete(pluginId)
  directoryGrantHandles.delete(pluginId)
  exportsByPlugin.delete(pluginId)
}
