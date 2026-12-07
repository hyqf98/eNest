/**
 * pathsService — 应用数据根路径解析
 * 职责：统一解析宿主的数据路径；安装版支持 settings.general.dataRoot，隔离环境固定使用启动目录。
 * 被 SettingsStore / PluginRegistry / sqliteService / themePacks / migrate / 各 IPC handler 引用。
 * 关键依赖：node:path、node:os、@shared/shell/application。
 */
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { FIXED_DATA_ROOT_ERROR, getFixedDataRoot } from './dataProfile'
import { resolveLocalUserPath } from './userPath'
import { DATA_DIR_NAME, DATA_SUBDIR, DATABASE_FILE, PLUGINS_DIR, SETTINGS_FILE, THEMES_DIR } from '@shared/shell/application'
import type { AppPaths } from '@shared/types/appData'

/** 运行期数据根覆盖（来自 settings.general.dataRoot）；null 表示用默认 ~/.eNest */
let effectiveRoot: string | null = null
let pathsGeneration = 0
let activePathLeases = 0

export function retainAppPaths(): () => void {
  activePathLeases++
  let released = false
  return () => { if (!released) { released = true; activePathLeases-- } }
}

function resolveConfiguredRoot(root: string): string {
  const input = root.trim()
  // Older versions treated ~ literally. Keep an existing legacy directory reachable;
  // new edits are made absolute by SettingsStore before they get here.
  if (input.startsWith('~')) {
    const legacy = resolve(process.cwd(), input)
    if (existsSync(legacy)) return legacy
  }
  return resolveLocalUserPath(input, { baseDir: process.cwd() })
}

/** 安装版默认使用用户目录，隔离环境仅使用自己的固定根。 */
export function defaultDataRoot(): string {
  return getFixedDataRoot() ?? join(homedir(), DATA_DIR_NAME)
}

/** 设置 dataRoot 覆盖；传 null/空串恢复默认 */
export function setAppPathsRoot(root: string | null | undefined): void {
  const fixed = getFixedDataRoot()
  if (fixed !== undefined) {
    if (root && root !== fixed) throw new Error(FIXED_DATA_ROOT_ERROR)
    return
  }
  // Preserve the existing cwd base for legacy relative settings; never relocate them to home.
  const nextRoot = root && root.trim() ? resolveConfiguredRoot(root) : null
  if ((nextRoot ?? defaultDataRoot()) !== getAppPathsRoot()) {
    if (activePathLeases) throw new Error('插件文件操作进行中，请稍后再更改数据目录')
    pathsGeneration++
  }
  effectiveRoot = nextRoot
}

/** Async persistence must also reject an A -> B -> A data-root switch. */
export function getAppPathsGeneration(): number { return pathsGeneration }

/** 当前生效的数据根（不含 override 参数时） */
export function getAppPathsRoot(): string {
  return getFixedDataRoot() ?? effectiveRoot ?? defaultDataRoot()
}

/**
 * 解析完整 AppPaths。
 * @param overrideRoot 安装版可显式指定（例如引导锚点）；隔离环境始终优先使用固定根。
 */
export function getAppPaths(overrideRoot?: string): AppPaths {
  const fixed = getFixedDataRoot()
  const root = fixed ?? (overrideRoot && overrideRoot.trim()
    ? resolveConfiguredRoot(overrideRoot)
    : getAppPathsRoot())
  return {
    root,
    canChangeDataRoot: fixed === undefined,
    plugins: join(root, PLUGINS_DIR),
    data: join(root, DATA_SUBDIR),
    themes: join(root, THEMES_DIR),
    settings: join(root, SETTINGS_FILE),
    database: join(root, DATA_SUBDIR, DATABASE_FILE),
    logs: join(root, 'logs')
  }
}

/**
 * settings.json 固定在当前环境的默认根，不跟随安装版的目录迁移。
 * dataRoot 覆盖只影响 plugins/data/themes/database，避免设置自指迁移。
 */
export function getDefaultSettingsPath(): string {
  return join(defaultDataRoot(), SETTINGS_FILE)
}

/** 插件 storage.local 落盘目录：{root}/data/plugin-storage */
export function pluginStorageDir(): string {
  return join(getAppPaths().data, 'plugin-storage')
}

/** 单插件 storage 文件：{root}/data/plugin-storage/{pluginId}.json */
export function pluginStorageFile(pluginId: string): string {
  return join(pluginStorageDir(), `${pluginId}.json`)
}

/** mkdir -p 创建数据根及各级子目录 */
export function ensureAppDirs(paths: AppPaths = getAppPaths()): AppPaths {
  mkdirSync(paths.root, { recursive: true })
  mkdirSync(paths.plugins, { recursive: true })
  mkdirSync(paths.data, { recursive: true })
  mkdirSync(paths.themes, { recursive: true })
  return paths
}
