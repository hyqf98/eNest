/**
 * 持续目录授权：用户在原生目录选择框里亲手确认一个目录，授权记录落盘，跨实例、跨重启长期有效。
 * 与 localImageInbox 同一套落盘方式（插件私有目录 + 目录身份校验 + 原子写入），区别是这里会把
 * 授权重新签发成当前实例可用的句柄，插件用 list / read / watch 访问。
 * 信任边界：插件传来的 path 只是给选择框预定位的建议，不构成授权；最终以用户选中的为准。
 */
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, parse } from 'node:path'
import { dialog } from 'electron'
import type { LocalDirectoryGrantOptions, LocalDirectoryGrantState } from '@shared/types/local-files'
import { getAppPaths } from '@main/paths/pathsService'
import { existingOwnedDirectory } from '@main/paths/ownedDirectory'
import { acquireQuickInteraction } from '@main/window/createQuickWindow'
import { getRuntimeScope, type PluginRuntimeScope } from './PluginRuntimeScope'
import { pluginHost } from './PluginHost'
import { assertInteractionEpoch, assertInteractive, getInteractionEpoch, trackNativeInteraction } from './pluginInteractionPolicy'
import { DIRECTORY_GRANTS_DIR, pluginPrivateNamespace } from './pluginPrivatePaths'
import { grantLocalFile, hasDirectoryGrantHandle, releaseLocalFileHandles, setDirectoryGrantHandle, takeDirectoryGrantHandle } from './localFiles'
import { syncDirectory } from './pluginStorageIO'

interface PersistentGrant { path: string; writable: boolean; dev: string; ino: string; birth: string }

const MAX_RECORD_BYTES = 32768
const PURPOSE_MAX = 200
const changing = new Set<string>()

function recordFile(pluginId: string, create = false): Promise<string | null> {
  const root = getAppPaths().data
  return (async () => {
    if (create) await mkdir(join(root, DIRECTORY_GRANTS_DIR), { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error })
    const dir = await existingOwnedDirectory(root, DIRECTORY_GRANTS_DIR)
    return dir ? join(dir, pluginPrivateNamespace(pluginId)) : null
  })()
}

async function identity(path: string): Promise<PersistentGrant> {
  const info = await lstat(path, { bigint: true })
  if (!info.isDirectory() || await realpath(path) !== path) throw new Error('授权的目录已更换，请重新授权')
  return { path, writable: false, dev: String(info.dev), ino: String(info.ino), birth: String(info.birthtimeNs) }
}

async function readRecord(pluginId: string): Promise<PersistentGrant | null> {
  const file = await recordFile(pluginId)
  if (!file) return null
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (!handle) return null
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > MAX_RECORD_BYTES) throw new Error('目录授权记录损坏，请重新授权')
    const record = JSON.parse(await handle.readFile('utf8')) as Partial<PersistentGrant>
    if (!record || !isAbsolute(record.path ?? '') || typeof record.writable !== 'boolean' || !record.dev || !record.ino || !record.birth) throw new Error('目录授权记录损坏，请重新授权')
    return record as PersistentGrant
  } finally { await handle.close() }
}

async function writeRecord(pluginId: string, grant: PersistentGrant): Promise<void> {
  const path = (await recordFile(pluginId, true))!
  const temp = `${path}.${randomUUID()}.tmp`
  const file = await open(temp, 'wx', 0o600)
  try {
    try { await file.writeFile(JSON.stringify(grant)); await file.sync() } finally { await file.close() }
    await rename(temp, path)
    await syncDirectory(join(path, '..'))
  } finally { await rm(temp, { force: true }) }
}

/** 目录身份变了（被删除重建、被换成别的目录）就不再认这份授权。 */
async function requireIntact(grant: PersistentGrant): Promise<void> {
  const actual = await identity(grant.path)
  if (actual.dev !== grant.dev || actual.ino !== grant.ino || actual.birth !== grant.birth) throw new Error('授权的目录已更换，请重新授权')
}

/**
 * 判断授权范围是否大到需要警告。
 * 文件系统根目录（POSIX 的 /、Windows 各盘的 X:\、UNC 共享根）和 Windows 系统盘都算：
 * 用 path.parse().root 比较，不写死盘符，D:、E: 这些盘的根目录同样会警告。
 */
