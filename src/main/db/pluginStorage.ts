/**
 * pluginStorage — 插件 storage.local 持久化（SQLite 版）
 * 职责：把原先散落的 ~/.eNest/data/plugin-storage/{id}.json 整文件 JSON 迁入
 *      共享 enest.db 的 plugin_storage 表，提供同步 KV API。
 * 设计：
 *  - 单键惰性读取；可重读的 clean JSON 缓存按32MiB全局/4MiB插件淘汰；
 *  - 写合并：set/remove 先改缓存，50ms 定时器把脏键合并为一次批量事务落库
 *    （prepare 语句复用），避免高频 set 逐条触发磁盘写；
 *  - 一次性迁移：init 时发现旧 {id}.json 存在则导入并把文件改名为
 *    {id}.json.migrated（保留现场，主线程后续可统一清理）。
 * 被 pluginHandlers（storage.*）、PluginUninstaller（卸载清理）引用。
 * 关键依赖：kvStore（同库连接复用）、pathsService（旧 JSON 位置）。
 */
import { existsSync, readFileSync, readdirSync, renameSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { DatabaseSync, StatementSync } from 'node:sqlite'
import { kvStore, runInDurableTransaction, runInTransaction } from '@main/db/sqliteService'
import { serializeJson } from '@main/plugin/PluginSessionStore'
import { pluginStorageDir } from '@main/paths/pathsService'
import type { PluginStorageCommitReceipt, PluginStorageOperation } from '@shared/types/storage'

/** 旧 JSON 迁移后的完整后缀（保留现场，卸载时一并清理） */
const MIGRATED_SUFFIX = '.json.migrated'

/** 写合并窗口：脏键先入缓存，定时器批量落库 */
const FLUSH_DELAY_MS = 50

/** 每插件 key 数上限 */
const MAX_KEYS_PER_PLUGIN = 1000
/** 单值序列化后的 UTF-8 字节上限（512 KiB）。 */
const MAX_VALUE_BYTES = 512 * 1024
const MAX_KEY_BYTES = 1024
const PLUGIN_DIRTY_BYTES = 8 * 1024 * 1024
const GLOBAL_DIRTY_BYTES = 64 * 1024 * 1024
const MAX_COMMIT_OPERATIONS = 100

interface CachedValue { pluginId: string; key: string; json: string; bytes: number }
const cache = new Map<string, CachedValue>()
const dirty = new Map<string, Map<string, CachedValue | null>>()
let dirtyKeys = 0
const dirtyPluginBytes = new Map<string, number>()
let dirtyBytes = 0
const pluginBytes = new Map<string, number>()
let cacheBytes = 0
let hits = 0, misses = 0, evictions = 0
let lastFlushError: string | null = null
const GLOBAL_CACHE_BYTES = 32 * 1024 * 1024
const PLUGIN_CACHE_BYTES = 4 * 1024 * 1024
function composite(id: string, key: string): string {
  if (id.includes('\0') || key.includes('\0')) throw new Error('invalid storage key')
  return `${id}\0${key}`
}
function evict(key: string): void {
  const item = cache.get(key)
  if (!item) return
  cache.delete(key); cacheBytes -= item.bytes
  const bytes = (pluginBytes.get(item.pluginId) ?? 0) - item.bytes
  if (bytes) pluginBytes.set(item.pluginId, bytes)
  else pluginBytes.delete(item.pluginId)
}
function remember(item: CachedValue): void {
  const key = composite(item.pluginId, item.key)
  evict(key); cache.set(key, item); cacheBytes += item.bytes
  pluginBytes.set(item.pluginId, (pluginBytes.get(item.pluginId) ?? 0) + item.bytes)
  for (const [candidate, value] of cache) {
    if (cacheBytes <= GLOBAL_CACHE_BYTES && (pluginBytes.get(item.pluginId) ?? 0) <= PLUGIN_CACHE_BYTES) break
    if (cacheBytes > GLOBAL_CACHE_BYTES || value.pluginId === item.pluginId) { evict(candidate); evictions++ }
  }
}
export function getStorageDiagnostics() { return { cacheBytes, dirtyKeys, dirtyBytes, pluginDirtyLimit: PLUGIN_DIRTY_BYTES, globalDirtyLimit: GLOBAL_DIRTY_BYTES, maxKeyBytes: MAX_KEY_BYTES, hits, misses, evictions, plugins: pluginBytes.size, lastFlushError } }

/** Count keys and tombstones too: failed disks must not permit unbounded retained IPC data. */
function dirtySize(key: string, item: CachedValue | null): number {
  return Buffer.byteLength(key) + (item ? Buffer.byteLength(item.json) : 0) + 32
}
function deleteDirty(id: string, key: string): void {
  const pending = dirty.get(id)
  if (!pending?.has(key)) return
  const bytes = dirtySize(composite(id, key), pending.get(key)!)
  dirtyBytes -= bytes
  const remaining = (dirtyPluginBytes.get(id) ?? 0) - bytes
  if (remaining) dirtyPluginBytes.set(id, remaining)
  else dirtyPluginBytes.delete(id)
  pending.delete(key)
  dirtyKeys--
  if (!pending.size) dirty.delete(id)
}
function retainDirty(id: string, key: string, item: CachedValue | null): void {
  const pending = dirty.get(id) ?? new Map<string, CachedValue | null>()
  const cacheKey = composite(id, key)
  const previous = pending.has(key) ? dirtySize(cacheKey, pending.get(key)!) : 0
  const bytes = dirtySize(cacheKey, item)
  const delta = bytes - previous
  if (delta > 0 && (dirtyBytes + delta > GLOBAL_DIRTY_BYTES || (dirtyPluginBytes.get(id) ?? 0) + delta > PLUGIN_DIRTY_BYTES)) {
    throw new Error('pending storage quota exceeded (8 MiB/plugin, 64 MiB/global); flush or retry after persistence recovers')
  }
  if (!pending.has(key)) dirtyKeys++
  pending.set(key, item)
  dirty.set(id, pending)
  dirtyBytes += delta
  dirtyPluginBytes.set(id, (dirtyPluginBytes.get(id) ?? 0) + delta)
}
function validateWriteKey(key: string): void {
  if (Buffer.byteLength(key) > MAX_KEY_BYTES) throw new Error('storage key quota exceeded (1024 UTF-8 bytes)')
}

let flushTimer: NodeJS.Timeout | null = null
let initializedDatabase: DatabaseSync | null = null
const barrierDatabases = new WeakSet<DatabaseSync>()

/** prepare 语句复用：随库连接创建一次（kvStore 生命周期内只有一份） */
interface StorageStatements {
  upsert: StatementSync
  remove: StatementSync
  clear: StatementSync
  selectOne: StatementSync
  hasKey: StatementSync
  countKeys: StatementSync
  selectKeys: StatementSync
}
let cachedStatements: { db: DatabaseSync; stmts: StorageStatements } | null = null

function statementsFor(db: DatabaseSync): StorageStatements {
  if (cachedStatements && cachedStatements.db === db) return cachedStatements.stmts
  const stmts: StorageStatements = {
    upsert: db.prepare(
      'INSERT INTO plugin_storage (plugin_id, key, value) VALUES (?, ?, ?) ' +
        'ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value'
    ),
    remove: db.prepare('DELETE FROM plugin_storage WHERE plugin_id = ? AND key = ?'),
    clear: db.prepare('DELETE FROM plugin_storage WHERE plugin_id = ?'),
    selectOne: db.prepare('SELECT value FROM plugin_storage WHERE plugin_id = ? AND key = ?'),
    hasKey: db.prepare('SELECT 1 FROM plugin_storage WHERE plugin_id = ? AND key = ?'),
    countKeys: db.prepare('SELECT COUNT(*) AS total FROM plugin_storage WHERE plugin_id = ?'),
    selectKeys: db.prepare('SELECT key FROM plugin_storage WHERE plugin_id = ?')
  }
  cachedStatements = { db, stmts }
  return stmts
}

function scheduleFlush(): void {
  if (flushTimer) return
  flushTimer = setTimeout(() => { flushTimer = null; flushDirty() }, FLUSH_DELAY_MS)
}

/** Pending writes stay owned until the whole transaction commits. */
function flushDirty(pluginId?: string): boolean {
  const owners = pluginId === undefined ? [...dirty.keys()] : dirty.has(pluginId) ? [pluginId] : []
  if (!owners.length) return true
  const db = kvStore.getDatabase()
  if (!db) { lastFlushError = 'storage backend unavailable'; console.error('[enest] storage backend unavailable; pending writes retained'); return false }
  try {
    const { upsert, remove } = statementsFor(db)
    const batches = owners.map(id => [id, new Map(dirty.get(id)!)] as const)
    runInTransaction(db, () => {
      for (const [id, batch] of batches) for (const [key, value] of batch) {
        if (value) upsert.run(id, key, value.json)
        else remove.run(id, key)
      }
    })
    for (const [id, batch] of batches) for (const [key, value] of batch) {
      if (dirty.get(id)?.get(key) !== value) continue
      deleteDirty(id, key)
      if (value) remember(value)
    }
    lastFlushError = null
    return true
  } catch (error) { lastFlushError = String(error); console.error('[enest] storage flush failed; pending writes retained', error); return false }
}

/**
 * 初始化：建表 + 一次性迁移旧 JSON。
 * 由 pluginHandlers 注册前调用一次（重复调用安全，只做一次迁移扫描）。
 */
export function initPluginStorage(): void {
  const db = kvStore.getDatabase()
  if (!db || initializedDatabase === db) return
  try {
    db.exec(
      'CREATE TABLE IF NOT EXISTS plugin_storage (' +
        'plugin_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, ' +
        'PRIMARY KEY (plugin_id, key))'
    )
    ensureBarrierTable(db)
    migrateLegacyJson(db)
    initializedDatabase = db
  } catch (err) {
    console.error('[enest] plugin_storage init failed', err)
  }
}

function ensureBarrierTable(db: DatabaseSync): void {
  if (barrierDatabases.has(db)) return
  db.exec('CREATE TABLE IF NOT EXISTS plugin_storage_barriers (plugin_id TEXT PRIMARY KEY, commit_id TEXT NOT NULL)')
  barrierDatabases.add(db)
}

/** 旧 ~/.eNest/data/plugin-storage/{id}.json 导入库并改名 {id}.json.migrated */
function migrateLegacyJson(db: DatabaseSync): void {
  const dir = pluginStorageDir()
  if (!existsSync(dir)) return
  let files: string[]
  try {
    files = readdirSync(dir)
  } catch {
    return
  }
  for (const file of files) {
    if (!file.endsWith('.json')) continue
    const pluginId = file.slice(0, -'.json'.length)
    if (!pluginId) continue
    const src = join(dir, file)
    try {
      const raw = JSON.parse(readFileSafe(src))
      if (raw && typeof raw === 'object') {
        const { upsert } = statementsFor(db)
        const entries = Object.entries(raw as Record<string, unknown>).map(
          ([key, value]): [string, string] => [key, JSON.stringify(value)]
        )
        if (entries.length > 0) {
          runInTransaction(db, () => {
            for (const [key, value] of entries) upsert.run(pluginId, key, value)
          })
        }
      }
      // 导入后改名保留现场（即使 bag 为空也改名，避免重复扫描）
      renameSync(src, join(dir, pluginId + MIGRATED_SUFFIX))
    } catch (err) {
      console.error('[enest] plugin_storage migrate failed', pluginId, err)
    }
  }
}

function readFileSafe(path: string): string {
  try {
    return readFileSync(path, 'utf-8')
  } catch {
    return ''
  }
}

/** Read just the requested key; clean cache values are safe to evict. */
export function getPluginStorageValue(pluginId: string, key: string): unknown {
  const id = composite(pluginId, key)
  const pending = dirty.get(pluginId)
  if (pending?.has(key)) { const item = pending.get(key); return item ? JSON.parse(item.json) : undefined }
  const cached = cache.get(id)
  if (cached) { hits++; cache.delete(id); cache.set(id, cached); return JSON.parse(cached.json) }
  misses++
  const db = kvStore.getDatabase()
  if (!db) return undefined
  const row = statementsFor(db).selectOne.get(pluginId, key) as { value: string } | undefined
  if (!row) return undefined
  const value = JSON.parse(row.value)
  remember({ pluginId, key, json: row.value, bytes: Buffer.byteLength(row.value) + Buffer.byteLength(key) })
  return value
}
/** 先用数据库行数和该插件待提交项估算上下界，只有接近配额时才合并完整键集。 */
function checkKeyQuota(pluginId: string, key: string): void {
  const pending = dirty.get(pluginId), value = pending?.get(key)
  if (value) return
  const db = kvStore.getDatabase(), stmts = db && statementsFor(db)
  if (value !== null && stmts?.hasKey.get(pluginId, key)) return
  const count = Number(stmts?.countKeys.get(pluginId)?.total ?? 0), changes = pending?.size ?? 0
  if (count + changes < MAX_KEYS_PER_PLUGIN) return
  if (count - changes >= MAX_KEYS_PER_PLUGIN) throw new Error('storage quota exceeded')
  if (listPluginStorageKeys(pluginId).size >= MAX_KEYS_PER_PLUGIN) throw new Error('storage quota exceeded')
}

/** 列举和配额检查都以当前实例可读的键为准，包含尚未刷盘的写入和删除。 */
export function listPluginStorageKeys(pluginId: string): Set<string> {
  const db = kvStore.getDatabase()
  if (!db) throw new Error('storage backend unavailable')
  const keys = new Set(statementsFor(db).selectKeys.all(pluginId).map(row => String(row.key)))
  for (const [storageKey, item] of dirty.get(pluginId) ?? []) {
    if (item) keys.add(storageKey)
    else keys.delete(storageKey)
  }
  return keys
}

export function setPluginStorageValue(pluginId: string, key: string, value: unknown): void {
  const id = composite(pluginId, key)
  validateWriteKey(key)
  const json = serializeJson(value)
  const bytes = Buffer.byteLength(json)
  if (bytes > MAX_VALUE_BYTES) throw new Error('storage quota exceeded')
  checkKeyQuota(pluginId, key)
  retainDirty(pluginId, key, { pluginId, key, json, bytes: bytes + Buffer.byteLength(key) })
  evict(id)
  scheduleFlush()
}
export function removePluginStorageValue(pluginId: string, key: string): void {
  const id = composite(pluginId, key)
  validateWriteKey(key)
  retainDirty(pluginId, key, null)
  evict(id)
  scheduleFlush()
}
export function clearPluginStorage(pluginId: string): void {
  const db = kvStore.getDatabase()
  if (!db) throw new Error('storage backend unavailable')
  // Failed deletes leave both dirty data and cached values intact.
  runInTransaction(db, () => {
    statementsFor(db).clear.run(pluginId)
    if (barrierDatabases.has(db)) db.prepare('DELETE FROM plugin_storage_barriers WHERE plugin_id = ?').run(pluginId)
  })
  for (const [key, item] of cache) if (item.pluginId === pluginId) evict(key)
  for (const key of dirty.get(pluginId)?.keys() ?? []) deleteDirty(pluginId, key)
}

function commitEntries(pluginId: string, entries: Map<string, CachedValue | null>): PluginStorageCommitReceipt {
  const db = kvStore.getDatabase()
  if (!db) throw new Error('storage backend unavailable; pending writes retained')
  ensureBarrierTable(db)
  const { upsert, remove } = statementsFor(db)
  const commitId = randomUUID()
  try {
    runInDurableTransaction(db, () => {
      for (const [key, value] of entries) {
        if (value) upsert.run(pluginId, key, value.json)
        else remove.run(pluginId, key)
      }
      // Even an empty flush writes a frame, syncing earlier NORMAL commits too.
      db.prepare('INSERT INTO plugin_storage_barriers (plugin_id, commit_id) VALUES (?, ?) ON CONFLICT(plugin_id) DO UPDATE SET commit_id = excluded.commit_id').run(pluginId, commitId)
    })
  } catch (error) {
    lastFlushError = String(error)
    throw new Error('storage commit failed; pending writes retained', { cause: error })
  }
  for (const [key, value] of entries) {
    const id = composite(pluginId, key)
    deleteDirty(pluginId, key)
    evict(id)
    if (value) remember(value)
  }
  if (!dirty.size && flushTimer) { clearTimeout(flushTimer); flushTimer = null }
  lastFlushError = null
  return { commitId, committedAt: Date.now(), committedKeys: entries.size }
}

function pendingEntries(pluginId: string): Map<string, CachedValue | null> {
  composite(pluginId, '')
  return new Map(dirty.get(pluginId))
}

/** Flush only this plugin's accepted writes; a fresh marker also covers earlier timed commits. */
export function flushPluginStorage(pluginId: string): PluginStorageCommitReceipt {
  return commitEntries(pluginId, pendingEntries(pluginId))
}

export type PortableStorage = [string, string][]

export function validatePortableStorage(rows: unknown): PortableStorage {
  if (!Array.isArray(rows) || rows.length > MAX_KEYS_PER_PLUGIN) throw new Error('插件键值数量超限')
  const keys = new Set<string>()
  return rows.map(row => {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string' || typeof row[1] !== 'string' || row[0].includes('\0') || keys.has(row[0])) throw new Error('插件键值快照无效')
    const [key, value] = row
    validateWriteKey(key)
    if (Buffer.byteLength(value) > MAX_VALUE_BYTES) throw new Error('单个插件数据项过大')
    serializeJson(JSON.parse(value))
    keys.add(key)
    return [key, value] as [string, string]
  }).sort(([left], [right]) => Buffer.compare(Buffer.from(left), Buffer.from(right)))
}

export function readPortableStorage(pluginId: string, limit: number): PortableStorage {
  if (!flushDirty(pluginId)) throw new Error('插件数据尚未落盘')
  const db = kvStore.getDatabase()
  if (!db) throw new Error('本机数据库不可用')
  const size = db.prepare('SELECT COUNT(*) AS count, SUM(length(CAST(key AS BLOB)) + length(CAST(value AS BLOB))) AS bytes FROM plugin_storage WHERE plugin_id=?').get(pluginId)!
  if (Number(size.count) > MAX_KEYS_PER_PLUGIN || Number(size.bytes) > limit) throw new Error('插件数据超过同步上限')
  const rows = db.prepare('SELECT key,value FROM plugin_storage WHERE plugin_id=? ORDER BY key').all(pluginId)
  return validatePortableStorage(rows.map(row => [row.key, row.value]))
}

export function restorePortableStorage(pluginId: string, rows: PortableStorage, finish: () => void): void {
  const db = kvStore.getDatabase()
  if (!db) throw new Error('本机数据库不可用')
  if (pendingEntries(pluginId).size) throw new Error('插件数据刚刚变化，请重新同步')
  const { clear, upsert } = statementsFor(db)
  ensureBarrierTable(db)
  runInDurableTransaction(db, () => {
    clear.run(pluginId)
    for (const [key, value] of rows) upsert.run(pluginId, key, value)
    db.prepare('INSERT OR REPLACE INTO plugin_storage_barriers (plugin_id,commit_id) VALUES (?,?)').run(pluginId, randomUUID())
    finish()
  })
  for (const [key, item] of cache) if (item.pluginId === pluginId) evict(key)
}

/** Validate the complete batch before publishing any values or changing pending writes. */
export function commitPluginStorage(pluginId: string, operations: PluginStorageOperation[]): PluginStorageCommitReceipt {
  if (!Array.isArray(operations) || !operations.length || operations.length > MAX_COMMIT_OPERATIONS) throw new Error('storage commit requires 1 to 100 operations')
  const entries = pendingEntries(pluginId)
  const keys = new Set<string>()
  let bytes = 0
  for (const [key, value] of entries) bytes += dirtySize(composite(pluginId, key), value)
  for (const operation of operations) {
    if (!operation || typeof operation !== 'object' || Array.isArray(operation)
      || typeof operation.key !== 'string' || !['set', 'remove'].includes(operation.op)) throw new Error('invalid storage commit operation')
    const key = operation.key
    composite(pluginId, key)
    validateWriteKey(key)
    if (keys.has(key)) throw new Error('storage commit contains duplicate keys')
    keys.add(key)
    let value: CachedValue | null
    if (operation.op === 'remove') {
      if ('value' in operation) throw new Error('storage remove cannot contain a value')
      value = null
    } else {
      const json = serializeJson(operation.value)
      const valueBytes = Buffer.byteLength(json)
      if (valueBytes > MAX_VALUE_BYTES) throw new Error('storage quota exceeded')
      value = { pluginId, key, json, bytes: valueBytes + Buffer.byteLength(key) }
    }
    const id = composite(pluginId, key)
    bytes += dirtySize(id, value) - (entries.has(key) ? dirtySize(id, entries.get(key)!) : 0)
    if (bytes > PLUGIN_DIRTY_BYTES) throw new Error('storage commit exceeds 8 MiB including pending writes')
    entries.set(key, value)
  }
  const db = kvStore.getDatabase()
  if (!db) throw new Error('storage backend unavailable; pending writes retained')
  const finalKeys = new Set((statementsFor(db).selectKeys.all(pluginId) as { key: string }[]).map(row => row.key))
  const previousKeyCount = finalKeys.size
  for (const [key, value] of entries) { if (value) finalKeys.add(key); else finalKeys.delete(key) }
  if (finalKeys.size > MAX_KEYS_PER_PLUGIN && finalKeys.size > previousKeyCount) throw new Error('storage quota exceeded')
  return commitEntries(pluginId, entries)
}
export function flushAll(): boolean {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
  return flushDirty()
}
export function releasePluginStorage(pluginId: string): boolean {
  const saved = flushDirty(pluginId)
  for (const [key, item] of cache) if (item.pluginId === pluginId) evict(key)
  return saved
}
