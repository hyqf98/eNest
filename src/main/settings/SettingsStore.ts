/**
 * SettingsStore — 全局设置持久化（统一数据库 enest.db）
 * 职责：设置全量（theme/general/plugins）落 {dataRoot}/data/enest.db 的 settings 表；
 *      默认路径的 settings.json 降级为「引导锚点」，只保存 general.dataRoot——
 *      因为数据库路径本身依赖 dataRoot，需要一个固定位置的指针在启动早期定位库文件。
 * 迁移：首次加载发现旧版全量 settings.json 时导入入库，并把文件重写为锚点。
 * 兜底：数据库不可用（backend=none）时回退旧版「整文件原子写」行为，设置绝不丢。
 * 被 index.ts 加载，被 shellHandlers / pluginHandlers 调用。
 * 关键依赖：kvStore（同库连接）、pathsService、sendShellEvent（主题变更推送）。
 */
import { isDeepStrictEqual } from 'node:util'
import { nativeTheme } from 'electron'
import type { GeneralSettings as SharedGeneralSettings } from '@shared/types/generalSettings'
import type { FileSearchPreferences } from '@shared/types/fileSearch'
import type { PluginLaunchConfig } from '@shared/types/plugin/presentation'
import type { PluginLaunchSettings } from '@shared/types/plugin/launchSettings'
import { normalizeMcpToolSwitch, normalizeMcpToolSwitchSettings } from '@shared/types/mcpToolSwitch'
import type { McpToolSwitch, McpToolSwitchSettings } from '@shared/types/mcpToolSwitch'
import { normalizeTrayOrder, normalizeTraySwitch, normalizeTraySwitchSettings } from '@shared/types/traySwitch'
import type { TraySwitch, TraySwitchSettings } from '@shared/types/traySwitch'
import type { ProfileSettings, UserProfile } from '@shared/types/accountProfile'
import type { QuickLauncherSettings } from '@shared/types/quickPreferences'
import type { ThemeMode, ThemeTokens } from '@shared/types/appearanceRegistration'
import { FIXED_DATA_ROOT_ERROR, getFixedDataRoot } from '@main/paths/dataProfile'
import { setAppPathsRoot } from '@main/paths/pathsService'
import { isLegacyFullSettings, readAnchorOrLegacy, readSettingsRow, writeAnchor, writeSettingsFile, writeSettingsRow } from '@main/settings/settingsPersistence'
import { resolveLocalUserPath } from '@main/paths/userPath'
import { kvStore } from '@main/db/sqliteService'
import { sendShellEvent } from '@main/window/createShellWindow'
import { isPluginSettingKey } from '@shared/plugin/settingsKeys'
import type { PluginShortcutBinding } from '@shared/types/shortcuts'
import { DEFAULT_PLUGIN_MEMORY_MONITOR, normalizePluginMemoryMonitor } from '@shared/types/pluginMemory'
import { DEFAULT_LOGGING_SETTINGS, LOG_VISIBLE_LINES_MAX, LOG_VISIBLE_LINES_MIN, normalizeLoggingSettings } from '@shared/types/logging'
import { DEFAULT_PERFORMANCE_SETTINGS, normalizePerformanceSettings, type PerformanceSettings } from '@shared/types/performance'
import { emptyOpenWithRoutes, validOpenWithValue, type OpenWithRoutes } from '@shared/types/openWith'
import type { AppearanceSettings, LegacyAppearanceBackup } from '@shared/types/appearance'
import { DEFAULT_ANIMATION_LEVEL, resolveAnimationLevel } from '@shared/theme/animationLevel'
import { migrateAppearanceSettings, THEME_PROFILE_LEGACY, themeProfileKey } from '@shared/theme/appearance'
import { migratePluginShortcuts } from './pluginShortcutMigration'

/** 通用设置：以 shared 契约为准，保留历史 openAtLogin 扩展字段 */
export type GeneralSettings = SharedGeneralSettings & {
  /** 历史遗留字段：从未接线，仅在 setAll 归一并迁移到 launchAtLogin */
  openAtLogin?: boolean
  [key: string]: unknown
}

/** 平台默认呼出快捷键；多条任一成功即启用。A/B 预设都要有默认值便于设置页展示 */
export function defaultQuickHotkeys(_platform: NodeJS.Platform = process.platform): string[] {
  return ['Alt+Space', 'Control+Space']
}

/** 小窗口呼出键默认关闭：全局热键是用户主动开启的能力，新装不抢占 Alt+Space / Ctrl+Space。 */
export function defaultQuickLauncher(): QuickLauncherSettings {
  return { enabled: false, hotkeys: defaultQuickHotkeys() }
}

export interface SettingsData {
  theme: ThemeTokens
  appearance?: AppearanceSettings
  general: GeneralSettings
  plugins: Record<string, Record<string, unknown>>
  /** 每插件 Quick 搜索偏好（启动方式/触发词）；键 = pluginId */
  pluginLaunch: PluginLaunchSettings
  /** 每插件 MCP 工具开关；键 = pluginId。存「被关掉」的，缺省即暴露。 */
  mcpToolSwitches: McpToolSwitchSettings
  /** 每插件托盘贡献开关与卡片排序；键 = pluginId。存「被关掉」的，缺省即显示。 */
  traySwitches: TraySwitchSettings
  /** 面板内所有插件的混排顺序，旧版仅有各插件内部的顺序。 */
  trayCardOrder: string[]
  pluginShortcuts: PluginShortcutBinding[]
  /** 个人资料段（GitHub OAuth 配置 + 已连接账号；token 不在此处） */
  profile: ProfileSettings
  /** 「打开方式」路由表（类型/scheme → pluginId）；只由主进程写。 */
  openWith: OpenWithRoutes
}

