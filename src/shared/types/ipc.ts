/** IPC channel literals shared by the host, isolated preloads and renderers. */
export const PluginBackgroundHost = 'plugin-background:host'
export const PluginBackgroundReady = 'plugin-background:ready'
export const PluginBackgroundRequest = 'plugin-background:request'
export const PluginBackgroundResponse = 'plugin-background:response'
export const AuxiliaryContext = 'auxiliary:context'
export const AuxiliaryMessage = 'auxiliary:message'
export const AuxiliaryPost = 'auxiliary:post'
export const AuxiliaryClose = 'auxiliary:close'
export const AuxiliaryHitRegions = 'auxiliary:hit-regions'
export const AuxiliaryDrop = 'auxiliary:drop'
export const AuxiliaryPrepareDrag = 'auxiliary:prepare-drag'
export const AuxiliaryStartDrag = 'auxiliary:start-drag'
export const AuxiliaryPlaceWidget = 'auxiliary:place-widget'
export const PluginWindowState = 'window:plugin-state'
export const PluginWindowCommand = 'window:plugin-command'
export const PluginWindowEvent = 'window:plugin-event'
export const PluginDragBegin = 'window:plugin-drag-begin'
export const PluginDragArm = 'window:plugin-drag-arm'
export const PluginDragUpdate = 'window:plugin-drag-update'
export const PluginDragEnd = 'window:plugin-drag-end'
export const PluginDragTargets = 'window:plugin-drag-targets'
export const PluginDragEvent = 'window:plugin-drag-event'
/** 壳子 → 主进程 */
export const ShellGetPlugins = 'shell:get-plugins'
export const ShellGetMarketStatus = 'shell:get-market-status'
export const ShellMcpStatus = 'shell:mcp-status'
export const ShellMcpConfigure = 'shell:mcp-configure'
export const ShellMcpCopyConnection = 'shell:mcp-copy-connection'
export const ShellMcpCatalog = 'shell:mcp-catalog'
/** 设置页投影：含被关掉的工具及其 enabled 状态 */
export const ShellMcpToolStates = 'shell:mcp-tool-states'
/** 写入单插件 MCP 工具开关（插件级 / 单工具） */
export const ShellMcpSetToolSwitch = 'shell:mcp-set-tool-switch'
export const ShellOpenPlugin = 'shell:open-plugin'
export const ShellClosePlugin = 'shell:close-plugin'
export const ShellStopPluginResources = 'shell:stop-plugin-resources'
export const ShellActivatePlugin = 'shell:activate-plugin'
/** 隐藏全部插件 WebContentsView（回首页/设置时调用，避免遮挡壳子 UI） */
export const ShellHidePlugins = 'shell:hide-plugins'
/** 设置插件内容区左侧 inset（orb 传统通道模式；overlay 模式恒为 0） */
export const ShellSetPluginInset = 'shell:set-plugin-inset'
/** 主壳标题栏让出的高度；原生子视图始终保留顶部唤出区。 */
export const ShellSetPluginTopInset = 'shell:set-plugin-top-inset'
/** 壳子 → 主进程：同步圆轨悬浮窗所需 Tab 状态 */
export const ShellGetPluginDiagnostics = 'shell:get-plugin-diagnostics'
export const ShellGetPluginMemorySnapshot = 'shell:get-plugin-memory-snapshot'
export const ShellStartPerformanceCapture = 'shell:start-performance-capture'
export const ShellGetPerformanceCaptureState = 'shell:get-performance-capture-state'
export const ShellStopPerformanceCapture = 'shell:stop-performance-capture'
export const ShellExportPerformanceCapture = 'shell:export-performance-capture'
/** 设置页 → 主进程：按条件读取最近的运行日志。仅主壳可用。 */
export const ShellLogRead = 'shell:log-read'
/** 主进程 → 设置页：订阅后按写入顺序合批推送日志，预加载层逐条回调。仅主壳可用。 */
export const ShellLogEvent = 'shell:log-event'
/** 设置页 → 主进程：开始/停止接收日志推送。仅主壳可用。 */
export const ShellLogSubscribe = 'shell:log-subscribe'
export const ShellLogUnsubscribe = 'shell:log-unsubscribe'
/** 设置页 → 主进程：清空全部日志。仅主壳可用。 */
export const ShellLogClear = 'shell:log-clear'
/** 界面层 → 主进程：把自己这边的记录写进统一日志（单向，不等回执）。仅主壳可用。 */
export const ShellLogWrite = 'shell:log-write'
/** 设置页 → 主进程：导出诊断包。先取预览，确认后再执行。仅主壳可用。 */
export const ShellLogExportPreview = 'shell:log-export-preview'
export const ShellLogExport = 'shell:log-export'
/** 主进程 → 设置页：订阅后每帧推一次性能数据。仅主壳可用。 */
export const ShellPerformanceEvent = 'shell:performance-event'
/** 设置页 → 主进程：开始/停止接收性能帧推送。仅主壳可用。 */
export const ShellPerformanceSubscribe = 'shell:performance-subscribe'
export const ShellPerformanceUnsubscribe = 'shell:performance-unsubscribe'
export const ThemeChromeSnapshot = 'theme-chrome:snapshot'
export const ThemeChromeChanged = 'theme-chrome:changed'
export const ThemeChromeAction = 'theme-chrome:action'
export const ThemeChromeReady = 'theme-chrome:ready'
export const ThemeSettingsConfig = 'theme-settings:config'
export const ThemeSettingsSnapshot = 'theme-settings:snapshot'
export const ThemeSettingsActive = 'theme-settings:active'
export const ThemeSettingsAction = 'theme-settings:action'
export const ShellRestoreTabs = 'shell:restore-tabs'
export const ShellSyncOrbState = 'shell:sync-orb-state'
/** 悬浮窗 → 主进程：读取圆轨状态 */
export const ShellGetOrbState = 'shell:get-orb-state'
/** Trusted shell/orb action; resolves only a host-issued rail entry id. */
export const ShellActivateRailContribution = 'shell:activate-rail-contribution'
/** 主进程 → 悬浮窗：Tab 状态变更推送 */
export const ShellOrbEvent = 'shell:orb-event'
/** 悬浮窗/壳子：回首页 */
export const ShellGoHome = 'shell:go-home'
/** 悬浮窗/壳子：切换主壳视图 */
export const ShellSetView = 'shell:set-view'
/** 圆轨 rail 视图展开/收起：主进程切换 WebContentsView 宽度 */
export const ShellSetOrbRailExpanded = 'shell:set-orb-rail-expanded'
/** 圆轨停靠边：overlay 拖动把手换边后请求宿主持久化并重排原生视图 */
export const ShellSetOrbDock = 'shell:set-orb-dock'
/** 圆轨悬停名称浮层：临时拓宽原生视图，让名称画在视图内部而非溢出被裁 */
export const ShellSetOrbRailCaption = 'shell:set-orb-rail-caption'
export const ShellGetTheme = 'shell:get-theme'
export const ShellSetTheme = 'shell:set-theme'
export const ShellGetAppearance = 'shell:get-appearance'
export const ShellUpdateThemeProfile = 'shell:update-theme-profile'
export const ShellActivateTheme = 'shell:activate-theme'
export const ShellSetAppearanceMode = 'shell:set-appearance-mode'
export const ShellSetHomeVisible = 'shell:set-home-visible'
export const ShellGetHomeTransitionFrame = 'shell:get-home-transition-frame'
/** 壳渲染层画完第一帧后回报，主进程据此显示窗口，避免露出空白底色。 */
export const ShellFirstPaint = 'shell:first-paint'
export const ShellStartupState = 'shell:startup-state'
export const ShellWaitForStartup = 'shell:wait-for-startup'
export const ShellQuit = 'shell:quit'
export const ShellNavigateWorkspace = 'shell:navigate-workspace'
export const ShellRetryHome = 'shell:retry-home'
export const ShellGetHomeState = 'shell:get-home-state'
export const ShellPickAppearanceMedia = 'shell:pick-appearance-media'
export const ShellImportAppearanceFont = 'shell:import-appearance-font'
export const ShellRemoveAppearanceFont = 'shell:remove-appearance-font'
export const ShellSetAppearancePerformanceLimited = 'shell:set-appearance-performance-limited'
export const ModalOpen = 'modal:open'
export const ModalReady = 'modal:ready'
export const ModalState = 'modal:state'
export const ModalRespond = 'modal:respond'
/** 托盘卡片面板：读取卡片清单与外观、上报卡片高度与打开请求。 */
export const TrayPanelGetState = 'tray-panel:get-state'
export const TrayPanelRequest = 'tray-panel:request'
/** 主进程 → 面板渲染页：卡片内容到达、面板已收起、清单已变。 */
export const TrayPanelEvent = 'tray-panel:event'
/** 水滴屏：渲染页读取消息与活动、上报关闭与打开请求；宿主经事件下发状态。 */
export const DropletGetState = 'droplet:get-state'
export const DropletRequest = 'droplet:request'
export const DropletEvent = 'droplet:event'
/** 设置页：在水滴上放一组演示内容，用来看效果；只认原生壳页面。 */
export const ShellDropletDemo = 'shell:droplet-demo'
/** 设置页：托盘贡献清单、开关与卡片排序。 */
export const ShellTrayList = 'shell:tray-list'
export const ShellTrayPreview = 'shell:tray-preview'
export const ShellTraySetSwitch = 'shell:tray-set-switch'
export const ShellTraySetCardOrder = 'shell:tray-set-card-order'
export const ShellLoadDevPlugin = 'shell:load-dev-plugin'
export const ShellForgetDevPlugin = 'shell:forget-dev-plugin'
/** 开发者控制台：登记了但已无法加载的开发插件（目录被移走、清单读不出或 id 变了），只读，不进 registry */
export const ShellListMissingDevPlugins = 'shell:list-missing-dev-plugins'
/** 开发者控制台：切换 dev 插件「退出到后台立即结束运行」（对齐 uTools） */
export const ShellSetDevKillOnHide = 'shell:set-dev-kill-on-hide'
export const ShellReloadPlugin = 'shell:reload-plugin'
export const ShellOpenDevTools = 'shell:open-devtools'
export const ShellGetSettings = 'shell:get-settings'
export const ShellOpenExternal = 'shell:open-external'
export const ShellSetSettings = 'shell:set-settings'
export const FileSearchPreferences = 'shell:file-search-preferences'
/** 壳子设置页：拉取插件已注册的设置 section 列表 */
export const ShellGetSettingsSections = 'shell:get-settings-sections'
/** 壳子设置页：写入单个插件设置项（同步 Bridge + SettingsStore） */
export const ShellSetPluginSetting = 'shell:set-plugin-setting'