export function directoryRisk(path: string): { level: 'normal' | 'broad'; reason?: string } {
  const root = parse(path).root
  if (!root) return { level: 'normal' }
  const normalized = path.replace(/[\\/]+$/, '') || path
  if (process.platform === 'win32') {
    const systemDrive = (process.env.SystemDrive || 'C:').toUpperCase()
    const driveRoot = parse(normalized).root.toUpperCase()
    if (driveRoot === `${systemDrive}\\`) {
      return { level: 'broad', reason: normalized === root ? '这是 Windows 系统盘的根目录' : '这是 Windows 系统盘' }
    }
    if (normalized === root) return { level: 'broad', reason: '这是整个磁盘的根目录' }
    if (driveRoot.startsWith('\\\\')) return { level: 'broad', reason: '这是网络共享的根目录' }
    return { level: 'normal' }
  }
  if (normalized === root) return { level: 'broad', reason: '这是文件系统的根目录' }
  const home = homedir().replace(/[\\/]+$/, '')
  if (normalized === home) return { level: 'broad', reason: '这是你的整个用户主目录' }
  return { level: 'normal' }
}

/** 实例启动时调用：读持久授权，目录还在且身份没变，就签发一个当前代次的句柄交给 localFiles 保管。 */
export async function restoreDirectoryGrant(pluginId: string, scope: PluginRuntimeScope): Promise<void> {
  const grant = await readRecord(pluginId).catch(() => null)
  if (!grant) { readCache.delete(pluginId); return }
  readCache.set(pluginId, { path: grant.path, writable: grant.writable })
  try {
    await requireIntact(grant)
    if (!scope.isCurrent() || scope.isClosing) return
    const handle = await grantLocalFile(pluginId, grant.path, { writable: grant.writable })
    if (!scope.isCurrent() || scope.isClosing) return
    setDirectoryGrantHandle(pluginId, handle.id)
  } catch {
    // 目录被删或被替换：不签发，插件调 directoryGrant() 会看到 active=false
    setDirectoryGrantHandle(pluginId, null)
  }
}

/** 读一次记录并缓存路径和可写性，供 directoryGrant() 同步返回。 */
const readCache = new Map<string, Pick<PersistentGrant, 'path' | 'writable'>>()

export function directoryGrantState(pluginId: string): LocalDirectoryGrantState {
  const grant = readCache.get(pluginId)
  return { path: grant?.path ?? null, writable: grant?.writable ?? false, active: hasDirectoryGrantHandle(pluginId) }
}

export async function refreshDirectoryGrantState(pluginId: string): Promise<LocalDirectoryGrantState> {
  const grant = await readRecord(pluginId).catch(() => null)
  if (grant) readCache.set(pluginId, { path: grant.path, writable: grant.writable })
  else { readCache.delete(pluginId); setDirectoryGrantHandle(pluginId, null) }
  let active = hasDirectoryGrantHandle(pluginId)
  if (active && grant) {
    try { await requireIntact(grant) } catch { active = false; setDirectoryGrantHandle(pluginId, null) }
  }
  return { path: grant?.path ?? null, writable: grant?.writable ?? false, active }
}

/** 实例退役时调用：只清本代次的句柄记录，持久授权记录留着。 */
export function forgetDirectoryGrant(pluginId: string): void {
  setDirectoryGrantHandle(pluginId, null)
}

export async function clearDirectoryGrant(pluginId: string): Promise<void> {
  setDirectoryGrantHandle(pluginId, null)
  readCache.delete(pluginId)
  const path = await recordFile(pluginId).catch(() => null)
  if (path) await rm(path, { force: true })
}

async function showOpenDialog(scope: PluginRuntimeScope, pluginId: string, options: LocalDirectoryGrantOptions, suggested: string | null): Promise<string | null> {
  const win = pluginHost.getContainerWindow(pluginId)
  if (!win?.isVisible() || !pluginHost.isPluginVisible(pluginId)) throw new Error('请在可见的插件界面里授权目录')
  const releaseWindow = pluginHost.acquireWindowInteraction(pluginId), releaseQuick = acquireQuickInteraction()
  try {
    const dialogOptions: Electron.OpenDialogOptions = {
      title: options.access === 'write' ? '允许此插件持续读写该目录（重启后仍有效）' : '允许此插件持续读取该目录（重启后仍有效）',
      buttonLabel: '授权此目录',
      properties: ['openDirectory', 'createDirectory'],
    }
    if (suggested) dialogOptions.defaultPath = suggested
    const answer = await trackNativeInteraction(dialog.showOpenDialog(win, dialogOptions))
    return answer.canceled ? null : answer.filePaths[0] ?? null
  } finally { releaseQuick(); releaseWindow() }
}