const DEFAULTS: SettingsData = {
  theme: { mode: 'light', overrides: {} },
  general: {
    locale: 'zh-CN',
    hardwareAcceleration: true,
    closeBehavior: 'minimize-tray',
    notifyPosition: 'center',
    dropletEnabled: false,
    launchAtLogin: false,
    pluginMemoryMonitor: { ...DEFAULT_PLUGIN_MEMORY_MONITOR },
    logging: { ...DEFAULT_LOGGING_SETTINGS },
    performance: { ...DEFAULT_PERFORMANCE_SETTINGS },
    tabStyle: 'classic',
    animationLevel: DEFAULT_ANIMATION_LEVEL,
    fontFamily: '',
    fontFamilyEn: '',
    fontSizeScale: 1,
    customFonts: [],
    sessionTabs: [],
    sessionActivePluginId: '',
    proxy: { type: 'system' },
    quickLauncher: defaultQuickLauncher(),
    splashBackground: { type: 'brand', opacity: 0.55 }
  },
  plugins: {},
  pluginLaunch: {},
  mcpToolSwitches: {},
  traySwitches: {},
  trayCardOrder: [],
  pluginShortcuts: [],
  profile: {},
  openWith: emptyOpenWithRoutes()
}

function appearanceInputs(data: SettingsData): unknown[] {
  const { fontFamily, fontFamilyEn, fontSizeScale, animationLevel, splashBackground, tabStyle, customFonts, dataRoot } = data.general
  return [data.appearance, data.theme, fontFamily, fontFamilyEn, fontSizeScale, animationLevel, splashBackground, tabStyle, customFonts, dataRoot]
}

/** 旧设置仅保留开关与已选目录的偏好。目录范围由文件检索服务在使用前复核。 */
function normalizeFileSearch(value: FileSearchPreferences): FileSearchPreferences {
  return {
    enabled: value?.enabled === true,
    paused: value?.paused === true,
    roots: Array.isArray(value?.roots) ? value.roots.filter(root => typeof root === 'string') : []
  }
}

/** 路由表结构校验：只保留 `ext`/`scheme` 两桶的 string→string，限制规模 */
function normalizeOpenWithRoutes(raw: unknown): OpenWithRoutes {
  const out = emptyOpenWithRoutes()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const kind of ['ext', 'scheme'] as const) {
    const bag = (raw as Record<string, unknown>)[kind]
    if (!bag || typeof bag !== 'object' || Array.isArray(bag)) continue
    for (const [value, pluginId] of Object.entries(bag as Record<string, unknown>)) {
      if (!validOpenWithValue(kind, value) || typeof pluginId !== 'string' || !pluginId.trim()) continue
      if (Object.keys(out[kind]).length >= 256) break
      out[kind][value] = pluginId
    }
  }
  // 已关闭的清单声明项：pluginId → 声明项 id；空列表的整体丢弃（等同全部启用）
  const disabled = (raw as Record<string, unknown>).disabled
  if (disabled && typeof disabled === 'object' && !Array.isArray(disabled)) {
    for (const [pluginId, ids] of Object.entries(disabled as Record<string, unknown>)) {
      if (!pluginId.trim() || !Array.isArray(ids)) continue
      const list = Array.from(new Set(ids.filter((id): id is string => typeof id === 'string' && !!id && id.length <= 64)))
      if (list.length) out.disabled[pluginId] = list
    }
  }
  return out
}

function validateBackgroundEffectSelection(value: unknown): void {
  if (value !== undefined && (typeof value !== 'string' || value.length > 1024
    || !value.trim() || /[\u0000-\u001f\u007f]/.test(value))) {
    throw new Error('invalid background effect')
  }
}

export class SettingsStore {
  private data: SettingsData = structuredClone(DEFAULTS)
  private loaded = false
  private pluginLaunchRevision = 0
  private appearanceInputRevision = 0
  private pluginSettingListeners = new Set<(pluginId: string, key: string) => void>()
  /** 库不可用时的文件回退模式（保持旧行为：全量写 settings.json） */
  private fileFallback = false
  /** 防抖持久化句柄；写路径统一 schedulePersist()，退出前 flushNow() 兜底 */
  private persistTimer: NodeJS.Timeout | null = null
  private static PERSIST_DEBOUNCE_MS = 200

