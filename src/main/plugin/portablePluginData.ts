/** 将插件 KV 与私有文件编解码成同步快照；文件与数据库分步提交时以恢复日志保护回滚。 */
import { kvStore, runInDurableTransaction } from '@main/db/sqliteService'
import { readPortableStorage, restorePortableStorage, validatePortableStorage, type PortableStorage } from '@main/db/pluginStorage'
import { logWarn } from '@main/logs/logService'
import { SYNC_SNAPSHOT_LIMIT, type SyncPluginSource } from '@shared/types/githubSync'
import { isPackageId } from './packageIdentity'
import { pluginHost } from './PluginHost'
import { pluginRegistry } from './PluginRegistry'
import { applyPortableFiles, readPortableFiles, validatePortableFiles, type PortableFile } from './portablePluginFiles'
import { resetPrivateDocumentInventory } from './pluginPrivateDocuments'

/**
 * 同步快照。`source` 记录上传方是从哪里装的这个插件，供恢复方在本机缺插件时判断能否装回。
 * 它是可选字段：旧版本上传的快照没有这一项，读出来是 undefined，按来源未知处理。
 */
export interface PluginSnapshot {
  format: 'enest.plugin-data/v1'
  pluginId: string
  storage: PortableStorage
  files: PortableFile[]
  source?: SyncPluginSource
}

export function encodeSnapshot(snapshot: PluginSnapshot): Buffer {
  const bytes = Buffer.from(JSON.stringify(snapshot))
  if (bytes.length > SYNC_SNAPSHOT_LIMIT) throw new Error('插件快照超过 16 MiB，未传输部分数据')
  return bytes
}
export function decodeSnapshot(bytes: Buffer, pluginId: string): PluginSnapshot {
  if (bytes.length > SYNC_SNAPSHOT_LIMIT) throw new Error('云端快照过大')
  const parsed = JSON.parse(bytes.toString('utf8'))
  if (parsed?.format !== 'enest.plugin-data/v1' || parsed.pluginId !== pluginId) throw new Error('快照的格式或插件归属不匹配')
  const source = readSnapshotSource(parsed.source)
  const snapshot: PluginSnapshot = {
    format: parsed.format,
    pluginId,
    storage: validatePortableStorage(parsed.storage),
    files: validatePortableFiles(parsed.files),
    ...(source ? { source } : {}),
  }
  // 重新编码必须与原文逐字节相同：多出来的字段、类型不对的值都在这里被拒。
  if (!encodeSnapshot(snapshot).equals(bytes)) throw new Error('快照包含不支持的字段或格式')
  return snapshot
}

/**
 * 校验快照里的来源。云端快照来自其他机器，不能直接信任：
 * 只接受已知的三种 kind；仓库地址必须是 https 的 GitHub 地址。
 * 不合法时返回 undefined，恢复方按来源未知处理，不会因此拒绝整份快照。
 */
function readSnapshotSource(value: unknown): SyncPluginSource | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  if (record.kind === 'market') return { kind: 'market' }
  if (record.kind === 'local') return { kind: 'local' }
  if (record.kind !== 'repository') return undefined
  if (typeof record.url !== 'string' || record.url.length > 2048) return undefined
  try {
    const url = new URL(record.url)
    if (url.protocol !== 'https:' || url.host !== 'github.com') return undefined
  } catch {
    return undefined
  }
  const ref = typeof record.ref === 'string' && record.ref.length <= 256 ? record.ref : undefined
  const subdirectory = typeof record.subdirectory === 'string' && record.subdirectory.length <= 512 ? record.subdirectory : undefined
  return { kind: 'repository', url: record.url, ...(ref ? { ref } : {}), ...(subdirectory ? { subdirectory } : {}) }
}

/**
 * 读出一个插件的完整数据。
 * `limit` 是数据量上限：同步用 SYNC_SNAPSHOT_LIMIT（单个 GitHub 提交的大小），
 * 本地导出备份用更大的额度。超过上限直接抛错，不静默截断。
 */
