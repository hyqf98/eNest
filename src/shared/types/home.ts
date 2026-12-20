import type { AppearanceBackground, AppearanceColorMode, AppearanceFonts, AppearanceSplash, HomePageContribution, PluginDetailTransition, ThemeIdentity, ThemeNotificationStyle } from './appearance'
import type { AnimationLevel, ThemeMode } from '@shared/types/appearanceRegistration'
import type { WorkspacePage, WorkspaceRoute, WorkspaceNavigationAck } from './workspace'

/**
 * Workspace 只获得用于绘制的外观快照；原始主题配置和档案、完整的自定义字体元数据、
 * 诊断信息和本地媒体路径均留在宿主。
 */
export interface HomeResolvedAppearance {
  version: 2
  revision: number
  theme: ThemeIdentity & { name: string; version: number; legacy: boolean }
  requestedMode: ThemeMode
  mode: AppearanceColorMode
  tokens: Record<string, string>
  fonts: AppearanceFonts
  components: { controlRadius: number; cardRadius: number; panelRadius: number; borderWidth: number }
  notifications: ThemeNotificationStyle
  background: AppearanceBackground
  splash?: AppearanceSplash
  layout: {
    variant: string
    density: number
    gap: number
    sidebarWidth: number
    contentWidth: number
    columns: number
    tabStyle?: 'classic' | 'orb'
    tabOpacity?: number
    marketCardOpacity?: number
    downloadOpacity?: number
    detailTransition?: PluginDetailTransition
  }
  animation: { requested: AnimationLevel; effective: AnimationLevel; continuous: boolean }
}

export interface HomeAppearanceSnapshot {
  appearance: HomeResolvedAppearance
  generation?: number
  resources?: { fonts: Array<{ family: string; url: string }> }
}

/** Runtime registration confirms an exact manifest declaration; source is host-bound. */
export type HomePageRegistrationInput = Omit<HomePageContribution, 'source'> & { source?: string }

export type HomePageRegistrationResult =
  | { ok: true; contribution: HomePageContribution }
  | { ok: false; error: string }

/** Public presentation only; the host resolves the current declaration's launch code. */
export interface HomeCatalogCard {
  id: string
  title: string
  glyph?: string
  color?: string
  explain?: string
}

export interface HomeCatalogItem {
  pluginId: string
  name: string
  description?: string
  category?: string
  author?: string
  version?: string
  installed?: boolean
  enabled?: boolean
  icon?: string | null
  color?: string
  glyph?: string
  tags?: string[]
  featured?: boolean
  screenshots?: string[]
  packageSize?: number
  installs?: string
  latestVersion?: string
  /** At most 16 validated cards from this installed, enabled plugin. */
  homeCards?: HomeCatalogCard[]
}

export interface HomeCatalog {
  items: HomeCatalogItem[]
  revision: number
  /**
   * 远程市场最近一次加载的状态。旧提供者可以省略该字段；
   * `loading` 表示本地快照已可读，宿主仍在拉取远程目录。
   */
  marketState?: 'loading' | 'ready' | 'error'
}

export interface HomeSearchEntry {
  handle: string
  stateKey?: string
  provider?: boolean
  kind?: 'app' | 'plugin' | 'market' | 'action'
  title: string
  subtitle?: string
  icon?: string | null
  color?: string
  glyph?: string
  pluginId?: string
  installed?: boolean
  enabled?: boolean
  disabled?: boolean
  tags?: string[]
  aliases?: string[]
  action?: import('./quick').QuickActionId
  content?: import('./quick').QuickContentMatch
  textInput?: import('@shared/types/plugin/features').PluginFeatureInput
}

export interface HomeDetail {
  pluginId: string
  name: string
  description?: string
  category?: string
  author?: string
  version?: string
  latestVersion?: string
  installs?: string
  installed?: boolean
  enabled?: boolean
  icon?: string | null
  color?: string
  glyph?: string
  tags?: string[]
  packageSize?: number
  readmeUrl?: string
  /** Authored README image references mapped only to declared screenshot resource slots. */
  readmeImages?: Record<string, string>
  screenshots?: string[]
}

export interface HomeSearchResult {
  items: HomeSearchEntry[]
  revision: number
  directoryRevision?: string
  unchanged?: boolean
  queryRevision?: number
}

export interface HomeSearchRequest {
  query: string
  scope?: HomeSearchScope
  limit?: number
  /**
   * `catalog`：本机目录快照；`providers`：插件动态搜索；
   * `enriched`：只为已列出的 handle 回填原生图标（应用图标由宿主抽取，
   * 首页拿不到路径，也拿不到任意文件读取权）。
   */
  phase?: 'catalog' | 'providers' | 'enriched'
  /** enriched 专用：要回填图标的搜索结果 handle，未知 handle 不会成为文件目标。 */
  ids?: string[]
  knownRevision?: string
  queryRevision?: number
}

export type HomeSearchScope = 'all' | 'installed' | 'market' | 'action' | 'app' | 'plugin'

export interface WorkspaceCatalogReader {
  getCatalog(): Promise<HomeCatalog>
  getDetail(id: string): Promise<HomeDetail | null>
  refresh(request?: { reason?: 'manual' | 'boot' }): Promise<HomeCatalog>
}

