/** 宿主保管单目录的持续同意。只通知启动之后新出现的直接子图片，插件不获得目录句柄。 */
import { randomUUID } from 'node:crypto'
import { constants, watch, type FSWatcher, type Stats } from 'node:fs'
import { lstat, mkdir, open, opendir, realpath, rename, rm } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { dialog } from 'electron'
import type { ImportedPrivateFile } from '@shared/types/file-stream'
import type { LocalImageInboxState } from '@shared/types/local-files'
import { getAppPaths } from '@main/paths/pathsService'
import { existingOwnedDirectory } from '@main/paths/ownedDirectory'
import { acquireQuickInteraction } from '@main/window/createQuickWindow'
import { getRuntimeScope, type PluginRuntimeScope } from './PluginRuntimeScope'
import { pluginHost } from './PluginHost'
import { assertInteractionEpoch, assertInteractive, getInteractionEpoch, trackNativeInteraction } from './pluginInteractionPolicy'
import { importPrivateSnapshot } from './importPrivateFile'
import { LOCAL_INBOX_GRANTS_DIR, pluginPrivateNamespace } from './pluginPrivatePaths'
import { syncDirectory } from './pluginStorageIO'

interface Grant { path: string; dev: string; ino: string; birth: string }
interface Inbox {
  scope: PluginRuntimeScope; grant: Grant; watcher?: FSWatcher; stop: () => void
  pending: Map<string, ReturnType<typeof setTimeout>>; seen: Set<string>; ready: boolean
  tokens: Map<string, { path: string; info: Stats; until: number }>
}
const active = new Map<string, Inbox>(), changes = new Set<string>()
const images = /\.(?:jpe?g|jfif|png|webp|gif|avif|bmp|ico|hei[cf]|tiff?)$/i
function imageHeader(bytes: Buffer): boolean {
  const ascii = (start: number, end: number): string => bytes.toString('latin1', start, end)
  if (bytes.length < 8) return false
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n' || bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff || /^GIF8[79]a$/.test(ascii(0, 6)) || ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return true
  if (ascii(0, 2) === 'BM' && bytes.length >= 26 || bytes.readUInt32LE(0) === 0x10000 && bytes.readUInt16LE(4) > 0 || ['II*\0', 'MM\0*', 'II+\0', 'MM\0+'].includes(ascii(0, 4))) return true
  if (ascii(4, 8) !== 'ftyp') return false
  for (let offset = 8; offset + 4 <= Math.min(bytes.length, bytes.readUInt32BE(0)); offset += 4) if (/^(avif|avis|mif1|msf1|hei[cfsx]|hev[cxs1])$/.test(ascii(offset, offset + 4))) return true
  return false
}
async function grantFile(pluginId: string, create = false): Promise<string | null> {
  const root = getAppPaths().data
  if (create) await mkdir(join(root, LOCAL_INBOX_GRANTS_DIR), { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error })
  const dir = await existingOwnedDirectory(root, LOCAL_INBOX_GRANTS_DIR)
  return dir ? join(dir, pluginPrivateNamespace(pluginId)) : null
}
async function readGrant(pluginId: string): Promise<Grant | null> {
  const path = await grantFile(pluginId)
  if (!path) return null
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (!file) return null
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > 32768) throw new Error('目录授权记录损坏，请重新选择')
    const grant: Grant = JSON.parse(await file.readFile('utf8'))
    if (!grant || !isAbsolute(grant.path) || !grant.ino || !grant.dev || !grant.birth) throw new Error('目录授权记录损坏，请重新选择')
    return grant
  } finally { await file.close() }
}
export async function clearImageInboxGrant(pluginId: string): Promise<void> {
  active.get(pluginId)?.stop()
  const path = await grantFile(pluginId)
  if (path) await rm(path, { force: true })
}
async function identity(path: string): Promise<Grant> {
  const info = await lstat(path, { bigint: true })
  if (!info.isDirectory() || await realpath(path) !== path) throw new Error('授权的目录已更换，请重新选择')
  return { path, dev: String(info.dev), ino: String(info.ino), birth: String(info.birthtimeNs) }
}
async function requireDirectory(grant: Grant): Promise<void> {
  const actual = await identity(grant.path)
  if (actual.dev !== grant.dev || actual.ino !== grant.ino || actual.birth !== grant.birth) throw new Error('授权的目录已更换，请重新选择')
}
function publish(inbox: Inbox, data: { error: string } | { token: string; name: string }): void {
  if (inbox.scope.isCurrent() && !inbox.scope.signal.aborted) pluginHost.sendEvent(inbox.scope.owner.pluginId, { type: 'localFiles.inbox', data })
}
async function start(scope: PluginRuntimeScope, grant: Grant): Promise<void> {
  const id = scope.owner.pluginId
  await requireDirectory(grant)
  if (scope.signal.aborted || !scope.isCurrent()) throw new Error('目录监听已取消')
  const inbox: Inbox = { scope, grant, ready: false, pending: new Map(), seen: new Set(), tokens: new Map(), stop }
  let detach = (): void => {}
  function stop(): void {
    if (active.get(id) === inbox) active.delete(id)
    inbox.watcher?.close(); detach()
    for (const timer of inbox.pending.values()) clearTimeout(timer)
    inbox.pending.clear(); inbox.tokens.clear()
  }
  active.get(id)?.stop(); active.set(id, inbox); detach = scope.addDisposer(stop)
  const valid = (): boolean => active.get(id) === inbox && scope.isCurrent() && !scope.signal.aborted && !scope.isClosing
  const fail = (error: unknown): void => { if (valid()) { publish(inbox, { error: `图片收集已停止：${(error as Error).message}` }); stop() } }
  const inspect = async (name: string): Promise<void> => {
    if (!valid()) return
    await requireDirectory(grant)
    const path = join(grant.path, name), info = await lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error })
    if (!valid()) return
    if (!info) { inbox.seen.delete(name); return }
    if (inbox.seen.has(name) || !info.isFile() || info.nlink !== 1 || await realpath(path) !== path || !valid()) return
    if (inbox.seen.size >= 16384) throw new Error('目录图片过多，请选择较小的目录')
    inbox.seen.add(name)
    for (const [key, value] of inbox.tokens) if (value.until <= Date.now()) inbox.tokens.delete(key)
    if (inbox.tokens.size >= 64) throw new Error('新增图片积压，请稍后重新开启')
    const token = randomUUID(); inbox.tokens.set(token, { path, info, until: Date.now() + 120000 }); publish(inbox, { token, name })
  }
  try {
    inbox.watcher = watch(grant.path, { persistent: false }, (_event, name) => {
      if (!valid() || !inbox.ready) return
      if (!name || basename(name) !== name || !images.test(name)) { if (!name || name === basename(grant.path)) void requireDirectory(grant).catch(fail); return }
      const previous = inbox.pending.get(name)
      if (!previous && inbox.pending.size >= 128) { fail(new Error('目录变化过快')); return }
      clearTimeout(previous)
      inbox.pending.set(name, setTimeout(() => { inbox.pending.delete(name); void inspect(name).catch(fail) }, 550))
    })
    inbox.watcher.on('error', fail)
    const directory = await opendir(grant.path)
    let scanned = 0
    for await (const entry of directory) {
      if (!valid() || ++scanned > 16384) throw new Error('目录过大或监听已取消')
      if (images.test(entry.name)) inbox.seen.add(entry.name)
    }
    await requireDirectory(grant)
    if (!valid()) throw new Error('目录监听已取消')
    inbox.ready = true
  } catch (error) { stop(); throw error }
}
export async function manageImageInbox(pluginId: string, action: string): Promise<LocalImageInboxState> {
  const scope = getRuntimeScope(pluginId)
  if (!scope?.isCurrent() || scope.isClosing) throw new Error('目录监听所属实例已关闭')
  if (changes.has(pluginId)) throw new Error('目录设置正在变更')
  changes.add(pluginId)
  try {
    if (action === 'revoke') { assertInteractive(scope); await clearImageInboxGrant(pluginId); return { name: null, active: false } }
    if (action === 'stop') active.get(pluginId)?.stop()
    let grant = await readGrant(pluginId)
    if (action === 'choose') {
      assertInteractive(scope)
      const epoch = getInteractionEpoch(scope), win = pluginHost.getContainerWindow(pluginId)
      if (!win?.isVisible() || !pluginHost.isPluginVisible(pluginId)) throw new Error('请在可见的插件设置中授权目录')
      const releaseWindow = pluginHost.acquireWindowInteraction(pluginId), releaseQuick = acquireQuickInteraction()
      let answer: Electron.OpenDialogReturnValue
      try { answer = await trackNativeInteraction(dialog.showOpenDialog(win, { title: '允许此插件持续读取该目录内新增的图片（重启后仍有效）', buttonLabel: '授权新增图片', properties: ['openDirectory'] })) }
      finally { releaseQuick(); releaseWindow() }
      assertInteractionEpoch(scope, epoch)
      if (!answer.canceled && answer.filePaths[0]) {
        grant = await identity(await realpath(answer.filePaths[0]))
        const path = (await grantFile(pluginId, true))!, temp = `${path}.${randomUUID()}.tmp`
        const file = await open(temp, 'wx', 0o600)
        try {
          try { await file.writeFile(JSON.stringify(grant)); await file.sync() } finally { await file.close() }
          assertInteractionEpoch(scope, epoch)
          await rename(temp, path); await syncDirectory(join(path, '..')); active.get(pluginId)?.stop()
        } finally { await rm(temp, { force: true }) }
      }
    } else if (action === 'start') {
      if (!grant) throw new Error('请先选择并授权一个图片目录')
      if (!active.has(pluginId)) await start(scope, grant)
    } else if (action !== 'stop' && action !== 'status') throw new Error('未知的目录操作')
    return { name: grant ? basename(grant.path) : null, active: active.get(pluginId)?.ready === true }
  } finally { changes.delete(pluginId) }
}
export async function takeInboxImage(pluginId: string, token: string): Promise<ImportedPrivateFile> {
  const inbox = active.get(pluginId), pending = inbox?.tokens.get(token)
  if (!inbox || !pending || pending.until <= Date.now()) throw new Error('新增图片已过期')
  inbox.tokens.delete(token)
  const guard = (): void => { if (active.get(pluginId) !== inbox || !inbox.scope.isCurrent() || inbox.scope.signal.aborted) throw new Error('图片收集已关闭') }
  await requireDirectory(inbox.grant); guard()
  return importPrivateSnapshot(pluginId, pending.path, pending.info, guard, imageHeader)
}
