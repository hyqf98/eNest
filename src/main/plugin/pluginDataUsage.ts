/**
 * pluginDataUsage — 按插件统计数据根下的磁盘占用。
 * 职责：列出已安装插件各自在数据根下占用的 插件数据 / 图片 / 文件 / 其他，
 *       仅把宿主私有存储中未被登记的命名空间列为可清理的未归属目录。
 * 设计：
 *  - 标准存储目录名是插件 ID 的 sha256（见 pluginPrivatePaths / pluginAssets / pluginFileStreams），
 *    这里对已知 ID 预先算一张 hash → id 表反查，不读取目录内任何业务内容；
 *  - 只量文件大小与数量，跳过符号链接，带全局条目上限，避免失控目录拖住主进程；
 *  - 插件包本体（plugins/<id>/）计入 other 并单列 packageBytes：清理数据时它不被删除；
 *  - 运行态取自内存监控的只读快照，不另起一套「是否存活」的判定。
 * 被 shellHandlers（shell:get-plugin-data-usage）引用。
 */
import { promises as fs } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { DATA_SUBDIR, PLUGINS_DIR } from '@shared/shell/application'
import { kvStore } from '@main/db/sqliteService'
import { getAppPaths, getAppPathsGeneration } from '@main/paths/pathsService'
import { existingOwnedDirectory } from '@main/paths/ownedDirectory'
import { readDevPluginRecords } from '@main/dev/devPluginsStore'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { getPluginMemoryDiagnosticSnapshot } from '@main/plugin/diagnostics/pluginMemoryMonitor'
import { pluginPrivateNamespace, PRIVATE_DOCUMENTS_DIR, PRIVATE_EXTENSIONS_DIR, PRIVATE_BACKEND_DIR, LOCAL_INBOX_GRANTS_DIR, DIRECTORY_GRANTS_DIR } from './pluginPrivatePaths'
import { isPackageId } from './packageIdentity'
import type { OrphanDataItem, PluginDataCategory, PluginDataUsage, PluginDataUsageItem } from '@shared/types/appData'

/** 递归统计的条目上限：超过即记为不可读，防止异常目录拖住主进程 */
const MAX_ENTRIES = 200_000

export const ASSETS_DIR = 'plugin-assets'
export const LEGACY_ASSETS_DIR = 'plugin-attachments'
export const FILES_DIR = 'plugin-files'
export const SECRETS_DIR = 'secrets'
export const PRIVATE_STORAGE_DIRS = [PRIVATE_DOCUMENTS_DIR, ASSETS_DIR, LEGACY_ASSETS_DIR, FILES_DIR] as const

/** 旧版 appDataPath 是共享目录。短名、前缀和同名目录都不能作为删除凭据。 */
export function isStorageNamespace(name: string): boolean {
  return /^[a-f0-9]{64}$/.test(name)
}

/** 开发登记可能暂时失联，安装包也可能正等待修复。两者的数据都仍有归属。 */
export async function reservedStorageNamespaces(): Promise<Set<string>> {
  const { root } = getAppPaths()
  const plugins = await existingOwnedDirectory(root, PLUGINS_DIR)
  const ids = new Set<string>()
  if (plugins) {
    for (const entry of await fs.readdir(plugins, { withFileTypes: true })) {
      if (isPackageId(entry.name) && !entry.isFile()) ids.add(entry.name)
    }
  }
  for (const record of await readDevPluginRecords(true)) ids.add(record.id)
  for (const item of pluginRegistry.getInstalledDescriptors()) ids.add(item.id)
  return new Set([...ids].map(pluginPrivateNamespace))
}

interface Budget { left: number }

interface TreeSize { bytes: number; count: number; complete: boolean }

async function treeSize(path: string, budget: Budget): Promise<TreeSize> {
  const result: TreeSize = { bytes: 0, count: 0, complete: true }
  const walk = async (dir: string): Promise<void> => {
    let handle: Awaited<ReturnType<typeof fs.opendir>>
    try { handle = await fs.opendir(dir) } catch { result.complete = false; return }
    for await (const entry of handle) {
      if (budget.left-- <= 0) { result.complete = false; return }
      const full = join(dir, entry.name)
      let info
      try { info = await fs.lstat(full) } catch { result.complete = false; continue }
      if (info.isSymbolicLink()) continue
      if (info.isDirectory()) await walk(full)
      else if (info.isFile()) { result.bytes += info.size; result.count++ }
    }
  }
  await walk(path)
  return result
}

