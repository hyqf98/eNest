import type { PluginShortcutInput, PluginShortcutsSnapshot, PluginShortcutMutationResult, PluginShortcutLaunchResult, ShortcutProbeResult } from '@shared/types/shortcuts'
import type { AccountState, AccountLoginResult } from '@shared/types/account'
import type { GithubSyncState, SyncReport, SyncTransfer } from '@shared/types/githubSync'
import type { AppPaths } from '@shared/types/appData'
import type { DevDebugStartResult, DevPluginLoadOptions } from '@shared/types/plugin/development'
import type { GeneralSettings } from '@shared/types/generalSettings'
import type { MarketInstallOptions, MarketInstallResult } from '@shared/types/plugin/marketInstall'
import type { PluginMarketStatus, PluginSummary } from '@shared/types/plugin/market'
import type { PluginLaunchPatch } from '@shared/types/plugin/launchSettings'
import type { ProxyConfig } from '@shared/types/proxy'
import type { ThemeMode, ThemeTokens } from '@shared/types/appearanceRegistration'
import type { HardwareAccelSetResult, HardwareAccelState, LoginItemSetResult, LoginItemState, PickFileOptions, PluginLaunchSetResult, ProxySetResult, ShellSettingsSection, ShellThemeResult } from '@shared/types/shell'
import type { ShellSettingsData } from '@shared/types/shellSettings'
import type { McpCatalogPage, McpCatalogQuery, McpCatalogStatePage, McpConfiguration, McpStatus } from '@shared/types/mcpSettings'
import type { McpToolSwitch, McpToolSwitchPatch } from '@shared/types/mcpToolSwitch'
import type { AppearanceSnapshot, ThemeProfilePatch } from '@shared/types/appearance'
import type { ThemeSettingsConfig, ThemeSettingsSnapshot, ThemeSettingsAction, ThemeSettingsActionResult } from '@shared/types/themeSettings'
import type { WorkspaceRoute } from '@shared/types/workspace'
import type { PluginMemorySnapshot } from '@shared/types/pluginMemory'
import type { PerformanceCaptureState, PerformanceCaptureExportResult } from '@shared/types/performanceCapture'
import type { PerformanceFrame } from '@shared/types/performance'
import type { LogClearResult, LogExportPreview, LogExportResult, LogQuery, LogRecord, LogLevel } from '@shared/types/logging'
import type { ShellEventPayload } from '@shared/types/ipc/shellEvents'
import type { OrbEventPayload, OrbRailState, OrbRailSyncRequest } from '@shared/types/ipc/orbRail'
import type { InstallJobInfo } from '@shared/types/ipc/install'
import type { MissingDevPlugin } from '@shared/types/ipc/development'
import type { PluginCallTraceEntry } from '@shared/types/ipc/pluginRpc'
import type { ProxyTestResult } from '@shared/types/ipc/proxy'
import type { UpdateStatePayload } from '@shared/types/ipc/update'
import type { PluginDirtyState, PluginSaveSummary } from '@shared/types/ipc/pluginSave'
import type { GithubLoginSessionPayload, GithubProfileState } from '@shared/types/ipc/account'
import type { ApplicationScanResult, QuickCommandKind, QuickHotkeyApplyResult, QuickHotkeyConfig, QuickHotkeyPatch, QuickOpenRequest, QuickSearchResult } from '@shared/types/quick'