/** 「打开方式」：列表（贡献+路由+系统状态）/ 设默认 / 移除 / 只写路由 / 打开系统设置 */
export const ShellOpenWithList = 'shell:open-with-list'
export const ShellOpenWithSetDefault = 'shell:open-with-set-default'
export const ShellOpenWithClearDefault = 'shell:open-with-clear-default'
export const ShellOpenWithRoute = 'shell:open-with-route'
/** 设置页开关：启用/停用某插件的清单声明项（只影响 eNest 内候选，不改系统默认） */
export const ShellOpenWithSetEnabled = 'shell:open-with-set-enabled'
export const ShellOpenWithOpenSystemSettings = 'shell:open-with-open-system-settings'

/** 路径与数据 */
export const ShellGetPaths = 'shell:get-paths'
export const ShellOpenPath = 'shell:open-path'
export const ShellPickFile = 'shell:pick-file'
export const ShellPickDirectory = 'shell:pick-directory'
/** 数据根迁移：暂停全部插件 → 关库 → 复制整个数据根 → 切换指针；失败回滚 */
export const ShellMigrateDataRoot = 'shell:migrate-data-root'
export const ShellGetPluginReadme = 'shell:get-plugin-readme'

/** 插件数据占用：按插件统计 / 清理（单插件或全部）/ 清理未归属目录 */
export const ShellGetPluginDataUsage = 'shell:get-plugin-data-usage'
export const ShellClearPluginData = 'shell:clear-plugin-data'
/** 把选中插件的数据导出成 zip；主进程弹保存对话框，返回结果或取消。 */
export const ShellExportPluginData = 'shell:export-plugin-data'
export const ShellClearOrphanData = 'shell:clear-orphan-data'