  /**
   * 启动加载：
   * 1) 读锚点/旧版文件 → 用 dataRoot 定位并初始化统一库；
   * 2) 优先读库内 settings 行；库为空且旧文件是全量 → 首次迁移入库并把文件降级为锚点；
   * 3) dataRoot 以最终数据为准再校正一次路径。
   */
  async load(): Promise<void> {
    const raw = readAnchorOrLegacy()
    const legacyFull = isLegacyFullSettings(raw)
    const legacyRoot = getFixedDataRoot() === undefined ? (raw?.general?.dataRoot as string | undefined) ?? null : null

    // 1) 用锚点（或旧文件）里的 dataRoot 先定位数据库
    setAppPathsRoot(legacyRoot)
    await kvStore.initDatabase()

    // 2) 库内行优先；首次迁移旧全量文件
    let stored: Partial<SettingsData> | null = readSettingsRow()
    if (!stored && legacyFull && raw) {
      stored = raw
      if (writeSettingsRow(this.mergeDefaults(raw))) {
        // 入库成功后把旧文件降级为锚点，避免下次重复导入
        writeAnchor(legacyRoot)
      }
    }
    this.data = this.mergeDefaults(stored)
    this.loaded = true
    this.pluginLaunchRevision++

    // 3) 最终 dataRoot 校正（库内值可能与锚点不同步）
    setAppPathsRoot((this.data.general.dataRoot as string | undefined) ?? null)

    // 库不可用：回退全量文件模式（保持可用性优先）
    this.fileFallback = kvStore.getBackend() !== 'sqlite'
    if (this.fileFallback && legacyFull && raw) {
      // 库不可用时继续沿用旧文件内容
      this.data = this.mergeDefaults(raw)
    }
    this.appearanceInputRevision++
    // 启动时一并清除已迁移的快捷键和废弃的文件检索配置。
    const previous = this.fileFallback ? raw : stored
    if (!isDeepStrictEqual(previous?.general?.fileSearch, this.data.general.fileSearch) ||
      Object.values(previous?.pluginLaunch ?? {}).some(config => config && Object.hasOwn(config, 'hotkey'))) this.flushNow()
  }

  /** 合并默认值与存量数据（浅合并，theme.overrides 单独保底） */
  private mergeDefaults(raw: Partial<SettingsData> | null): SettingsData {
    raw ??= {}
    const migrated = migratePluginShortcuts(raw.pluginLaunch, raw.pluginShortcuts)
    const migratedAppearance = migrateAppearanceSettings(raw.appearance, {
      theme: raw.theme ?? structuredClone(DEFAULTS.theme),
      general: this.legacyAppearanceGeneral(raw.general ?? {})
    })
    const general = { ...DEFAULTS.general, ...raw.general }
    if (getFixedDataRoot() !== undefined) delete general.dataRoot
    Reflect.deleteProperty(general, 'themeSetupComplete')
    if (general.fileSearch !== undefined) general.fileSearch = normalizeFileSearch(general.fileSearch)
    general.performance = normalizePerformanceSettings(general.performance as Partial<PerformanceSettings> | undefined)
    return {
      theme: { ...DEFAULTS.theme, ...raw.theme, overrides: raw.theme?.overrides ?? {} },
      appearance: migratedAppearance,
      general,
      plugins: { ...raw.plugins },
      pluginLaunch: migrated.pluginLaunch,
      mcpToolSwitches: normalizeMcpToolSwitchSettings(raw.mcpToolSwitches),
      traySwitches: normalizeTraySwitchSettings(raw.traySwitches),
      trayCardOrder: normalizeTrayOrder(raw.trayCardOrder),
      pluginShortcuts: migrated.pluginShortcuts,
      profile: { ...DEFAULTS.profile, ...raw.profile },
      openWith: normalizeOpenWithRoutes(raw.openWith)
    }
  }

  private ensureLoaded(): void {
    if (!this.loaded) this.data = structuredClone(DEFAULTS)
  }

  getAll(): SettingsData {
    this.ensureLoaded()
    return structuredClone(this.data)
  }

  getPluginMemoryMonitorSettings() {
    this.ensureLoaded()
    return normalizePluginMemoryMonitor(this.data.general.pluginMemoryMonitor)
  }

  getLoggingSettings() {
    this.ensureLoaded()
    return normalizeLoggingSettings(this.data.general.logging)
  }

  /** 性能页的偏好：海浪帧率、采样间隔 */
  getPerformanceSettings() {
    this.ensureLoaded()
    return normalizePerformanceSettings(this.data.general.performance as PerformanceSettings | undefined)
  }

  getHardwareAccelerationPreference(): boolean {
    this.ensureLoaded()
    return this.data.general.hardwareAcceleration !== false
  }

  getLocale(): GeneralSettings['locale'] {
    this.ensureLoaded()
    return this.data.general.locale
  }

  /** 通知分发和进度更新频繁读取此开关，避免连带复制整个通用设置。 */
  isDropletEnabled(): boolean {
    this.ensureLoaded()
    return this.data.general.dropletEnabled === true
  }

  getGeneralPreferences() {
    this.ensureLoaded()
    const { locale, dataRoot, closeBehavior, notifyPosition, dropletEnabled, proxy, logging, pluginMemoryMonitor, launchAtLogin, performance } = this.data.general
    return structuredClone({ locale, dataRoot, closeBehavior, notifyPosition, dropletEnabled, proxy, logging, pluginMemoryMonitor, launchAtLogin, performance: normalizePerformanceSettings(performance as PerformanceSettings | undefined) })
  }

  getStoredPluginSettings(): SettingsData['plugins'] {
    this.ensureLoaded()
    return structuredClone(this.data.plugins)
  }

  getLegacyAnimationLevel() {
    this.ensureLoaded()
    return resolveAnimationLevel(this.data.general.animationLevel)
  }

  getQuickLauncherSettings(): QuickLauncherSettings {
    this.ensureLoaded()
    return structuredClone(this.data.general.quickLauncher ?? defaultQuickLauncher())
  }