/** Present only in a dedicated Home WebContentsView, never an ordinary business plugin. */
export interface EnestHomeApi extends WorkspaceCatalogReader {
  ready(payload?: HomeReadyPayload): Promise<void>
  ackNavigation(payload: WorkspaceNavigationAck): Promise<void>
  getAppearance(): Promise<HomeAppearanceSnapshot>
  getConfig(): Promise<HomeRuntimeConfig>
  search(request: HomeSearchRequest): Promise<HomeSearchResult>
  openFileSearch?(): Promise<boolean>
  action(request: HomeAction): Promise<HomeActionResponse>
  /** 请求宿主展开安装管理面板；面板内容由宿主持有，首页不读安装记录。 */
  openInstallPanel?(): void
  /** classic 模式首页自绘 Tab 条：启动/重载时主动拉一次当前投影。 */
  getTabs(): Promise<HomeTabsSnapshot>
  onTabs(listener: (payload: HomeTabsSnapshot) => void): () => void
  onAppearance(listener: (payload: HomeAppearanceSnapshot) => void): () => void
  onCommand(listener: (payload: HomeCommand) => void): () => void
}

export interface HomeRuntimeConfig {
  fileSearchEnabled?: boolean
  locale: 'zh-CN' | 'en-US'
  installedFirst: boolean
  offline: boolean
  warmInstall: boolean
  revision: number
}

/**
 * 安装来源。首页只提交来源种类与来源字符串，不获得路径授权：
 * 省略 source 的本地来源由宿主打开系统选择器，选中的目标即授权；
 * 仓库来源由宿主克隆到自己的临时目录。
 */
export type HomeInstallSourceKind = 'repository' | 'folder' | 'package' | 'auto'

export type HomeAction =
  | { type: 'navigate'; route: WorkspaceRoute }
  | { type: 'activateSearchResult'; handle: string; query?: string; input?: import('./quick').QuickInputSelection }
  | { type: 'searchInput'; operation: 'read-clipboard' | 'list' | 'clear'; id?: string }
  | { type: 'searchState'; operation: 'read' | 'write'; expectedRevision?: number; value?: unknown }
  | { type: 'cancelSearch'; queryRevision: number }
  | { type: 'openPlugin'; pluginId: string }
  | { type: 'openHomeCard'; pluginId: string; cardId: string }
  | { type: 'openMarket'; pluginId?: string }
  | { type: 'openSettings' }
  | { type: 'refreshApps' }
  | { type: 'installPlugin'; pluginId: string }
  | { type: 'updatePlugin'; pluginId: string }
  | { type: 'setPluginEnabled'; pluginId: string; enabled: boolean }
  | { type: 'uninstallPlugin'; pluginId: string }
  | { type: 'refreshCatalog'; reason?: 'manual' | 'boot' }
  | { type: 'installSource'; kind: HomeInstallSourceKind; source?: string }
  | { type: 'setHomeVisible'; visible: boolean }
  /**
   * 首页自绘 Tab 条的动作。首页铺满整窗、盖住主壳标题栏，classic 模式下主壳
   * 那排 Tab 在首页不可见，所以首页自己画一条并回传这三类语义。
   * 与 orb/classic chrome 的表现一致：切换、关闭、回首页。
   */
  | { type: 'tabActivate'; tabId: string }
  | { type: 'tabClose'; tabId: string }
  /**
   * 窗口控制：首页铺满整窗、盖住主壳标题栏，Windows/Linux 上没有系统原生红绿灯，
   * 只能由首页自己画在左上角并回传这三种语义。macOS 用原生按钮，不走这里。
   */
  | { type: 'window'; control: 'close' | 'minimize' | 'zoom' }

export interface HomeActionResponse {
  ok: boolean
  error?: string
  input?: import('./quick').QuickImageContext[]
  state?: import('./quickTheme').QuickStateSnapshot
  opened?: { stateKey: string; at: number }
  /** 已入队的安装任务；进度与结果改由 install 命令推送，这里不等待安装完成 */
  job?: { id: string; name: string }
}

export interface HomeReadyPayload {
  revision?: number
  workspaceVersion?: 1
  routes?: WorkspacePage[]
}

/** The full workspace bridge. enestHome remains an alias for existing providers. */
export type EnestWorkspaceApi = EnestHomeApi

export type HomeCommand =
  | { type: 'settingsChanged' }
  | { type: 'searchDirectoryChanged' }
  | { type: 'navigate'; route: WorkspaceRoute; requestId: string; generation: number; revision: number }
  | { type: 'prepareFrame'; generation: number; revision: number }
  | { type: 'visibility'; visible: boolean; revision: number }
  | { type: 'refresh'; reason: 'manual' | 'boot'; revision: number }
  | { type: 'openMarket'; pluginId?: string; revision: number; generation: number }
  | {
      type: 'install'
      pluginId?: string
      jobId?: string
      name?: string
      status: 'queued' | 'progress' | 'done' | 'error'
      progress?: number
      /** 当前阶段的文字（如「安装依赖」）；逐行日志只在宿主安装浮层显示 */
      step?: string
      error?: string
    }

/**
 * 首页顶部 Tab 条的投影。
 *
 * 首页是铺满整窗的原生视图，会把主壳 DOM 标题栏整个盖住，所以 classic 模式下
 * 主壳那排 Tab 在首页看不见。要么把首页顶部切掉 36px（会露出接缝），
 * 要么由首页自己画一条——这里选后者，数据与 orb/classic chrome 同源。
 */
export interface HomeTabsSnapshot {
  tabStyle: 'classic' | 'orb'
  view: 'home' | 'plugin' | 'settings'
  activeTabId: string | null
  tabs: Array<{
    id: string
    title: string
    color: string
    glyph: string
    icon?: string | null
    badge?: string
    lazy?: boolean
    crashed?: boolean
  }>
}

export interface HomeEventData {
  appearance?: HomeAppearanceSnapshot
  command?: HomeCommand
  /** classic 模式首页自绘 Tab 条的数据源；orb 模式不下发。 */
  tabs?: HomeTabsSnapshot
}
