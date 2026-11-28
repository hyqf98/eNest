export interface PluginTab {
  id: string
  pluginId: string
  title: string
  color: string
  glyph: string
  /** Package icon URL; null explicitly selects the runtime glyph override. */
  icon?: string | null
  /** Runtime badge text, empty when cleared. */
  badge?: string
}

export type ShellView = 'home' | 'settings' | 'plugin'
