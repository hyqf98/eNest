import type { ResolvedAppearance } from '@shared/types/appearance'
import type { AnimationLevel, TabStyle } from '@shared/types/appearanceRegistration'
import type { PluginTabStatus } from './shellEvents'
import type { ShellView } from '@shared/types/plugin/tabs'

/** orb 状态快照（main → overlay）；主题、动画及账号由宿主补全。 */
export interface OrbRailState {
  view: ShellView
  tabStyle: TabStyle
  activeTabId: string | null
  /** 动画档位：overlay 独立文档不读主壳 DOM，档位随状态下发 */
  animationLevel: AnimationLevel
  /** 已解析主题（含 tokens）：圆轨/设置钮配色跟随设置页主题 */
  theme: {
    mode: 'light' | 'dark'
    tokens: Record<string, string>
    appearance?: ResolvedAppearance
  }
  /** 已连接账号（dock 设置钮默认显示头像）；未登录为 null */
  profile: {
    name: string | null
    /** data URL（主进程预取缓存），渲染端不发起远程请求 */
    avatar: string | null
  } | null
  tabs: Array<{
    id: string
    pluginId: string
    title: string
    color: string
    glyph: string
    icon?: string | null
    badge?: string
    /** 主壳标签的启动状态，随完整列表同步。 */
    status?: PluginTabStatus
    lazy?: boolean
    crashed?: boolean
  }>
  /**
   * rail-entries 插槽贡献（插件贡献点，声明式）：orb 模式左侧轨道底部入口。
   * 点击只提交宿主发布的 id，由主进程复核来源并打开插件。
   * 由主进程从贡献表读取，orb-overlay 负责渲染。
   */
  contribEntries?: Array<{
    /** Opaque source-bound key, not the manifest-local contribution id. */
    id: string
    pluginId: string
    glyph: string
    color: string
    title: string
  }>
}

/** Renderer-owned projection; appearance and account data remain host-owned. */
export type OrbRailProjection = Pick<OrbRailState, 'view' | 'tabStyle' | 'activeTabId' | 'tabs'>

export type OrbRailSyncRequest = Omit<OrbRailProjection, 'tabs'> & {
  /** 仅切换已打开的标签时省略，沿用上一次完整列表。首次同步、显隐切换、增删和重排均传完整列表。 */
  tabs?: OrbRailProjection['tabs']
  /** Startup and previews may hide native chrome without changing the theme. */
  chromeVisible?: boolean
}

/** shell:orb-event 负载：主进程 → 悬浮窗 */
export type OrbEventPayload =
  | { type: 'orb-state'; state: OrbRailState }
  /** 宿主光标看门狗判定已离开轨道：overlay 收起名称浮层（宽度已由主进程还原）。 */
  | { type: 'orb-caption-close' }