/** 硬件加速（写入设置后需重启） */
export const ShellGetHardwareAccel = 'shell:get-hardware-accel'
export const ShellSetHardwareAccel = 'shell:set-hardware-accel'

/** 开机自启：读系统实际状态 / 注册并持久化偏好（Linux 无桌面自启目录时 supported=false） */
export const ShellGetLoginItem = 'shell:get-login-item'
export const ShellSetLoginItem = 'shell:set-login-item'

/** 网络代理：读/写（写即 session.setProxy）/ 连通性测试 */
export const ShellGetProxy = 'shell:get-proxy'
export const ShellSetProxy = 'shell:set-proxy'
export const ShellTestProxy = 'shell:test-proxy'

/** 自定义字体：复制到 ~/.eNest/fonts/、读 base64、删除 */
export const ShellSaveCustomFont = 'shell:save-custom-font'
export const ShellReadCustomFont = 'shell:read-custom-font'
export const ShellDeleteCustomFont = 'shell:delete-custom-font'

/** 插件拖拽/路径安装：入队后由主进程 installQueue 限流执行 */
export const InstallDropState = 'install:drop-state'
export const InstallDropFiles = 'install:drop-files'
export const InstallSurfaceReady = 'install:surface-ready'
export const InstallSurfaceState = 'install:surface-state'
export const InstallSurfaceDismiss = 'install:surface-dismiss'
/** 安装浮层请求中止进行中的任务；只影响宿主尚未提交的安装，已落盘的副作用不回滚 */
export const InstallSurfaceCancel = 'install:surface-cancel'
/** 浮层关闭面板：只隐藏原生视图，任务与安装历史留在主进程，下次打开原样恢复 */
export const InstallSurfaceHide = 'install:surface-hide'
/** 浮层清除已结束任务：只删终态历史，进行中的任务不受影响 */
export const InstallSurfaceClear = 'install:surface-clear'
/** 壳与工作区请求展开安装管理面板；主进程按发起窗口定位该窗口上的面板 */
export const InstallSurfaceOpen = 'install:surface-open'
export const ShellInstallPlugin = 'shell:install-plugin'
export const ShellGetInstallQueue = 'shell:get-install-queue'