/** 目录不存在返回 0；读失败或条目超限记入 unreadable，其余照常返回 */
async function measure(path: string, label: string, budget: Budget, unreadable: string[]): Promise<PluginDataCategory> {
  try {
    if (!(await fs.lstat(path)).isDirectory()) return { bytes: 0, count: 0 }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { bytes: 0, count: 0 }
    unreadable.push(label)
    return { bytes: 0, count: 0 }
  }
  const size = await treeSize(path, budget)
  if (!size.complete) unreadable.push(label)
  return { bytes: size.bytes, count: size.count }
}

/** 私有目录根部还会有配额和迁移记录。子目录由各自的统计入口负责。 */
async function looseFiles(path: string, budget: Budget, unreadable: string[]): Promise<PluginDataCategory> {
  let handle: Awaited<ReturnType<typeof fs.opendir>>
  try { handle = await fs.opendir(path) } catch { unreadable.push(toRelative(getAppPaths().root, path)); return { bytes: 0, count: 0 } }
  const result = { bytes: 0, count: 0 }
  for await (const entry of handle) {
    if (budget.left-- <= 0) { unreadable.push(toRelative(getAppPaths().root, path)); break }
    const info = await fs.lstat(join(path, entry.name)).catch(() => null)
    if (info?.isFile()) { result.bytes += info.size; result.count++ }
  }
  return result
}

async function fileUsage(path: string, unreadable: string[]): Promise<PluginDataCategory> {
  try {
    const info = await fs.lstat(path)
    if (info.isFile()) return { bytes: info.size, count: 1 }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') unreadable.push(toRelative(getAppPaths().root, path))
  }
  return { bytes: 0, count: 0 }
}

function add(into: PluginDataCategory, extra: PluginDataCategory): void {
  into.bytes += extra.bytes
  into.count += extra.count
}

/** 各插件在 plugin_storage 表里的 KV 字节数，一次聚合查询；表不存在或库不可用返回空表 */
function storageBytesByPlugin(): { bytes: Map<string, number>; keys: Map<string, number> } {
  const bytes = new Map<string, number>(), keys = new Map<string, number>()
  const db = kvStore.getDatabase()
  if (!db) return { bytes, keys }
  try {
    const rows = db
      .prepare('SELECT plugin_id AS id, COUNT(*) AS count, COALESCE(SUM(LENGTH(CAST(value AS BLOB))), 0) AS bytes FROM plugin_storage GROUP BY plugin_id')
      .all() as Array<{ id: string; count: number; bytes: number }>
    for (const row of rows) { bytes.set(row.id, row.bytes); keys.set(row.id, row.count) }
  } catch { /* plugin_storage 尚未建表 */ }
  return { bytes, keys }
}

async function recordOrphan(path: string, root: string, budget: Budget, unreadable: string[], into: OrphanDataItem[]): Promise<void> {
  const rel = toRelative(root, path)
  const size = await measure(path, rel, budget, unreadable)
  if (size.bytes > 0 || size.count > 0) into.push({ relativePath: rel, bytes: size.bytes })
}

/** 新安装、换版或迁移数据根后，旧页面确认的清理范围失效。 */
export function pluginDataRevision(): string {
  return `${getAppPathsGeneration()}:${pluginRegistry.getInstalledRevision()}`
}

/**
 * 统计全部已安装插件的占用。目录条目数超限或读失败的条目记入 unreadable，
 * 其余照常返回，不因单个异常目录让整页失败。
 */
