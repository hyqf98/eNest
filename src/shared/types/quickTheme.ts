import type { AppearanceColorMode, AppearanceComponents, AppearanceFonts } from './appearance'
import type { AnimationLevel } from '@shared/types/appearanceRegistration'
import type { QuickActionId, QuickCommandKind, QuickContentMatch, QuickImageContext, QuickPluginPresentation } from './quick'

/** 入口相对主题包且归声明方所有；原生窗口几何仍由宿主控制。 */
export interface ThemeQuickReference { version: 1; entry: string }
export interface QuickThemeAppearance {
  mode: AppearanceColorMode
  tokens: Record<string, string>
  fonts: AppearanceFonts
  components: AppearanceComponents
  animation: AnimationLevel
  resources: { fonts: Array<{ family: string; url: string }> }
}
export interface QuickThemeConfig {
  key: string
  url: string
  appearance: QuickThemeAppearance
}
/** 受配额限制的提供者私有 JSON；宿主只用 revision 比较写入，不解释内容结构。 */
export interface QuickStateSnapshot { revision: number; value: unknown }
/** Legacy data is available only to the trusted bundled provider on its first import. */
export interface QuickProviderStateSnapshot extends QuickStateSnapshot { legacy?: unknown }
export type QuickProviderStateRequest =
  | { providerKey: string | null; operation: 'read' }
  | { providerKey: string | null; operation: 'write'; expectedRevision: number; value: unknown }
  | { providerKey: null; operation: 'keys'; identities: string[] }
/** 只记录原生启动成功的事实，不限定提供者如何维护最近使用。 */
export interface QuickThemeOpenedReceipt {
  sequence: number
  stateKey: string
  at: number
  query: string
}
/** 结果更新后旧句柄失效；不会向主题泄露启动路径或载荷。 */
export interface QuickThemeItem {
  id: string
  kind: QuickCommandKind
  title: string
  subtitle: string
  group: string
  /** Host-published image bytes only, never filesystem or plugin package paths. */
  icon?: string
  action?: QuickActionId
}
/** A native directory descriptor. IDs are session capabilities, not launch targets. */
export interface QuickThemeCatalogItem extends Omit<QuickThemeItem, 'group'> {
  /** Stable opaque identity for private state, never a launch capability or local path. */
  stateKey: string
  aliases: string[]
  content?: QuickContentMatch
  textInput?: import('@shared/types/plugin/features').PluginFeatureInput
  provider?: boolean
}
export interface QuickThemeSnapshot {
  fileSearchEnabled?: boolean
  version: 1
  revision: number
  query: string
  filter: QuickCommandKind | null
  searching: boolean
  loading: boolean
  busy: boolean
  /** 列表正在打开的当前条目，仅用于显示启动反馈。焦点可能在另一项。 */
  openingItemId?: string
  composing: boolean
  error: string | null
  items: QuickThemeItem[]
  catalog: QuickThemeCatalogItem[]
  catalogRevision: number
  queryRevision: number
  shown: number
  availableUpdateVersion?: string | null
  selectedId: string | null
  expanded: boolean
  hiddenCount: number
  emptyMarket: boolean
  plugin: (QuickPluginPresentation & { loading: boolean; placeholder: string; acceptsInput: boolean }) | null
  /**
   * Host-held paste context (bounded thumbnails only; full bytes stay in main).
   * Null when nothing is attached. Items ≤12.
   */
  input: { items: QuickImageContext[]; hasText: boolean } | null
  appearance: QuickThemeAppearance
  bounds: { width: number; height: number; inputHeight: number; pluginGripSize?: number }
  opened?: QuickThemeOpenedReceipt | null
}
export type QuickThemeAction =
  | { type: 'state-read' }
  | { type: 'open-files' }
  | { type: 'state-write'; expectedRevision: number; value: unknown }
  | { type: 'query'; query: string }
  | { type: 'filter'; kind: QuickCommandKind | null }
  | { type: 'select'; id: string }
  /** 提供者只用当前目录句柄选择、排序，不能自编启动数据。 */
  | { type: 'results'; catalogRevision: number; queryRevision: number; items: Array<{ id: string; title?: string; group?: string }>; selectedId?: string | null; hiddenCount?: number; emptyMarket?: boolean; expanded?: boolean }
  | { type: 'composition'; active: boolean }
  | { type: 'open'; id: string; container?: 'quick' | 'shell' }
  | { type: 'expand'; expanded: boolean }
  /** Request the host read clipboard image/file into the paste context; needs a one-shot native gesture. */
  | { type: 'paste' }
  /** Remove one paste-context entry by opaque id; omit id to clear the whole context. */
  | { type: 'input-clear'; id?: string }
  | { type: 'open-market' | 'open-settings' | 'open-update' | 'refresh-apps' | 'retry' | 'hide' | 'plugin-back' | 'plugin-pin' | 'plugin-focus' | 'plugin-detach' }
  | { type: 'layout'; columns: number; height: number; pluginGrip?: { x: number; y: number } }
  | { type: 'key'; key: string; shift?: boolean; meta?: boolean; ctrl?: boolean; alt?: boolean }
export interface QuickThemeActionResult { ok: boolean; error?: string; state?: QuickStateSnapshot }
/** 仅隔离的 Quick 主题页可用，普通插件页没有此接口。 */
export interface EnestQuickApi {
  ready(): void
  getState(): Promise<QuickThemeSnapshot>
  onState(listener: (state: QuickThemeSnapshot) => void): () => void
  onFocus(listener: (request: { selectAll: boolean }) => void): () => void
  action(action: QuickThemeAction): Promise<QuickThemeActionResult>
  state: {
    read(): Promise<QuickStateSnapshot>
    write(value: unknown, expectedRevision: number): Promise<QuickStateSnapshot>
  }
}