export async function readSnapshot(pluginId: string, check: () => void, source?: SyncPluginSource | null, limit = SYNC_SNAPSHOT_LIMIT): Promise<PluginSnapshot> {
  check()
  const storage = readPortableStorage(pluginId, limit)
  const files = await readPortableFiles(pluginId, check, limit - Buffer.byteLength(JSON.stringify(storage)))
  check()
  return {
    format: 'enest.plugin-data/v1',
    pluginId,
    storage,
    files,
    // 本地来源不写路径：快照会被传到云端，路径属于本机信息。
    ...(source && source.kind !== 'local' ? { source } : {}),
  }
}

function journal() {
  const db = kvStore.getDatabase()
  if (!db) throw new Error('本机数据库不可用')
  db.exec('CREATE TABLE IF NOT EXISTS plugin_sync_recovery (plugin_id TEXT PRIMARY KEY, before_files TEXT NOT NULL, after_files TEXT NOT NULL)')
  return db
}
const quarantined = new Map<string, () => void>()
function quarantine(id: string) {
  if (!quarantined.has(id)) quarantined.set(id, pluginHost.blockPlugin(id, 'plugin data recovery'))
}
async function rollback(pluginId: string, previous: PortableFile[], next: PortableFile[]) {
  const db = journal()
  await applyPortableFiles(pluginId, next, previous, () => {})
  runInDurableTransaction(db, () => db.prepare('DELETE FROM plugin_sync_recovery WHERE plugin_id=?').run(pluginId))
  resetPrivateDocumentInventory(pluginId)
}
export async function recoverPluginSync(): Promise<void> {
  const db = journal()
  for (const { plugin_id } of db.prepare('SELECT plugin_id FROM plugin_sync_recovery').all()) {
    if (!isPackageId(plugin_id)) continue
    quarantine(plugin_id)
    try {
      if (!pluginRegistry.getInstalledDescriptors().some(item => item.id === plugin_id)) continue
      const row = db.prepare('SELECT before_files,after_files FROM plugin_sync_recovery WHERE plugin_id=?').get(plugin_id)!
      await rollback(plugin_id, validatePortableFiles(JSON.parse(String(row.before_files))), validatePortableFiles(JSON.parse(String(row.after_files))))
      quarantined.get(plugin_id)?.(); quarantined.delete(plugin_id)
    } catch { logWarn('github-sync', `Pending local recovery for ${plugin_id}; plugin remains blocked`) }
  }
}
export async function restoreSnapshot(previous: PluginSnapshot, next: PluginSnapshot, check: () => void): Promise<void> {
  const id = previous.pluginId, db = journal()
  if (id !== next.pluginId || quarantined.has(id) || db.prepare('SELECT 1 FROM plugin_sync_recovery WHERE plugin_id=?').get(id)) throw new Error('插件归属不符或有尚未完成的本机恢复')
  check()
  const beforeFiles = JSON.stringify(previous.files), afterFiles = JSON.stringify(next.files)
  if (beforeFiles === afterFiles) { restorePortableStorage(id, next.storage, () => {}); return }
  runInDurableTransaction(db, () => db.prepare('INSERT INTO plugin_sync_recovery VALUES (?,?,?)').run(id, beforeFiles, afterFiles))
  try {
    await applyPortableFiles(id, previous.files, next.files, check)
    check()
    restorePortableStorage(id, next.storage, () => db.prepare('DELETE FROM plugin_sync_recovery WHERE plugin_id=?').run(id))
    resetPrivateDocumentInventory(id)
  } catch (error) {
    try { await rollback(id, previous.files, next.files) }
    catch { quarantine(id); throw new Error('本机恢复中断，已保留恢复记录并暂停插件；请重新启动 eNest。') }
    throw error
  }
}
