/**
 * pluginEnabledStore — 插件启用/禁用持久化
 * 职责：读写 ~/.eNest/plugins/disabled.json，维护禁用 id 集合；默认全部启用。
 * 为什么独立：启用状态属于插件元数据而非 SettingsStore，卸载/扫描时由
 *       PluginRegistry / PluginUninstaller 调用，避免与 settings.json 耦合。
 * 被 PluginRegistry（list/get/scan/setPluginEnabled）、PluginHost（open 拒绝）、
 * PluginUninstaller（清理）调用。
 * 关键依赖：pathsService、logService。
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppPaths } from '@main/paths/pathsService'
import { logWarn } from '@main/logs/logService'
import { writePluginMetadata } from './pluginStorageIO'

interface DisabledFile {
  disabled: string[]
}

/** 内存缓存；null 表示尚未从磁盘加载（此时视为全部启用） */
let cache: Set<string> | null = null

function disabledFilePath(): string {
  return join(getAppPaths().plugins, 'disabled.json')
}

async function load(): Promise<Set<string>> {
  if (cache) return cache
  const file = disabledFilePath()
  try {
    if (existsSync(file)) {
      const raw = await readFile(file, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<DisabledFile>
      const list = Array.isArray(parsed.disabled)
        ? parsed.disabled.filter((x): x is string => typeof x === 'string')
        : []
      cache = new Set(list)
      return cache
    }
  } catch (err) {
    logWarn('plugin-enabled', `load disabled.json failed: ${(err as Error).message}`)
  }
  cache = new Set()
  return cache
}

let writing = Promise.resolve()

/** 关闭插件和批量卸载可能同时更新同一文件。新快照写入成功后再发布到缓存。 */
async function setDisabled(id: string, disabled: boolean): Promise<void> {
  const set = await load()
  if (set.has(id) === disabled) return
  const next = new Set(set)
  if (disabled) next.add(id)
  else next.delete(id)
  const file = disabledFilePath()
  await mkdir(getAppPaths().plugins, { recursive: true })
  await writePluginMetadata(file, { disabled: [...next] })
  cache = next
}

/** 预热缓存（scan 启动时调用），返回禁用 id 快照 */
export async function loadDisabledIds(): Promise<Set<string>> {
  return load()
}

/**
 * 同步读缓存判断是否启用。
 * 未加载时视为启用（启动早期 open 很少发生；scan 会先 load）。
 */
export function isEnabledSync(id: string): boolean {
  return cache ? !cache.has(id) : true
}

/** 写入启用状态并落盘 */
export async function persistPluginEnabled(id: string, enabled: boolean): Promise<void> {
  const operation = writing.then(() => setDisabled(id, !enabled))
  writing = operation.catch(() => {})
  await operation
}

/** 卸载时清除该 id 的禁用记录（避免重装后仍被禁用） */
export function clearPluginDisabled(id: string): Promise<void> {
  return persistPluginEnabled(id, true)
}