/** 卸载插件：关闭 Tab → 清 partition storage → 删文件 → 重扫注册表 */
export const ShellUninstallPlugin = 'shell:uninstall-plugin'

/** 启用/禁用已安装插件（持久化到 plugins/disabled.json） */
export const ShellSetPluginEnabled = 'shell:set-plugin-enabled'

/** 每插件 Quick 搜索偏好：启动方式 / 自定义触发词 */
export const ShellSetPluginLaunch = 'shell:set-plugin-launch'
export const ShellGetPluginShortcuts = 'shell:get-plugin-shortcuts'
export const ShellSavePluginShortcut = 'shell:save-plugin-shortcut'
export const ShellRemovePluginShortcut = 'shell:remove-plugin-shortcut'
export const ShellProbePluginShortcut = 'shell:probe-plugin-shortcut'
export const ShellLaunchPluginShortcut = 'shell:launch-plugin-shortcut'
export const ShellBeginShortcutCapture = 'shell:begin-shortcut-capture'
export const ShellEndShortcutCapture = 'shell:end-shortcut-capture'

/** 从市场安装/更新插件：远程 assetUrl 下载入队；本地源码插件走开发者控制台 */
export const ShellInstallMarketPlugin = 'shell:install-market-plugin'

/** 应用自动更新（GitHub Release + electron-updater） */
export const ShellCheckUpdate = 'shell:check-update'
export const ShellDownloadUpdate = 'shell:download-update'
export const ShellInstallUpdate = 'shell:install-update'
export const ShellGetUpdateState = 'shell:get-update-state'

/** 更新重启前：查询插件未保存数据 / 广播一键保存（save.requested 通知） */
export const ShellGetPluginsDirty = 'shell:get-plugins-dirty'
export const ShellSaveAllPlugins = 'shell:save-all-plugins'

/** GitHub 个人资料（浏览器授权码流 PKCE / 设备流兜底：登录 / 取消 / 读取 / 退出） */
export const ShellAccountState = 'shell:account-state'
export const ShellAccountLogin = 'shell:account-login'
export const ShellAccountCancel = 'shell:account-cancel'
export const ShellAccountLogout = 'shell:account-logout'
export const ShellGithubCopyCode = 'shell:github-copy-device-code'
export const ShellGithubSyncState = 'shell:github-sync-state'
export const ShellGithubSyncDiscover = 'shell:github-sync-discover'
export const ShellGithubSyncConnect = 'shell:github-sync-connect'
export const ShellGithubSyncDisconnect = 'shell:github-sync-disconnect'
export const ShellGithubSyncTransfer = 'shell:github-sync-transfer'
export const ShellGithubSyncCancel = 'shell:github-sync-cancel'
export const ShellGithubSyncAutomatic = 'shell:github-sync-automatic'
/** 界面回答「恢复时是否自动安装缺失插件」；主进程正挂起等待这个回复。 */
export const ShellGithubSyncInstallPrompt = 'shell:github-sync-install-prompt'
export const ShellGithubLogin = 'shell:github-login'
export const ShellGithubCancelLogin = 'shell:github-cancel-login'
export const ShellGetProfile = 'shell:get-profile'
export const ShellGithubLogout = 'shell:github-logout'