/** preload 注入到渲染进程的完整 shell 能力面 */
export interface ShellApi {
  getMcpStatus(): Promise<McpStatus>
  configureMcp(input: McpConfiguration): Promise<McpStatus>
  copyMcpConnectionConfig(): Promise<void>
  listMcpTools(query?: McpCatalogQuery): Promise<McpCatalogPage>
  /** 设置页用：含被关掉的工具与 enabled 状态，供开关渲染。 */
  listMcpToolStates(query?: McpCatalogQuery): Promise<McpCatalogStatePage>
  /** 写单插件 MCP 工具开关；返回写入后的该插件记录（空对象 = 全部暴露）。 */
  setMcpToolSwitch(patch: McpToolSwitchPatch): Promise<McpToolSwitch>
  /** 设置页用：每个注册了托盘菜单或卡片的插件一行。 */
  listTrayContributions(): Promise<import('@shared/types/tray').TrayContributionEntry[]>
  /** 从可信设置页呼出实际托盘面板，使用同一份卡片与顺序。 */
  previewTrayPanel(): Promise<void>
  /** 写托盘开关（插件级、菜单组或单张卡片）；返回写入后的完整清单。 */
  setTraySwitch(patch: import('@shared/types/tray').TraySwitchPatch): Promise<import('@shared/types/tray').TrayContributionEntry[]>
  /** 写某插件的卡片顺序；返回写入后的完整清单。 */
  setTrayCardOrder(patch: import('@shared/types/tray').TrayCardOrderPatch): Promise<import('@shared/types/tray').TrayContributionEntry[]>
  /** 设置页用：在水滴屏上放一组演示内容；返回 false 表示水滴屏没开。 */
  runDropletDemo(scene: import('@shared/types/droplet').DropletDemoScene): Promise<boolean>
  getPlugins(): Promise<PluginSummary[]>
  getMarketStatus(refresh?: boolean): Promise<PluginMarketStatus>
  /** 只读性能采样，浏览器 mock 不提供原生进程数据。 */
  getPluginDiagnostics(): Promise<unknown>
  getPluginMemorySnapshot(force?: boolean): Promise<PluginMemorySnapshot>
  startPerformanceCapture(): Promise<PerformanceCaptureState>
  getPerformanceCaptureState(): Promise<PerformanceCaptureState>
  stopPerformanceCapture(): Promise<PerformanceCaptureState>
  /** en 为 true 时报告用英文书写，否则用中文；由设置页按当前界面语言传入。 */
  exportPerformanceCapture(en?: boolean): Promise<PerformanceCaptureExportResult>
  /** 按条件读取最近的运行日志（内存里保留最近 500 条）。 */
  readLogs(query: LogQuery): Promise<LogRecord[]>
  /** 订阅新日志；返回退订函数，退订后主进程停止推送。 */
  onLogRecord(cb: (record: LogRecord) => void): () => void
  /** 订阅性能帧；订阅后先收到一帧带完整历史的，之后每帧一次。返回退订函数，退订后主进程停止采样。 */
  onPerformanceFrame(cb: (frame: PerformanceFrame) => void): () => void
  /** 清空全部日志，返回删掉的文件数。 */
  clearLogs(): Promise<LogClearResult>
  /** 导出前先取预览：将打包的文件与检测到的疑似敏感内容。 */
  previewLogExport(): Promise<LogExportPreview>
  /** 用预览返回的凭据执行导出；会让用户选一个位置新建诊断文件夹。 */
  exportLogs(token: number): Promise<LogExportResult>
  /**
   * 界面层把发生在自己这边的记录写进统一日志（打开/关闭插件、加载失败等）。
   * 归类为运行日志，来源固定为 `renderer`，正文最长 4KiB。
   */
  writeShellLog?(level: LogLevel, message: string): void
  restoreTabs(ids: string[]): Promise<void>
  /** enter.code 透传给插件。debug 仅供可信开发者页在后台启动已登记的源码插件。 */
  openPlugin(id: string, enter?: { code?: string; payload?: unknown }, intent?: 'debug'): Promise<void | DevDebugStartResult>
  closePlugin(tabId: string): Promise<void>
  stopPluginResources(pluginId: string): Promise<void>
  activatePlugin(tabId: string): Promise<void>
  /** 隐藏全部插件原生视图（回首页/设置/开发者时，避免遮挡壳子） */
  hidePlugins(): Promise<void>
  /** 设置插件内容区左侧 inset（px）；orb 悬浮窗模式恒为 0 */
  setPluginInset?(left: number): Promise<void>
  setPluginTopInset?(top: number): Promise<void>
  /** 回首页（隐藏插件 + 主壳 setView home） */
  goHome?(): Promise<void>
  /** 主壳切换视图 */
  setShellView?(view: string): Promise<void>
  /** 圆轨 rail 视图展开/收起：主进程切换 WebContentsView 宽度 */
  setOrbRailExpanded?(expanded: boolean): Promise<void>
  /** 圆轨停靠边：拖动把手换边后由宿主校验并持久化 */
  setOrbDock?(dock: 'left' | 'right'): Promise<void>
  /** 圆轨悬停名称浮层：宿主据此临时拓宽/还原原生视图宽度 */
  setOrbRailCaption?(open: boolean): Promise<void>
  syncOrbState?(state: OrbRailSyncRequest): Promise<void>
  getOrbState?(): Promise<OrbRailState>
  /** Resolve a host-issued contribution id; unavailable in browser-only previews. */
  activateRailContribution?(id: string): Promise<void>
  /** 卸载插件：关 Tab → 清 storage → 删文件 → 重扫；结果经 uninstall-result 事件 */
  uninstallPlugin?(pluginId: string, expectedVersion?: string): Promise<void>
  /** 启用/禁用已安装插件（持久化）；成功返回更新后的 summary */
  setPluginEnabled?(pluginId: string, enabled: boolean): Promise<PluginSummary>
  getPluginShortcuts(): Promise<PluginShortcutsSnapshot>
  savePluginShortcut(input: PluginShortcutInput): Promise<PluginShortcutMutationResult>
  removePluginShortcut(id: string): Promise<PluginShortcutMutationResult>
  probePluginShortcut(accelerator: string, excludeId?: string): Promise<ShortcutProbeResult>
  launchPluginShortcut(id: string): Promise<PluginShortcutLaunchResult>
  beginShortcutCapture(): Promise<{ token: string }>
  endShortcutCapture(token: string): Promise<void>
  /** 搜索启动偏好；快捷键绑定使用独立服务。 */
  setPluginLaunch?(
    pluginId: string,
    patch: PluginLaunchPatch
  ): Promise<PluginLaunchSetResult>
  /** 「打开方式」：插件声明 + 路由 + 系统状态（壳统一能力） */
  getOpenWithList?(selectedKey?: import('@shared/types/openWith').OpenWithKey): Promise<import('@shared/types/openWith').OpenWithListResult>
  setOpenWithDefault?(key: string, pluginId: string): Promise<import('@shared/types/openWith').OpenWithActionResult>
  clearOpenWithDefault?(key: string): Promise<import('@shared/types/openWith').OpenWithActionResult>
  routeOpenWith?(key: string, pluginId: string): Promise<import('@shared/types/openWith').OpenWithActionResult>
  /** 设置页开关：启用/停用某插件的清单声明项（只影响 eNest 内候选，不改系统默认） */
  setOpenWithEnabled?(pluginId: string, entryId: string, enabled: boolean): Promise<import('@shared/types/openWith').OpenWithActionResult>
  openOpenWithSystemSettings?(): Promise<void>
  /** 从市场安装/更新：远程 assetUrl 入队下载；force 强制走远程更新 */
  installMarketPlugin?(
    pluginId: string,
    opts?: MarketInstallOptions
  ): Promise<MarketInstallResult>
  getTheme(): Promise<ShellThemeResult>
  getAppearance(): Promise<AppearanceSnapshot>
  updateThemeProfile(patch: ThemeProfilePatch): Promise<AppearanceSnapshot>
  activateTheme(identity: { source: string; id: string }): Promise<AppearanceSnapshot>
  setAppearanceMode(mode: ThemeMode): Promise<AppearanceSnapshot>
  setHomeVisible?(visible: boolean, mode?: 'handoff'): Promise<void>
  getHomeTransitionFrame?(direction?: 'incoming'): Promise<ArrayBuffer | null>
  /** 主壳画完第一帧后调用一次；主进程据此显示窗口，避免先显示后绘制的空白。 */
  reportFirstPaint?(): void
  reportStartupState?(state: import('@shared/types/homeSurface').ShellStartupState): void
  waitForStartup?(): Promise<boolean>
  quitApp?(): void
  navigateWorkspace?(route: WorkspaceRoute): Promise<void>
  retryHome?(target?: import('@shared/types/homeSurface').HomeRetryTarget): Promise<void>
  getHomeState?(): Promise<import('@shared/types/homeSurface').HomeSurfaceState>
  pickAppearanceMedia?(options?: { imageOnly?: boolean }): Promise<import('@shared/types/appearanceRegistration').BackgroundConfig | null>
  importAppearanceFont?(): Promise<import('@shared/types/appearanceRegistration').CustomFontMeta | null>
  removeAppearanceFont?(id: string): Promise<void>
  openNativeModal?(request: import('@shared/types/modal').NativeModalRequest): Promise<boolean>
  setAppearancePerformanceLimited?(limited: boolean): Promise<AppearanceSnapshot>
  setTheme(
    mode: ThemeMode,
    overrides?: Record<string, string>,
    extra?: Partial<Pick<ThemeTokens, 'packId' | 'background' | 'backgroundSource' | 'backgroundEffect'>>
  ): Promise<void>
  loadDevPlugin(dirPath: string, options?: DevPluginLoadOptions): Promise<PluginSummary>
  forgetDevPlugin(pluginId: string): Promise<void>
  reloadPlugin(pluginId: string): Promise<void>
  /** 开发者控制台：切换/查询 dev 插件「退出到后台立即结束运行」（mock 恒 false） */
  setDevKillOnHide(pluginId: string, enabled?: boolean): Promise<boolean>
  openDevTools(pluginId: string): Promise<void>
  /** plugin:call 调用跟踪（Electron；mock 返回空数组） */
  getPluginCallTrace?(): Promise<PluginCallTraceEntry[]>
  /** 开发者控制台：登记了但已无法加载的开发插件（Electron；mock 返回空数组） */
  listMissingDevPlugins?(): Promise<MissingDevPlugin[]>
  getThemeSettingsConfig(): Promise<ThemeSettingsConfig | null>
  getThemeSettingsSnapshot(key: string): Promise<ThemeSettingsSnapshot>
  setThemeSettingsActive(input: { key?: string; active: boolean; bounds?: { x: number; y: number; width: number; height: number } }): Promise<boolean>
  dispatchThemeSettingsAction(key: string, action: ThemeSettingsAction): Promise<ThemeSettingsActionResult>
  getSettings(scope?: 'startup' | 'general' | 'plugins'): Promise<ShellSettingsData>
  fileSearchPreferences?(request: import('./fileSearch').FileSearchPreferenceRequest): Promise<import('./fileSearch').FileSearchSettingsSnapshot>
  searchFiles?: import('./fileSearch').SearchFiles
  setSettings(settings: Partial<ShellSettingsData>): Promise<void>
  /** 拉取插件已注册的设置 section 列表（Electron）；mock 返回空数组 */
  getSettingsSections?(): Promise<ShellSettingsSection[]>
  /** 写入单个插件设置项（Electron）；mock 回落 setSettings.plugins */
  setPluginSetting?(pluginId: string, key: string, value: unknown): Promise<void>
  getPaths(): Promise<AppPaths>
  pickFile(options?: PickFileOptions): Promise<string | null>
  pickDirectory?(): Promise<string | null>
  /** 把整个数据根迁到新目录；成功后需重启才完全生效。 */
  migrateDataRoot?(targetRoot: string): Promise<import('@shared/types/appData').DataRootMigrationResult>
  getPluginDataUsage?(): Promise<import('@shared/types/appData').PluginDataUsage>
  /** 全部重置：清掉插件的存储、图片、文件、密钥、设置与授权；pluginId 省略时清理全部插件。 */
  clearPluginData?(pluginId?: string, revision?: string): Promise<import('@shared/types/appData').PluginDataClearResult>
  clearOrphanData?(revision?: string): Promise<import('@shared/types/appData').OrphanDataClearResult>
  /**
   * 把选中插件的数据导出成 zip。宿主弹保存对话框，用户选位置后写包。
   * 单个插件失败不影响其它插件，结果里逐条给出成功与失败清单。
   */
  exportPluginData?(pluginIds: string[]): Promise<import('@shared/types/appData').PluginDataExportResult>
  getPluginReadme(pluginId: string): Promise<string>
  /** 返回持久化偏好及本次启动是否仍待重启，不探测显卡型号或驱动状态。 */
  getHardwareAcceleration(): Promise<HardwareAccelState>
  /** 先保存，只有需要重启时才由宿主提示用户。推迟或未能重启不回滚已保存的偏好。 */
  setHardwareAcceleration(enabled: boolean): Promise<HardwareAccelSetResult>
  /** 读取系统开机自启实际状态；浏览器 mock 恒不可用（supported=false） */
  getLoginItem?(): Promise<LoginItemState>
  /** 注册/注销系统开机自启；浏览器 mock 直接报不支持 */
  setLoginItem?(enabled: boolean): Promise<LoginItemSetResult>
  /** 读取代理配置；浏览器 mock 读 localStorage */
  getProxy?(): Promise<ProxyConfig>
  /** 写入并即时应用；浏览器 mock 仅持久化 */
  setProxy?(config: ProxyConfig): Promise<ProxySetResult>
  /** 测试代理连通性；浏览器 mock 对 none 返回 ok */
  testProxy?(config?: ProxyConfig): Promise<ProxyTestResult>
  /** Electron：复制/写入自定义字体到 ~/.eNest/fonts/；浏览器 mock 返回 not-available */
  saveCustomFont?(payload: {
    sourcePath?: string
    dataBase64?: string
    fileName: string
  }): Promise<{ ok: boolean; path?: string; fileName?: string; error?: string }>
  /** Electron：读取自定义字体 base64；浏览器 mock 走 localStorage */
  readCustomFont?(fileName: string): Promise<{ ok: boolean; dataBase64?: string; error?: string }>
  /** Electron：删除自定义字体文件 */
  deleteCustomFont?(fileName: string): Promise<{ ok: boolean; error?: string }>
  /** 将本地文件夹 / .enestplugin 路径入队安装；进度经 onEvent / onInstallProgress 推送 */
  installPlugin(sourcePath: string): Promise<InstallJobInfo>
  getInstallQueue?(): Promise<{ active: InstallJobInfo[]; waiting: InstallJobInfo[] }>
  /** 展开宿主安装管理面板（进度与安装历史）；面板与任务都归宿主，渲染层只发展开意图 */
  openInstallPanel?(): void
  /** Electron：File → 绝对路径；浏览器 mock 返回空串 */
  getPathForFile?(file: File): string
  checkForUpdates?(): Promise<UpdateStatePayload>
  downloadUpdate?(): Promise<UpdateStatePayload>
  installUpdate?(): Promise<UpdateStatePayload>
  getUpdateState?(): Promise<UpdateStatePayload>
  /** 更新重启前：运行中插件未保存数据快照（浏览器 mock 返回空） */
  getPluginsDirty?(): Promise<PluginDirtyState>
  /** 一键保存（save.requested 通知 + ack 等待）；mock 返回全 0 汇总 */
  saveAllPlugins?(): Promise<PluginSaveSummary>
  /** 宿主登录方式、当前账号与可恢复的授权会话；mock 返回未登录 */
  getAccountState(): Promise<AccountState>
  loginAccount(providerId: string): Promise<AccountLoginResult>
  cancelAccountLogin(providerId: string): Promise<void>
  logoutAccount(providerId: string): Promise<void>
  copyGithubDeviceCode(): Promise<void>
  getGithubSyncState(accountId: number): Promise<GithubSyncState>
  discoverGithubRepositories(accountId: number): Promise<string[]>
  connectGithubRepository(accountId: number, name: string): Promise<void>
  disconnectGithubRepository(accountId: number, repositoryId: number): Promise<void>
  syncGithubPlugins(input: SyncTransfer): Promise<SyncReport>
  cancelGithubSync(accountId: number, repositoryId: number): Promise<void>
  setGithubAutoRestore(accountId: number, repositoryId: number, enabled: boolean): Promise<void>
  /**
   * 回答主进程的「是否自动安装缺失插件」询问。同步恢复期间主进程会挂起等待，
   * 没有待答请求时返回 false，界面可静默忽略。
   */
  respondGithubInstallPrompt(pluginId: string, install: boolean): Promise<boolean>
  githubLogin?(): Promise<{ ok: true; data: GithubLoginSessionPayload } | { ok: false; error: string }>
  /** 兼容接口：取消浏览器授权或设备码登录 */
  githubCancelLogin?(): Promise<{ ok: boolean }>
  /** 读取个人资料状态；mock 返回未登录 */
  getGithubProfile?(): Promise<GithubProfileState>
  /** 退出 GitHub 登录 */
  githubLogout?(): Promise<{ ok: boolean }>
  /** 系统级通知（Electron Notification）；浏览器 mock 用 Web Notification 兜底 */
  systemNotify?(title: string, body?: string): Promise<void>
  /** 仅订阅 install-progress 事件 */
  onInstallProgress?(
    cb: (payload: { jobId: string; name: string; progress: number; step?: string }) => void
  ): () => void
  onEvent(cb: (payload: ShellEventPayload) => void): () => void
  /** orb 悬浮窗订阅 Tab 状态推送 */
  onOrbEvent?(cb: (payload: OrbEventPayload) => void): () => void
  minimizeWindow?(): void
  maximizeWindow?(): void
  closeWindow?(): void
  /** 在系统中打开路径；不可用时 UI 回退为复制剪贴板 */
  openPath?(path: string): Promise<void>
  /** Trusted document links only; the native host revalidates the sender and URL protocol. */
  openExternal(url: string): Promise<void>