  getFileSearchSettings(): GeneralSettings['fileSearch'] {
    this.ensureLoaded()
    return structuredClone(this.data.general.fileSearch)
  }

  /** Small appearance snapshot for native plugin documents; excludes history and window state. */
  getPluginAppearance() {
    this.ensureLoaded()
    const { fontFamily, fontFamilyEn, fontSizeScale, animationLevel, customFonts } = this.data.general
    return { fontFamily, fontFamilyEn, fontSizeScale, animationLevel: resolveAnimationLevel(animationLevel), customFonts: structuredClone(customFonts ?? []) }
  }

  getPluginLaunchRevision(): number { return this.pluginLaunchRevision }

  getAppearanceInputRevision(): number { return this.appearanceInputRevision }

  getProfileUser(): UserProfile | null {
    this.ensureLoaded()
    const user = this.data.profile?.user
    return user && typeof user.login === 'string' ? { ...user } : null
  }

  /** 写入/清除已连接账号（githubAuthService 专用；事件由服务侧发布） */
  setProfileUser(user: UserProfile | null): void {
    this.ensureLoaded()
    const profile = { ...this.data.profile }
    if (user) profile.user = user
    else delete profile.user
    this.commitSettings({ ...this.data, profile })
  }

  getPluginLaunchSettings(): PluginLaunchSettings {
    this.ensureLoaded()
    return structuredClone(this.data.pluginLaunch ?? {})
  }

  getPluginLaunchConfig(id: string): PluginLaunchConfig | undefined {
    this.ensureLoaded()
    return structuredClone(this.data.pluginLaunch?.[id])
  }

  getPluginShortcuts(): PluginShortcutBinding[] {
    this.ensureLoaded()
    return structuredClone(this.data.pluginShortcuts)
  }

  /** Shortcut service only: generic settings updates cannot change native registrations. */
  setPluginShortcuts(bindings: PluginShortcutBinding[]): void {
    this.ensureLoaded()
    this.commitSettings({ ...this.data, pluginShortcuts: structuredClone(bindings) })
  }

  /** Quick's native key and saved selection must commit as one user operation. */
  setQuickHotkeys(config: { enabled: boolean; hotkeys: string[]; activeHotkey: string; forcedHotkeys?: string[] }): void {
    this.ensureLoaded()
    this.commitSettings({ ...this.data, general: {
      ...this.data.general,
      quickLauncher: { ...this.data.general.quickLauncher, ...structuredClone(config) }
    } })
  }

  /** Confirmed shortcut replacement persists both owners in the same durable write. */
  setShortcutConfiguration(bindings: PluginShortcutBinding[], quick?: { enabled: boolean; hotkeys: string[]; activeHotkey: string; forcedHotkeys?: string[] }): void {
    this.ensureLoaded()
    this.commitSettings({ ...this.data, pluginShortcuts: structuredClone(bindings),
      ...(quick ? { general: { ...this.data.general,
        quickLauncher: { ...this.data.general.quickLauncher, ...structuredClone(quick) }
      } } : {}) })
  }

  private commitSettings(next: SettingsData): void {
    // Save acknowledgements and the persisted configuration form one user operation.
    // Do not acknowledge a save that a deferred writer could silently lose.
    if (this.fileFallback) {
      writeSettingsFile(next)
    } else if (!writeSettingsRow(next)) {
      // Falling back to the anchor here would be misleading: the next boot gives
      // an existing database row priority over that file. Keep the old configuration.
      throw new Error('设置写入失败，已保留原配置；请检查数据目录是否可写')
    }
    if (!isDeepStrictEqual(appearanceInputs(this.data), appearanceInputs(next))) this.appearanceInputRevision++
    this.data = next
    if (this.persistTimer) { clearTimeout(this.persistTimer); this.persistTimer = null }
  }

  getTheme(): ThemeTokens {
    this.ensureLoaded()
    return structuredClone(this.data.theme)
  }

  private legacyAppearanceGeneral(general: Partial<GeneralSettings>): LegacyAppearanceBackup['general'] {
    const { fontFamily, fontFamilyEn, fontSizeScale, animationLevel, splashBackground, tabStyle } = general
    return structuredClone({ fontFamily, fontFamilyEn, fontSizeScale, animationLevel, splashBackground, tabStyle })
  }

  /** Keep V1 fields current without overriding the migrated V2 mode authority. */
  getAppearanceSettings(): AppearanceSettings {
    this.ensureLoaded()
    const legacy = { theme: this.getTheme(), general: this.legacyAppearanceGeneral(this.data.general) }
    const settings = migrateAppearanceSettings(this.data.appearance, legacy)
    settings.legacy = legacy
    return settings
  }

  /** No success state or revision is exposed before the durable write succeeds. */
  commitAppearanceSettings(appearance: AppearanceSettings): void {
    this.ensureLoaded()
    const next = { ...this.data, appearance: structuredClone(appearance) }
    this.commitSettings(next)
  }