export async function collectPluginDataUsage(clearTargets?: ReadonlySet<string>): Promise<PluginDataUsage> {
  const revision = pluginDataRevision()
  const paths = getAppPaths()
  const dataDir = paths.data
  const budget: Budget = { left: MAX_ENTRIES }
  const unreadable: string[] = []
  const orphans: OrphanDataItem[] = []
  const descriptors = pluginRegistry.getInstalledDescriptors().filter(item => !clearTargets || clearTargets.has(item.id))
  const byHash = new Map(descriptors.map(item => [pluginPrivateNamespace(item.id), item.id]))
  const reserved = clearTargets ? null : await reservedStorageNamespaces().catch(() => {
    unreadable.push(PLUGINS_DIR)
    return null
  })
  const { bytes: kvBytes, keys: kvKeys } = storageBytesByPlugin()

  const items = new Map<string, PluginDataUsageItem>(descriptors.map(item => [item.id, {
    pluginId: item.id,
    data: { bytes: 0, count: 0 },
    images: { bytes: 0, count: 0 },
    files: { bytes: 0, count: 0 },
    other: { bytes: 0, count: 0 },
    total: 0,
    packageBytes: 0,
    running: false,
  }]))

  // 统计与删除都从同一个数据根解析路径，拒绝中间目录被替换为链接。
  for (const dirName of PRIVATE_STORAGE_DIRS) {
    const label = `${DATA_SUBDIR}/${dirName}`
    const base = await existingOwnedDirectory(paths.root, DATA_SUBDIR, dirName).catch(() => { unreadable.push(label); return null })
    if (!base) continue
    const names = clearTargets ? [...byHash.keys()] : await fs.readdir(base).catch(() => { unreadable.push(label); return [] })
    for (const name of names) {
      if (!isStorageNamespace(name)) continue
      const path = join(base, name)
      const owner = byHash.get(name)
      if (!owner) {
        if (reserved && !reserved.has(name)) await recordOrphan(join(dataDir, dirName, name), paths.root, budget, unreadable, orphans)
        continue
      }
      if (!(await fs.lstat(path).catch(() => null))?.isDirectory()) continue
      const item = items.get(owner)!
      if (dirName === PRIVATE_DOCUMENTS_DIR) {
        for (const kind of ['documents', 'blobs', PRIVATE_EXTENSIONS_DIR, PRIVATE_BACKEND_DIR]) {
          const category = kind === 'blobs' ? item.images : item.data
          add(category, await measure(join(path, kind), `${label}/${name}/${kind}`, budget, unreadable))
        }
        add(item.data, await looseFiles(path, budget, unreadable))
      } else add(dirName === FILES_DIR ? item.files : item.images, await measure(path, `${label}/${name}`, budget, unreadable))
    }
  }

  // 清理前估算可释放空间时跳过安装包、运行状态和无关插件。
  if (!clearTargets) for (const item of items.values()) {
    const packageDir = join(paths.plugins, item.pluginId)
    const size = await measure(packageDir, `${PLUGINS_DIR}/${item.pluginId}`, budget, unreadable)
    item.packageBytes = size.bytes
    add(item.other, size)
  }

  // 授权只计入宿主保存的凭据，授权指向的用户文件始终在插件数据范围之外。
  for (const name of [SECRETS_DIR, LOCAL_INBOX_GRANTS_DIR, DIRECTORY_GRANTS_DIR, 'plugin-storage']) {
    const directory = await existingOwnedDirectory(paths.root, DATA_SUBDIR, name).catch(() => { unreadable.push(name); return null })
    if (!directory) continue
    for (const [hash, id] of byHash) {
      const item = items.get(id)!
      if (name === SECRETS_DIR) {
        add(item.other, await measure(join(directory, id), `${DATA_SUBDIR}/${name}/${id}`, budget, unreadable))
        continue
      }
      const files = name === 'plugin-storage' ? [`${id}.json`, `${id}.json.migrated`]
        : name === DIRECTORY_GRANTS_DIR ? [hash, `${hash}.named`] : [hash]
      for (const file of files) add(item.other, await fileUsage(join(directory, file), unreadable))
    }
  }

  const memory = clearTargets ? null : await getPluginMemoryDiagnosticSnapshot()
  const live = new Map(memory?.plugins.map(entry => [entry.pluginId, entry]))
  for (const item of items.values()) {
    const bytes = kvBytes.get(item.pluginId) ?? 0
    item.data.bytes += bytes
    item.data.count += kvKeys.get(item.pluginId) ?? 0
    item.running = (live.get(item.pluginId)?.status ?? 'idle') !== 'idle'
    item.total = item.data.bytes + item.images.bytes + item.files.bytes + item.other.bytes
  }

  return {
    dataRoot: paths.root,
    revision,
    plugins: [...items.values()],
    orphans: orphans.sort((a, b) => b.bytes - a.bytes),
    unreadable,
    scannedAt: Date.now(),
  }
}

function toRelative(root: string, path: string): string {
  return relative(root, path).split(sep).join('/')
}