  // —— 快捷启动 Quick（Electron preload 提供；mock 可省略）——
  quickToggle?(): Promise<void>
  quickHide?(): void
  quickSearch?(query: string, limit?: number, kind?: QuickCommandKind, phase?: import('@shared/types/quick').QuickSearchPhase, ids?: string[], knownRevision?: string): Promise<QuickSearchResult>
  quickOpen?(req: QuickOpenRequest): Promise<import('@shared/types/quick').QuickOpenResult>
  quickScanApps?(force?: boolean): Promise<ApplicationScanResult>
  quickGetConfig?(): Promise<QuickHotkeyConfig>
  quickGetTheme?(): Promise<import('@shared/types/quickTheme').QuickThemeConfig | null>
  quickGetUpdateVersion?(): Promise<string | null>
  quickAuthorizeTheme?(key: string): Promise<boolean>
  quickProviderState?(request: import('@shared/types/quickTheme').QuickProviderStateRequest): Promise<import('@shared/types/quickTheme').QuickProviderStateSnapshot | { keys: string[] }>
  onQuickThemeKey?(cb: (key: { key: string; meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean }) => void): () => void
  quickSetHotkeys?(payload: QuickHotkeyPatch): Promise<QuickHotkeyApplyResult>
  quickProbeHotkey?(acc: string): Promise<import('@shared/types/quick').QuickHotkeyProbeResult>
  quickResize?(height: number, animate?: boolean): void
  quickInput?(message?: import('@shared/types/plugin-tools').QuickInputMessage): Promise<import('@shared/types/plugin-tools').QuickInputState | boolean | null>
  quickInputContext?(request: import('@shared/types/quick').QuickInputContextRequest): Promise<import('@shared/types/quick').QuickInputContextResult>
  onQuickShown?(cb: () => void): () => void
}


export type NativeShellApi = Required<ShellApi>

export const QUICK_HOST_METHODS = ['getAppearance', 'readCustomFont', 'onEvent', 'onQuickShown', 'onQuickThemeKey', 'quickSearch',
  'searchFiles',
  'quickOpen', 'quickHide', 'quickResize', 'quickInput', 'quickInputContext', 'quickGetTheme', 'quickGetUpdateVersion', 'quickAuthorizeTheme', 'quickProviderState'] as const
export const DOCK_METHODS = ['getOrbState', 'onOrbEvent', 'setShellView'] as const
export const RAIL_METHODS = [...DOCK_METHODS, 'goHome', 'activatePlugin', 'closePlugin', 'setOrbRailExpanded', 'setOrbDock', 'setOrbRailCaption', 'activateRailContribution'] as const

export type QuickHostBridge = Pick<NativeShellApi, typeof QUICK_HOST_METHODS[number]> & { getLocale(): Promise<GeneralSettings['locale']> }
export type BuiltinChromeBridge = Pick<NativeShellApi, typeof DOCK_METHODS[number]> & Partial<Pick<NativeShellApi, typeof RAIL_METHODS[number]>>