  /** Revoke a font and its exact selections in one durable write; keep all other profiles. */
  commitAppearanceFontRemoval(fontId: string, family: string, fontFields: Record<string, string[]>): void {
    this.ensureLoaded()
    const matches = (value: unknown): value is string => typeof value === 'string' && value.split(',')
      .some(part => part.trim().replace(/^(["'])(.*)\1$/, '$2') === family)
    const fonts = this.data.general.customFonts ?? []
    if (!family || !fonts.some(font => font.id === fontId && font.family === family)) throw new Error('Font library changed; refresh before editing')
    const appearance = structuredClone(this.getAppearanceSettings())
    for (const [profileKey, profile] of Object.entries(appearance.profiles)) {
      for (const key of fontFields[profileKey] ?? []) if (matches(profile.values[key])) delete profile.values[key]
    }
    const general = { ...this.data.general, customFonts: fonts.filter(font => font.id !== fontId) }
    if (matches(general.fontFamily)) general.fontFamily = ''
    if (matches(general.fontFamilyEn)) general.fontFamilyEn = ''
    appearance.revision++
    appearance.legacy = { ...appearance.legacy, general: this.legacyAppearanceGeneral(general) }
    this.commitSettings({ ...this.data, general, appearance })
    sendShellEvent({ type: 'settings-changed', generalKeys: ['customFonts', 'fontFamily', 'fontFamilyEn'] })
  }

  commitFileSearch(fileSearch: FileSearchPreferences): void {
    this.ensureLoaded()
    this.commitSettings({ ...this.data, general: { ...this.data.general, fileSearch: normalizeFileSearch(fileSearch) } })
    sendShellEvent({ type: 'settings-changed', generalKeys: ['fileSearch'] })
  }

  /** Host-only: where the last successful file pick started from. Never exposed for themes or plugins to write. */
  getPickerDirectory(): string | undefined {
    this.ensureLoaded()
    const value = this.data.general.lastPickerDirectory
    return typeof value === 'string' && value ? value : undefined
  }

  commitPickerDirectory(directory: string): void {
    if (typeof directory !== 'string' || !directory) return
    this.ensureLoaded()
    // No change event: nothing displays this value, and every pick would otherwise refresh settings.
    this.commitSettings({ ...this.data, general: { ...this.data.general, lastPickerDirectory: directory } })
  }

  /** The workspace receives descriptors, not permission to replace a settings bag. */
  commitGeneralPreferences(patch: Partial<Pick<GeneralSettings, 'locale' | 'hardwareAcceleration' | 'closeBehavior' | 'notifyPosition' | 'dropletEnabled'>>): void {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
      ![null, Object.prototype].includes(Object.getPrototypeOf(patch))) throw new Error('Invalid general preferences')
    const descriptors = Object.getOwnPropertyDescriptors(patch)
    const allowed = new Set(['locale', 'hardwareAcceleration', 'closeBehavior', 'notifyPosition', 'dropletEnabled'])
    for (const key of Reflect.ownKeys(patch)) {
      if (typeof key !== 'string' || !allowed.has(key) || !('value' in descriptors[key])) throw new Error('Invalid general preference key')
      const value: unknown = descriptors[key].value
      if (key === 'locale' ? value !== 'zh-CN' && value !== 'en-US'
        : key === 'hardwareAcceleration' || key === 'dropletEnabled' ? typeof value !== 'boolean'
          : key === 'closeBehavior' ? value !== 'quit' && value !== 'minimize-tray'
            : value !== 'center' && value !== 'bottom-right') throw new Error('Invalid general preference value')
    }
    if (!Object.keys(patch).length) return
    this.ensureLoaded()
    const next = { ...this.data, general: { ...this.data.general, ...patch } }
    this.commitSettings(next)
    sendShellEvent({ type: 'settings-changed', generalKeys: Object.keys(patch) })
  }

  /** 更新主题 mode / overrides / packId / background，持久化后推送 theme-changed */
  async setTheme(theme: Partial<ThemeTokens>): Promise<ThemeTokens> {
    validateBackgroundEffectSelection(theme.backgroundEffect)
    if (theme.mode !== undefined && !['light', 'dark', 'system'].includes(theme.mode)) {
      throw new Error('invalid theme mode')
    }
    if (theme.backgroundSource !== undefined && theme.backgroundSource !== 'user' && theme.backgroundSource !== 'pack') {
      throw new Error('invalid background source')
    }
    this.ensureLoaded()
    const appearance = this.getAppearanceSettings()
    const nextTheme = structuredClone(this.data.theme)
    if (theme.mode) {
      nextTheme.mode = theme.mode as ThemeMode
      appearance.mode = nextTheme.mode
    }
    if (theme.overrides) {
      const ov = theme.overrides as Record<string, Record<string, string> | undefined>
      const legacyProfile = appearance.profiles[themeProfileKey(THEME_PROFILE_LEGACY)]
      for (const key of ['light', 'dark'] as const) {
        if (ov[key]) {
          nextTheme.overrides[key] = structuredClone(ov[key])
          legacyProfile.colors[key] = structuredClone(ov[key])
        }
      }
      // system 模式：preload 把 overrides 写在 system 键，这里按 nativeTheme 落到 light/dark
      if (ov.system) {
        const resolved: 'light' | 'dark' = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
        nextTheme.overrides[resolved] = structuredClone(ov.system)
        legacyProfile.colors[resolved] = structuredClone(ov.system)
      }
    }
    // 用 `in` 判断：显式传 undefined/null 可清除 packId / background（取消主题包/背景）
    if ('packId' in theme) nextTheme.packId = theme.packId
    if ('backgroundSource' in theme) nextTheme.backgroundSource = theme.backgroundSource
    if ('backgroundEffect' in theme) nextTheme.backgroundEffect = theme.backgroundEffect
    if (nextTheme.backgroundSource === 'pack') delete nextTheme.background
    else if ('background' in theme) nextTheme.background = structuredClone(theme.background)
    appearance.legacy = { ...appearance.legacy, theme: structuredClone(nextTheme) }
    this.commitSettings({ ...this.data, theme: nextTheme, appearance })
    sendShellEvent({ type: 'theme-changed', mode: this.data.theme.mode })
    return this.getTheme()
  }

  /** 浅合并更新 theme/general/plugins 并持久化；dataRoot 变更即时生效 */
  async setAll(partial: Partial<Omit<SettingsData, 'general'>> & { general?: Partial<GeneralSettings> }): Promise<SettingsData> {
    // openWith 路由表主进程独占（renderer 写入一律剥离；写入走 openWith:* 通道）
    if ('openWith' in partial) {
      const { openWith: _openWith, ...rest } = partial
      partial = rest
    }
    validateBackgroundEffectSelection(partial.theme?.backgroundEffect)
    if (partial.general && Object.hasOwn(partial.general, 'pluginMemoryMonitor')) {
      const value = partial.general.pluginMemoryMonitor
      if (!value || typeof value !== 'object' || Array.isArray(value)
        || typeof value.enabled !== 'boolean' || typeof value.alertsEnabled !== 'boolean'
        || !Number.isInteger(value.warningThresholdMiB) || value.warningThresholdMiB < 128 || value.warningThresholdMiB > 8192) {
        throw new Error('invalid plugin memory monitor preferences')
      }
      partial = { ...partial, general: { ...partial.general, pluginMemoryMonitor: normalizePluginMemoryMonitor(value) } }
    }
    if (partial.general && Object.hasOwn(partial.general, 'logging')) {
      // 保留天数只接受给定档位；行数接受 1–5000 的任意整数（用户可以手填），
      // 越界值直接报错，不悄悄改成边界值。
      const value = partial.general.logging
      const invalidShape = !value || typeof value !== 'object' || Array.isArray(value)
      if (invalidShape) throw new Error('invalid logging preferences')
      const normalized = normalizeLoggingSettings(value)
      const lines = (value as { visibleLines?: unknown }).visibleLines
      const linesValid = typeof lines === 'number' && Number.isInteger(lines)
        && lines >= LOG_VISIBLE_LINES_MIN && lines <= LOG_VISIBLE_LINES_MAX
      if (normalized.retentionDays !== (value as { retentionDays?: number }).retentionDays || !linesValid) {
        throw new Error('invalid logging preferences')
      }
      partial = { ...partial, general: { ...partial.general, logging: normalized } }
    }
    if (partial.general && 'dataRoot' in partial.general) {
      if (getFixedDataRoot() !== undefined) throw new Error(FIXED_DATA_ROOT_ERROR)
      const root = partial.general.dataRoot
      if (root != null && typeof root !== 'string') throw new Error('数据目录必须是本地路径')
      // Normalize before mutating settings, and persist an absolute path for future launches.
      partial = { ...partial, general: { ...partial.general,
        dataRoot: root?.trim() ? resolveLocalUserPath(root.trim(), { baseDir: process.cwd() }) : undefined
      } }
    }
    // 开机自启偏好：布尔归一 + 历史 openAtLogin 字段并入（历史字段从未接线，仅作迁移源）
    if (partial.general && ('launchAtLogin' in partial.general || 'openAtLogin' in partial.general)) {
      const { launchAtLogin, openAtLogin, ...rest } = partial.general
      const value = typeof launchAtLogin === 'boolean' ? launchAtLogin
        : typeof openAtLogin === 'boolean' ? openAtLogin : undefined
      if (value === undefined) throw new Error('invalid launch-at-login preference')
      partial = { ...partial, general: { ...rest, launchAtLogin: value } }
    }
    // 水滴屏开关只接受布尔；其他类型直接报错，不悄悄当成开或关。
    if (partial.general && 'dropletEnabled' in partial.general && typeof partial.general.dropletEnabled !== 'boolean') {
      throw new Error('invalid dropletEnabled preference')
    }
    this.ensureLoaded()
    const previousAppearance = appearanceInputs(this.data)
    const next = this.data
    const prevRoot = this.data.general.dataRoot as string | undefined
    if (partial.general && 'dataRoot' in partial.general) setAppPathsRoot(partial.general.dataRoot ?? null)
    if (partial.theme) next.theme = { ...next.theme, ...partial.theme }
    if (partial.general) {
      next.general = { ...next.general, ...partial.general }
      if (partial.general.fileSearch !== undefined) next.general.fileSearch = normalizeFileSearch(partial.general.fileSearch)
      Reflect.deleteProperty(next.general, 'themeSetupComplete')
    }
    // plugins 按插件 id 合并 bag，避免整包覆盖丢失未提交的键
    if (partial.plugins) {
      for (const [id, bag] of Object.entries(partial.plugins)) {
        next.plugins[id] = { ...(next.plugins[id] ?? {}), ...(bag ?? {}) }
      }
    }
    // pluginLaunch 按插件 id 合并（null = 删除该插件配置）
    if (partial.pluginLaunch) {
      for (const [id, cfg] of Object.entries(partial.pluginLaunch)) {
        if (cfg === null) delete next.pluginLaunch[id]
        else {
          const { hotkey: _legacyHotkey, ...preferences } = cfg
          next.pluginLaunch[id] = { ...(next.pluginLaunch[id] ?? {}), ...preferences }
        }
      }
    }
    // profile 浅合并（githubClientId 等；user 字段由 githubAuthService 经 setProfileUser 管理）
    if (partial.profile) {
      const { user: _incomingUser, ...rest } = partial.profile
      next.profile = { ...next.profile, ...rest, user: next.profile.user }
    }
    if (!isDeepStrictEqual(previousAppearance, appearanceInputs(next))) this.appearanceInputRevision++
    this.schedulePersist()
    if (partial.pluginLaunch) this.pluginLaunchRevision++
    // dataRoot 变更：锚点立即更新。数据本体的搬迁由 dataRootMigration 负责（暂停插件 → 复制整个数据根 →
    // 切换），这里不再单独预写设置行：那条路径在恢复默认目录时会漏，且与完整迁移互相覆盖。
    const nextRoot = this.data.general.dataRoot as string | undefined
    if (nextRoot !== prevRoot && !this.fileFallback) writeAnchor(nextRoot)
    if (partial.theme) sendShellEvent({ type: 'theme-changed', mode: this.data.theme.mode })
    const generalKeys = Object.keys(partial.general ?? {})
    if (generalKeys.length) sendShellEvent({ type: 'settings-changed', generalKeys })
    return this.getAll()
  }

  getPluginSettings(pluginId: string, key?: string): Record<string, unknown> {
    this.ensureLoaded()
    const settings = this.data.plugins[pluginId] ?? {}
    // 按键读取保留「未保存」和「已保存空值」的区别，只复制本次允许返回的数据。
    if (key !== undefined) {
      return isPluginSettingKey(key) && Object.hasOwn(settings, key) ? { [key]: structuredClone(settings[key]) } : {}
    }
    return structuredClone(Object.fromEntries(
      Object.entries(settings).filter(([name]) => isPluginSettingKey(name))
    ))
  }

  onPluginSettingChanged(listener: (pluginId: string, key: string) => void): () => void {
    this.pluginSettingListeners.add(listener)
    return () => { this.pluginSettingListeners.delete(listener) }
  }

  /** Commit before publishing the value; a failed write keeps the last confirmed settings. */
  async setPluginSetting(pluginId: string, key: string, value: unknown): Promise<void> {
    if (!isPluginSettingKey(key)) throw new Error('reserved plugin settings key')
    this.ensureLoaded()
    const plugins = { ...this.data.plugins, [pluginId]: {
      ...this.data.plugins[pluginId], [key]: structuredClone(value)
    } }
    this.commitSettings({ ...this.data, plugins })
    for (const listener of this.pluginSettingListeners) { try { listener(pluginId, key) } catch { /* A subscriber cannot revoke a committed setting. */ } }
  }

  /** 持久化成功后才确认重置。工具禁用策略跟随安装记录，重置插件数据时继续生效。 */
  async removePluginSettings(pluginId: string, uninstall = false): Promise<void> {
    this.ensureLoaded()
    const trayCardOrder = this.data.trayCardOrder.filter(key => !key.startsWith(pluginId + ':'))
    if (!Object.hasOwn(this.data.plugins, pluginId) && !Object.hasOwn(this.data.traySwitches, pluginId)
      && !(uninstall && Object.hasOwn(this.data.mcpToolSwitches, pluginId))
      && trayCardOrder.length === this.data.trayCardOrder.length) return
    const plugins = { ...this.data.plugins }, traySwitches = { ...this.data.traySwitches }
    const mcpToolSwitches = { ...this.data.mcpToolSwitches }
    delete plugins[pluginId]
    delete traySwitches[pluginId]
    if (uninstall) delete mcpToolSwitches[pluginId]
    this.commitSettings({ ...this.data, plugins, traySwitches, trayCardOrder, mcpToolSwitches })
  }

  // —— 「打开方式」路由表（主进程独占；renderer 只读投影）——

  getOpenWithRoutes(): OpenWithRoutes {
    this.ensureLoaded()
    return structuredClone(this.data.openWith)
  }

  /** 写入一条路由（同键覆盖） */
  async setOpenWithRoute(kind: 'ext' | 'scheme', value: string, pluginId: string): Promise<OpenWithRoutes> {
    this.ensureLoaded()
    if (!validOpenWithValue(kind, value) || !pluginId) throw new Error('invalid openWith route')
    if (!Object.hasOwn(this.data.openWith[kind], value) && Object.keys(this.data.openWith[kind]).length >= 256) throw new Error('已达到打开方式数量上限')
    this.data.openWith[kind][value] = pluginId
    this.schedulePersist()
    return this.getOpenWithRoutes()
  }

  /** 移除一条路由（幂等） */
  async clearOpenWithRoute(kind: 'ext' | 'scheme', value: string): Promise<OpenWithRoutes> {
    this.ensureLoaded()
    if (Object.hasOwn(this.data.openWith[kind], value)) {
      delete this.data.openWith[kind][value]
      this.schedulePersist()
    }
    return this.getOpenWithRoutes()
  }

  /** 卸载/禁用插件：清掉指向它的全部路由与声明项开关 */
  async removeOpenWithRoutesForPlugin(pluginId: string): Promise<void> {
    this.ensureLoaded()
    const openWith = this.getOpenWithRoutes()
    let changed = false
    for (const kind of ['ext', 'scheme'] as const) {
      for (const [value, target] of Object.entries(openWith[kind])) {
        if (target === pluginId) {
          delete openWith[kind][value]
          changed = true
        }
      }
    }
    if (Object.hasOwn(openWith.disabled, pluginId)) {
      delete openWith.disabled[pluginId]
      changed = true
    }
    if (changed) this.commitSettings({ ...this.data, openWith })
  }

  /** 设置页开关：启用/停用某插件的清单声明项。只影响该插件自己的声明，不触碰路由与系统默认 */
  async setOpenWithEntryEnabled(pluginId: string, entryId: string, enabled: boolean): Promise<OpenWithRoutes> {
    this.ensureLoaded()
    if (!pluginId.trim() || !entryId || entryId.length > 64) throw new Error('invalid openWith entry')
    const current = this.data.openWith.disabled[pluginId] ?? []
    const next = enabled ? current.filter(id => id !== entryId) : Array.from(new Set([...current, entryId]))
    if (next.length) this.data.openWith.disabled[pluginId] = next
    else delete this.data.openWith.disabled[pluginId]
    this.schedulePersist()
    return this.getOpenWithRoutes()
  }

  // —— 「打开方式」路由表（主进程独占；renderer 只读投影）——
  async setPluginLaunch(
    pluginId: string,
    config: PluginLaunchConfig | null
  ): Promise<void> {
    this.ensureLoaded()
    if (config === null) {
      const pluginLaunch = { ...this.data.pluginLaunch }
      delete pluginLaunch[pluginId]
      this.commitSettings({ ...this.data, pluginLaunch })
    } else {
      const { hotkey: _legacyHotkey, ...preferences } = config
      this.data.pluginLaunch[pluginId] = preferences
      this.schedulePersist()
    }
    this.pluginLaunchRevision++
  }

  getTraySwitches(): TraySwitchSettings {
    this.ensureLoaded()
    return structuredClone(this.data.traySwitches ?? {})
  }

  getTrayCardOrder(): string[] {
    this.ensureLoaded()
    return [...this.data.trayCardOrder]
  }

  /** 唯一写入点。写盘成功才应答，拖拽与设置页更新共用同一份顺序。 */
  commitTrayCardOrder(order: string[]): void {
    this.ensureLoaded()
    this.commitSettings({ ...this.data, trayCardOrder: normalizeTrayOrder(order) })
  }

  /**
   * 写入单插件托盘开关；null = 删除该插件条目（恢复全部显示）。
   * 空对象也一并删掉，避免设置里攒一堆 `{}`。
   */
  async setTraySwitch(pluginId: string, config: TraySwitch | null): Promise<void> {
    this.ensureLoaded()
    if (!this.data.traySwitches) this.data.traySwitches = {}
    const normalized = config ? normalizeTraySwitch(config) : null
    if (!normalized || (!normalized.disabled && !normalized.disabledItems?.length && !normalized.cardOrder?.length)) {
      delete this.data.traySwitches[pluginId]
    } else {
      this.data.traySwitches[pluginId] = normalized
    }
    this.schedulePersist()
  }

  getMcpToolSwitches(): McpToolSwitchSettings {
    this.ensureLoaded()
    return structuredClone(this.data.mcpToolSwitches ?? {})
  }

  /**
   * 写入单插件 MCP 工具开关；null = 删除该插件条目（恢复全部暴露）。
   * 空对象也一并删掉，避免设置里攒一堆 `{}`。
   */
  async setMcpToolSwitch(pluginId: string, config: McpToolSwitch | null): Promise<void> {
    this.ensureLoaded()
    if (!this.data.mcpToolSwitches) this.data.mcpToolSwitches = {}
    const normalized = config ? normalizeMcpToolSwitch(config) : null
    if (!normalized || (!normalized.disabled && !normalized.disabledTools?.length)) {
      delete this.data.mcpToolSwitches[pluginId]
    } else {
      this.data.mcpToolSwitches[pluginId] = normalized
    }
    this.schedulePersist()
  }

  /** 普通偏好防抖持久化；需要确认成功的外观、快捷键和插件设置使用同步提交。 */
  private schedulePersist(): void {
    if (this.persistTimer) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      this.persistNow()
    }, SettingsStore.PERSIST_DEBOUNCE_MS)
  }

  /** 立即落盘（应用退出钩子调用；同时清掉挂起的防抖） */
  flushNow(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    this.persistNow()
  }

  /** 落盘：库模式写 settings 行（WAL 自带持久化保证）；回退/失败沿用整文件原子写 */
  private persistNow(): void {
    try {
      if (this.fileFallback || !writeSettingsRow(this.data)) {
        // 库不可用兜底（fileFallback）或库意外掉线：全量写文件
        // （下次启动仍优先读库；fileFallback 是长期回退，掉线是单轮回退）
        if (!this.fileFallback) {
          console.warn('[enest] settings db write failed, fallback to file this round')
        }
        writeSettingsFile(this.data)
      }
    } catch (err) {
      console.error('[enest] settings persist failed', err)
    }
  }
}

export const settingsStore = new SettingsStore()