/** 系统级通知（Electron Notification） */
export const ShellSystemNotify = 'shell:system-notify'
export const NotificationShow = 'notification:show'
export const NotificationDismiss = 'notification:dismiss'
export const NotificationState = 'notification:state'
export const NotificationMeasure = 'notification:measure'
export const NotificationOpenLink = 'notification:open-link'

/** 底部权限授权浮条：宿主下发 eNest 包信息，页面只请求原生拖动、打开设置和关闭。 */
export const PermissionGuideState = 'permission-guide:state'
export const PermissionGuideDrag = 'permission-guide:drag'
export const PermissionGuideOpenSettings = 'permission-guide:open-settings'
export const PermissionGuideClose = 'permission-guide:close'

/** 快捷启动（Quick 小窗） */
export const QuickToggle = 'quick:toggle'
export const QuickHide = 'quick:hide'
export const QuickSearch = 'quick:search'
export const QuickFiles = 'quick:files'
export const QuickOpen = 'quick:open'
export const QuickScanApps = 'quick:scan-apps'
export const QuickGetConfig = 'quick:get-config'
export const QuickGetLocale = 'quick:get-locale'
export const QuickGetUpdateVersion = 'quick:get-update-version'
export const QuickThemeGetConfig = 'quick:theme-get-config'
export const QuickThemeAuthorize = 'quick:theme-authorize'
export const QuickProviderState = 'quick:provider-state'
export const QuickThemeKey = 'quick:theme-key'
export const QuickSetHotkeys = 'quick:set-hotkeys'
/** 探测组合键是否可被本进程注册（用于录制时发现系统/他应用占用） */
export const QuickProbeHotkey = 'quick:probe-hotkey'
/** 渲染层测量内容高度后请求调整小窗高度（内容撑开/收起） */
export const QuickResize = 'quick:resize'
export const QuickInput = 'quick:plugin-input'
/** 读取剪贴板图片/文件并入宿主保管的粘贴上下文，或按 id 移除/清空上下文 */
export const QuickInputContext = 'quick:input-context'

/** Restricted full-page home runtime. The host owns entry, generation and lifecycle. */
export const HomeReady = 'home:ready'
export const HomeReportFailure = 'home:report-failure'
export const HomeAck = 'home:ack'
export const HomeGetCatalog = 'home:get-catalog'
export const HomeGetDetail = 'home:get-detail'
export const HomeSearch = 'home:search'
export const HomeFiles = 'home:files'
export const HomeRefresh = 'home:refresh'
export const HomeAction = 'home:action'
export const HomeGetAppearance = 'home:get-appearance'
export const HomeGetConfig = 'home:get-config'
/** classic 模式首页自绘 Tab 条：启动/重载时主动拉一次投影。 */
export const HomeGetTabs = 'home:get-tabs'
export const HomeEvent = 'home:event'
export const PluginHomeRegister = 'plugin:home-register'

export const WindowMinimize = 'window:minimize'
export const WindowMaximize = 'window:maximize'
export const WindowClose = 'window:close'

/** 插件 preload → 主进程（经实例身份与运行代次校验） */
export const PluginCall = 'plugin:call'
export const PluginEvent = 'plugin:event'
export const PluginMcpRegister = 'plugin:mcp-register'
export const PluginMcpResult = 'plugin:mcp-result'
export const PluginMcpDispatch = 'plugin:mcp-dispatch'
export const PluginMcpCancel = 'plugin:mcp-cancel'
export const PluginActivationRegister = 'plugin:activation-register'
export const PluginActivationDispatch = 'plugin:activation-dispatch'
export const PluginActivationResult = 'plugin:activation-result'
export const PluginActivationCancel = 'plugin:activation-cancel'

/** 壳子 → 主进程：读取 plugin:call 调用跟踪环形缓冲（DevConsole） */
export const ShellGetPluginTrace = 'shell:get-plugin-trace'

