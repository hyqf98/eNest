export interface PluginTab {
  id: string
  pluginId: string
  title: string
  color: string
  glyph: string
  /** 插件包图标 URL；显式 `null` 时以运行时字形为准。 */
  icon?: string | null
  /** 运行时角标文本；清除后为空。 */
  badge?: string
}

export type ShellView = 'home' | 'settings' | 'plugin'
