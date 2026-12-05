/** 只导入拥有可验证旧版标记的默认数据；先在暂存区完整校验，始终保留来源。 */
import { createHash } from 'node:crypto'
import { constants, createReadStream, createWriteStream, type BigIntStats } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { DatabaseSync } from 'node:sqlite'
import { getFixedDataRoot } from './dataProfile'
import { defaultDataRoot } from './pathsService'

const receipt = '.legacy-root-imported.json'
const directories = ['data', 'plugins', 'themes']
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

async function info(path: string) {
  try { return await lstat(path, { bigint: true }) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
}

function owned(stat: BigIntStats): boolean {
  return !process.getuid || (stat.uid === BigInt(process.getuid()) && (stat.mode & 0o022n) === 0n)
}

function stamp(stat: BigIntStats): string {
  return `${stat.dev}:${stat.ino}:${stat.mode}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`
}

async function legacyIdentity(source: string, userData: string): Promise<string | undefined> {
  const root = await info(source)
  if (!root?.isDirectory() || !owned(root) || !isAbsolute(userData)) return
  const path = join(source, '.migrated'), marker = await info(path)
  if (!marker?.isFile() || !owned(marker) || marker.size > 8192n) return
  const handle = await open(path, readFlags)
  try {
    if (stamp(await handle.stat({ bigint: true })) !== stamp(marker)) return
    const bytes = Buffer.alloc(Number(marker.size) + 1)
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
    if (BigInt(bytesRead) !== marker.size) return
    const record = JSON.parse(bytes.toString('utf8', 0, bytesRead))
    if (typeof record?.from !== 'string' || !isAbsolute(record.from) || record.from !== resolve(record.from) || relative(userData, record.from) !== '') return
    if (typeof record.migratedAt !== 'string' || !Number.isFinite(Date.parse(record.migratedAt))
      || new Date(record.migratedAt).toISOString() !== record.migratedAt) return
    return record.migratedAt
  } catch (error) { if (!(error instanceof SyntaxError)) throw error }
  finally { await handle.close() }
}

async function inventory(source: string): Promise<Map<string, BigIntStats>> {
  const entries = new Map<string, BigIntStats>()
  async function visit(path: string, stat: BigIntStats) {
    if (!stat.isDirectory() && !stat.isFile()) throw new Error(`旧数据含链接或特殊文件：${path}`)
    entries.set(path, stat)
    if (stat.isDirectory()) {
      for (const name of await readdir(join(source, path))) {
        const child = join(path, name)
        await visit(child, await lstat(join(source, child), { bigint: true }))
      }
    }
  }
  for (const path of [...directories, 'settings.json']) {
    const stat = await info(join(source, path))
    if (!stat) continue
    if (path === 'settings.json' ? !stat.isFile() : !stat.isDirectory()) throw new Error(`旧数据项类型不符：${path}`)
    await visit(path, stat)
  }
  return entries
}

async function copyVerified(source: string, target: string, expected: BigIntStats): Promise<void> {
  const handle = await open(source, readFlags)
  try {
    if (stamp(await handle.stat({ bigint: true })) !== stamp(expected)) throw new Error('迁移期间旧文件变化')
    const digest = createHash('sha256'), copied = createHash('sha256')
    const stream = handle.createReadStream()
    stream.on('data', chunk => digest.update(chunk))
    await pipeline(stream, createWriteStream(target, { flags: 'wx', mode: Number(expected.mode & 0o777n) }))
    for await (const chunk of createReadStream(target)) copied.update(chunk)
    if (copied.digest('hex') !== digest.digest('hex')) throw new Error('迁移文件校验失败')
  } finally { await handle.close() }
}

function overlap(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}

/** 没有目标数据根才可整体启用导入；已有数据根只保留独立快照，不合并单个文件。 */
export async function migrateLegacyRoot(source: string, target: string, userData: string) {
  if (overlap(source, target) || overlap(target, source)) return 'skipped'
  const identity = await legacyIdentity(source, userData)
  if (!identity) return 'skipped'
  const active = await info(target)
  const imports = join(target, 'migration-imports'), archived = join(imports, 'legacy-root')
  if (active) {
    if (!active.isDirectory()) throw new Error('当前数据根不是普通目录')
    if (await info(join(target, receipt))) return 'skipped'
    const folder = await info(imports)
    if (folder && !folder.isDirectory()) throw new Error('迁移留存目录不是普通目录')
    if (folder && await info(archived)) return 'skipped'
  }

  const entries = await inventory(source)
  if (!entries.size) return 'skipped'
  const stage = await mkdtemp(join(dirname(resolve(target)), '.enest-import-'))
  let published = false
  try {
    for (const [path, stat] of entries) {
      if (stat.isDirectory()) await mkdir(join(stage, path), { mode: 0o700 })
      else await copyVerified(join(source, path), join(stage, path), stat)
    }
    const after = await inventory(source)
    if (entries.size !== after.size || [...after].some(([path, stat]) => !entries.has(path) || stamp(entries.get(path)!) !== stamp(stat))
      || await legacyIdentity(source, userData) !== identity) throw new Error('迁移期间旧数据变化')
    const database = join('data', 'enest.db')
    if (entries.has(database)) {
      const db = new DatabaseSync(join(stage, database), { readOnly: true, allowExtension: false })
      try {
        const columns = db.prepare('PRAGMA table_info(kv)').all()
        if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'kv'").get()
          || !columns.some(column => column.name === 'key' && column.pk === 1) || !columns.some(column => column.name === 'value')) throw new Error('旧数据库不含宿主 KV 表')
        if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('迁移数据库完整性检查失败')
      }
      finally { db.close() }
    } else if (['-wal', '-shm', '-journal'].some(suffix => entries.has(database + suffix))) throw new Error('旧数据库主文件缺失')
    await writeFile(join(stage, receipt), JSON.stringify({ from: userData, migratedAt: identity, importedAt: new Date().toISOString() }), { flag: 'wx', mode: 0o600 })
    if (active) {
      if (!(await info(target))?.isDirectory()) throw new Error('迁移期间当前目录变化')
      await mkdir(imports, { recursive: true, mode: 0o700 })
      if (!(await info(imports))?.isDirectory() || await info(archived)) throw new Error('迁移留存位置已变化')
      await rename(stage, archived)
      published = true
      return 'archived'
    }
    if (await info(target)) throw new Error('迁移期间已有新数据根')
    await rename(stage, target)
    published = true
    return 'imported'
  } finally { if (!published) await rm(stage, { force: true, recursive: true }) }
}

export async function migrateToDataRoot(userData: string) {
  if (getFixedDataRoot() !== undefined) return 'skipped'
  return migrateLegacyRoot(join(homedir(), 'eNest'), defaultDataRoot(), userData)
}