/** 主进程 → 插件 webContents 生命周期推送（enter/out/beforeClose/destroy） */
export const PluginLifecycle = 'plugin:lifecycle'
/** 插件 preload → 主进程：beforeClose 确认（可选，超时 1500ms 兜底） */
export const PluginLifecycleAck = 'plugin:lifecycle-ack'

/** 主进程 → 壳子渲染进程推送 */
export const ShellEvent = 'shell:event'

/** 主进程 → Quick 渲染层：窗口已显示，请求聚焦输入框 */
export const QuickShown = 'quick:shown'

/** Compatibility map for dynamic enumeration. Preloads use static namespace members for tree shaking. */
export const IpcChannels = {
  PluginBackgroundHost,
  PluginBackgroundReady,
  PluginBackgroundRequest,
  PluginBackgroundResponse,
  AuxiliaryContext,
  AuxiliaryMessage,
  AuxiliaryPost,
  AuxiliaryClose,
  AuxiliaryHitRegions,
  AuxiliaryDrop,
  AuxiliaryPrepareDrag,
  AuxiliaryStartDrag,
  AuxiliaryPlaceWidget,
  PluginWindowState,
  PluginWindowCommand,
  PluginWindowEvent,
  PluginDragBegin,
  PluginDragArm,
  PluginDragUpdate,
  PluginDragEnd,
  PluginDragTargets,
  PluginDragEvent,
  ShellGetPlugins,
  ShellGetMarketStatus,
  ShellMcpStatus,
  ShellMcpConfigure,
  ShellMcpCopyConnection,
  ShellMcpCatalog,
  ShellMcpToolStates,
  ShellMcpSetToolSwitch,
  ShellOpenPlugin,
  ShellClosePlugin,
  ShellStopPluginResources,
  ShellActivatePlugin,
  ShellHidePlugins,
  ShellSetPluginInset,
  ShellSetPluginTopInset,
  ShellGetPluginDiagnostics,
  ShellGetPluginMemorySnapshot,
  ShellStartPerformanceCapture,
  ShellGetPerformanceCaptureState,
  ShellStopPerformanceCapture,
  ShellExportPerformanceCapture,
  ShellLogRead,
  ShellLogEvent,
  ShellLogSubscribe,
  ShellLogUnsubscribe,
  ShellLogClear,
  ShellLogWrite,
  ShellLogExportPreview,
  ShellLogExport,
  ShellPerformanceEvent,
  ShellPerformanceSubscribe,
  ShellPerformanceUnsubscribe,
  ThemeChromeSnapshot,
  ThemeChromeChanged,
  ThemeChromeAction,
  ThemeChromeReady,
  ThemeSettingsConfig,
  ThemeSettingsSnapshot,
  ThemeSettingsActive,
  ThemeSettingsAction,
  ShellRestoreTabs,
  ShellSyncOrbState,
  ShellGetOrbState,
  ShellActivateRailContribution,
  ShellOrbEvent,
  ShellGoHome,
  ShellSetView,
  ShellSetOrbRailExpanded,
  ShellSetOrbDock,
  ShellSetOrbRailCaption,
  ShellGetTheme,
  ShellSetTheme,
  ShellGetAppearance,
  ShellUpdateThemeProfile,
  ShellActivateTheme,
  ShellSetAppearanceMode,
  ShellSetHomeVisible,
  ShellGetHomeTransitionFrame,
  ShellFirstPaint,
  ShellStartupState,
  ShellWaitForStartup,
  ShellQuit,
  ShellNavigateWorkspace,
  ShellRetryHome,
  ShellGetHomeState,
  ShellPickAppearanceMedia,
  ShellImportAppearanceFont,
  ShellRemoveAppearanceFont,
  ShellSetAppearancePerformanceLimited,
  ModalOpen,
  ModalReady,
  ModalState,
  ModalRespond,
  TrayPanelGetState,
  TrayPanelRequest,
  TrayPanelEvent,
  DropletGetState,
  DropletRequest,
  DropletEvent,
  ShellDropletDemo,
  ShellTrayList,
  ShellTrayPreview,
  ShellTraySetSwitch,
  ShellTraySetCardOrder,
  ShellLoadDevPlugin,
  ShellForgetDevPlugin,
  ShellListMissingDevPlugins,
  ShellSetDevKillOnHide,
  ShellReloadPlugin,
  ShellOpenDevTools,
  ShellGetSettings,
  ShellOpenExternal,
  ShellSetSettings,
  FileSearchPreferences,
  ShellGetSettingsSections,
  ShellSetPluginSetting,
  ShellOpenWithList,
  ShellOpenWithSetDefault,
  ShellOpenWithClearDefault,
  ShellOpenWithRoute,
  ShellOpenWithSetEnabled,
  ShellOpenWithOpenSystemSettings,
  ShellGetPaths,
  ShellOpenPath,
  ShellPickFile,
  ShellPickDirectory,
  ShellMigrateDataRoot,
  ShellGetPluginDataUsage,
  ShellClearPluginData,
  ShellExportPluginData,
  ShellClearOrphanData,
  ShellGetPluginReadme,
  ShellGetHardwareAccel,
  ShellSetHardwareAccel,
  ShellGetLoginItem,
  ShellSetLoginItem,
  ShellGetProxy,
  ShellSetProxy,
  ShellTestProxy,
  ShellSaveCustomFont,
  ShellReadCustomFont,
  ShellDeleteCustomFont,
  InstallDropState,
  InstallDropFiles,
  InstallSurfaceReady,
  InstallSurfaceState,
  InstallSurfaceDismiss,
  InstallSurfaceCancel,
  InstallSurfaceHide,
  InstallSurfaceClear,
  InstallSurfaceOpen,
  ShellInstallPlugin,
  ShellGetInstallQueue,
  ShellUninstallPlugin,
  ShellSetPluginEnabled,
  ShellSetPluginLaunch,
  ShellGetPluginShortcuts,
  ShellSavePluginShortcut,
  ShellRemovePluginShortcut,
  ShellProbePluginShortcut,
  ShellLaunchPluginShortcut,
  ShellBeginShortcutCapture,
  ShellEndShortcutCapture,
  ShellInstallMarketPlugin,
  ShellCheckUpdate,
  ShellDownloadUpdate,
  ShellInstallUpdate,
  ShellGetUpdateState,
  ShellGetPluginsDirty,
  ShellSaveAllPlugins,
  ShellAccountState,
  ShellAccountLogin,
  ShellAccountCancel,
  ShellAccountLogout,
  ShellGithubCopyCode,
  ShellGithubSyncState,
  ShellGithubSyncDiscover,
  ShellGithubSyncConnect,
  ShellGithubSyncDisconnect,
  ShellGithubSyncTransfer,
  ShellGithubSyncCancel,
  ShellGithubSyncAutomatic,
  ShellGithubSyncInstallPrompt,
  ShellGithubLogin,
  ShellGithubCancelLogin,
  ShellGetProfile,
  ShellGithubLogout,
  ShellSystemNotify,
  NotificationShow,
  NotificationDismiss,
  NotificationState,
  NotificationMeasure,
  NotificationOpenLink,
  PermissionGuideState,
  PermissionGuideDrag,
  PermissionGuideOpenSettings,
  PermissionGuideClose,
  QuickToggle,
  QuickHide,
  QuickSearch,
  QuickFiles,
  QuickOpen,
  QuickScanApps,
  QuickGetConfig,
  QuickGetLocale,
  QuickGetUpdateVersion,
  QuickThemeGetConfig,
  QuickThemeAuthorize,
  QuickProviderState,
  QuickThemeKey,
  QuickSetHotkeys,
  QuickProbeHotkey,
  QuickResize,
  QuickInput,
  QuickInputContext,
  HomeReady,
  HomeReportFailure,
  HomeAck,
  HomeGetCatalog,
  HomeGetDetail,
  HomeSearch,
  HomeFiles,
  HomeRefresh,
  HomeAction,
  HomeGetAppearance,
  HomeGetConfig,
  HomeGetTabs,
  HomeEvent,
  PluginHomeRegister,
  WindowMinimize,
  WindowMaximize,
  WindowClose,
  PluginCall,
  PluginEvent,
  PluginMcpRegister,
  PluginMcpResult,
  PluginMcpDispatch,
  PluginMcpCancel,
  PluginActivationRegister,
  PluginActivationDispatch,
  PluginActivationResult,
  PluginActivationCancel,
  ShellGetPluginTrace,
  PluginLifecycle,
  PluginLifecycleAck,
  ShellEvent,
  QuickShown,
} as const

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels]
