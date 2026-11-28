import type { AnimationLevel, TabStyle } from '@shared/types/appearanceRegistration'
import type { ShellView } from '@shared/types/plugin/tabs'
import type { ResolvedAppearance } from './appearance'
import { IpcChannels } from './ipc'

export type ThemeChromePart = 'classic' | 'rail' | 'dock'
/** Entries are assets in the declaring, installed theme package, never remote URLs. */
export interface ThemeChromeReference {
  version: 1
  classic?: { entry: string }
  rail?: { entry: string }
  dock?: { entry: string }
}
export interface ThemeChromeSnapshot {
  version: 1
  surface: ThemeChromePart
  tabStyle: TabStyle
  view: ShellView
  activeTabId: string | null
  animationLevel: AnimationLevel
  theme: {
    mode: 'light' | 'dark'
    tokens: Record<string, string>
    /** Trusted builtin adapter only; custom chrome receives the token allowlist. */
    appearance?: ResolvedAppearance
  }
  /** Trusted builtin adapter only; custom chrome never receives account data. */
  profile?: { name: string | null; avatar: string | null } | null
  tabs: Array<{ id: string; pluginId: string; title: string; color: string; glyph: string; badge?: string; icon?: string | null; lazy?: boolean; crashed?: boolean }>
  /** Entry ids are opaque host-issued keys bound to their declaring source, not manifest-local ids. */
  contribEntries: Array<{ id: string; pluginId: string; title: string; glyph: string; color: string }>
}
export type ThemeChromeAction =
  | { type: 'home' | 'settings' }
  | { type: 'activate'; tabId: string }
  | { type: 'close'; tabId: string }
  | { type: 'detach'; tabId: string }
  | { type: 'reorder'; tabId: string; index: number }
  | { type: 'contribution'; id: string }
  | { type: 'expand'; expanded: boolean }
  /** 圆轨换边：只允许 left/right，由宿主校验并持久化到内置主题 profile。 */
  | { type: 'dock'; dock: 'left' | 'right' }
  /** 圆轨悬停名称浮层：宿主据此临时拓宽原生视图，让名称画在视图内部。 */
  | { type: 'caption'; open: boolean }
export interface ThemeChromeApi {
  getSnapshot(): Promise<ThemeChromeSnapshot>
  onSnapshot(listener: (snapshot: ThemeChromeSnapshot) => void): () => void
  dispatch(action: ThemeChromeAction): Promise<void>
  /** Call only after the first usable frame; the host retains its fallback until this ACK. */
  ready(): Promise<void>
}

/** Kept separate from privileged shell channels: custom renderers never receive shellApi. */
export const ThemeChromeChannels = Object.freeze({
  Snapshot: IpcChannels.ThemeChromeSnapshot,
  Changed: IpcChannels.ThemeChromeChanged,
  Action: IpcChannels.ThemeChromeAction,
  Ready: IpcChannels.ThemeChromeReady
})