export async function grantDirectory(pluginId: string, rawOptions: unknown): Promise<LocalDirectoryGrantState> {
  const scope = getRuntimeScope(pluginId)
  if (!scope?.isCurrent() || scope.isClosing) throw new Error('plugin runtime unavailable')
  assertInteractive(scope)
  if (changing.has(pluginId)) throw new Error('目录授权正在变更')
  if (rawOptions !== undefined && (rawOptions === null || typeof rawOptions !== 'object' || Array.isArray(rawOptions))) throw new Error('invalid directory grant options')
  const raw = (rawOptions ?? {}) as Record<string, unknown>
  const options: LocalDirectoryGrantOptions = {}
  if (raw.access !== undefined) { if (raw.access !== 'read' && raw.access !== 'write') throw new Error('invalid directory grant access'); options.access = raw.access }
  if (raw.path !== undefined) {
    if (typeof raw.path !== 'string' || !isAbsolute(raw.path) || raw.path.length > 32768 || /[\x00-\x1f]/.test(raw.path)) throw new Error('invalid directory grant path')
    options.path = raw.path
  }
  if (raw.purpose !== undefined) { if (typeof raw.purpose !== 'string' || raw.purpose.length > PURPOSE_MAX) throw new Error('invalid directory grant purpose'); options.purpose = raw.purpose }
  changing.add(pluginId)
  try {
    const epoch = getInteractionEpoch(scope)
    const chosen = await showOpenDialog(scope, pluginId, options, options.path ?? readCache.get(pluginId)?.path ?? null)
    assertInteractionEpoch(scope, epoch)
    if (!chosen) throw new Error('operation cancelled')
    const canonical = await realpath(chosen)
    const risk = directoryRisk(canonical)
    if (risk.level === 'broad') {
      // 范围太大的目录先单独警告，用户再确认一次才落盘
      const message = `授权范围过大：${risk.reason}。`
      const detail = `${canonical}\n\n插件将能持续${options.access === 'write' ? '读写' : '读取'}这下面的所有文件，建议改为授权一个更小的目录。${options.purpose ? `\n插件说明：${options.purpose}` : ''}`
      const win = pluginHost.getContainerWindow(pluginId)
      if (!win) throw new Error('plugin runtime unavailable')
      const releaseWindow = pluginHost.acquireWindowInteraction(pluginId), releaseQuick = acquireQuickInteraction()
      let answer: Electron.MessageBoxReturnValue
      try {
        answer = await trackNativeInteraction(dialog.showMessageBox(win, { type: 'warning', message, detail: `插件：${pluginId}\n${detail.slice(0, 1000)}`, buttons: ['取消', '仍然授权'], defaultId: 0, cancelId: 0 }))
      } finally { releaseQuick(); releaseWindow() }
      assertInteractionEpoch(scope, epoch)
      if (answer.response !== 1) throw new Error('operation cancelled')
    }
    const grant: PersistentGrant = { ...await identity(canonical), writable: options.access === 'write' }
    if (!scope.isCurrent() || scope.isClosing) throw new Error('plugin runtime unavailable')
    await writeRecord(pluginId, grant)
    readCache.set(pluginId, { path: grant.path, writable: grant.writable })
    // 换了目录：先吊销旧句柄（连带它上面的监听一起停），再按新记录重新签发
    const previous = takeDirectoryGrantHandle(pluginId)
    if (previous) releaseLocalFileHandles(pluginId, [{ id: previous }])
    setDirectoryGrantHandle(pluginId, null)
    await restoreDirectoryGrant(pluginId, scope)
    return directoryGrantState(pluginId)
  } finally { changing.delete(pluginId) }
}

export async function revokeDirectory(pluginId: string): Promise<void> {
  const scope = getRuntimeScope(pluginId)
  if (!scope?.isCurrent() || scope.isClosing) throw new Error('plugin runtime unavailable')
  assertInteractive(scope)
  const previous = takeDirectoryGrantHandle(pluginId)
  if (previous) releaseLocalFileHandles(pluginId, [{ id: previous }])
  await clearDirectoryGrant(pluginId)
}
