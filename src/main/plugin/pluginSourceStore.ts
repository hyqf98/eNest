/**
 * pluginSourceStore — 记录每个插件是从哪里装的
 *
 * 职责：读写 ~/.eNest/plugins/sources.json，维护「插件 id → 来源描述」。
 * 为什么需要：数据同步恢复时，如果本机没装某个插件，需要知道能否自动装回：
 *   - market：官方市场（eNest_plugin 仓库）里有，可以直接装
 *   - repository：从 GitHub 地址装的，带着地址就能重装
 *   - local：本地安装包或文件夹，没有可重放的地址，只能提示用户手动装
 * 为什么独立：来源属于插件元数据而非用户设置，卸载时由 PluginUninstaller 清理，
 *       与 disabled.json 同一层，避免和 settings.json 耦合。
 * 迁移：旧版本没有记录来源的插件视为 unknown，恢复时按「找不到插件」提示，不猜。
 *
 * 被 PluginInstaller（写入）、PluginUninstaller（清理）、githubSyncService（读取）调用。
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppPaths } from '@main/paths/pathsService'
import { logWarn } from '@main/logs/logService'
import type { PluginSourceInput, PluginSourceRecord } from '@shared/types/githubSync'
import { writePluginMetadata } from './pluginStorageIO'

/** 来源表：插件 id → 来源记录。只记录来源，不含业务数据。 */
interface SourceFile {
  sources: Record<string, PluginSourceRecord>
}

let cache: Map<string, PluginSourceRecord> | null = null
/** 串行化落盘，避免并发安装时两次写文件互相覆盖。 */
let writing: Promise<void> = Promise.resolve()

function sourceFilePath(): string {
  return join(getAppPaths().plugins, 'sources.json')
}

/**
 * 校验一条来源记录。来源文件是用户数据目录里的普通 JSON，
 * 读取时按结构校验，不合法就当成没有记录，不让坏数据影响同步流程。
 */
function readRecord(value: unknown): PluginSourceRecord | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (record.kind === 'market') return { kind: 'market', installedAt: readTime(record.installedAt) }
  if (record.kind === 'repository') {
    const url = readUrl(record.url)
    if (!url) return null
    return {
      kind: 'repository',
      url,
      ...(typeof record.ref === 'string' && record.ref ? { ref: record.ref } : {}),
      ...(typeof record.subdirectory === 'string' && record.subdirectory ? { subdirectory: record.subdirectory } : {}),
      installedAt: readTime(record.installedAt),
    }
  }
  if (record.kind === 'local') return { kind: 'local', installedAt: readTime(record.installedAt) }
  return null
}

function readTime(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/** 只接受 https 的 GitHub 地址；来源文件可被手工编辑，写回前也要挡一次。 */
function readUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.host === 'github.com' ? value : null
  } catch {
    return null
  }
}

async function load(): Promise<Map<string, PluginSourceRecord>> {
  if (cache) return cache
  const file = sourceFilePath()
  const next = new Map<string, PluginSourceRecord>()
  try {
    if (existsSync(file)) {
      const parsed = JSON.parse(await readFile(file, 'utf-8')) as Partial<SourceFile>
      if (parsed.sources && typeof parsed.sources === 'object') {
        for (const [id, value] of Object.entries(parsed.sources)) {
          const record = readRecord(value)
          if (record) next.set(id, record)
        }
      }
    }
  } catch (err) {
    logWarn('plugin-source', `load sources.json failed: ${(err as Error).message}`)
  }
  cache = next
  return cache
}

async function persist(set: Map<string, PluginSourceRecord>): Promise<void> {
  const file = sourceFilePath()
  await mkdir(getAppPaths().plugins, { recursive: true })
  await writePluginMetadata(file, { sources: Object.fromEntries(set) })
}

/**
 * 写入一个插件的来源。安装入口在安装成功后调用。
 * `installedAt` 缺省取当前时间，用于同步提示里说明这个来源是什么时候记下的。
 */
export async function recordPluginSource(id: string, record: PluginSourceInput): Promise<void> {
  const set = await load()
  const stored: PluginSourceRecord = { ...record, installedAt: Date.now() }
  set.set(id, stored)
  writing = writing.then(() => persist(set)).catch(err => {
    logWarn('plugin-source', `save sources.json failed: ${(err as Error).message}`)
  })
  await writing
}

/** 读取一个插件的来源；没有记录时返回 null（旧安装或手工放入的插件）。 */
export async function readPluginSource(id: string): Promise<PluginSourceRecord | null> {
  return (await load()).get(id) ?? null
}

/** 同步读缓存，只在缓存已加载后可用；供不便 await 的调用点判断。 */
export function readPluginSourceSync(id: string): PluginSourceRecord | null {
  return cache?.get(id) ?? null
}

/** 预热缓存（启动扫描时调用）。 */
export async function loadPluginSources(): Promise<void> {
  await load()
}

/** 卸载时清除该插件的来源记录。 */
export async function clearPluginSource(id: string): Promise<void> {
  const operation = writing.then(async () => {
    const set = await load()
    if (!set.has(id)) return
    const next = new Map(set)
    next.delete(id)
    await persist(next)
    set.delete(id)
  })
  // 当前卸载必须收到失败原因，下一次操作仍然可以重试。
  writing = operation.catch(() => {})
  await operation
}
