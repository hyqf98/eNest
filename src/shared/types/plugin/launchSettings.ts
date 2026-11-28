import type { PluginLaunchConfig, PluginLaunchTarget } from './presentation'

/** 每插件快捷启动配置表（SettingsData.pluginLaunch；键 = pluginId） */
export type PluginLaunchSettings = Record<string, PluginLaunchConfig>

/**
 * setPluginLaunch 增量写入载荷：
 * mode 传 null = 清除搜索启动方式（回到「跟随入口」）；旧 hotkey 字段拒绝写入；
 * aliases 传空数组 = 清除触发词。
 */
export type PluginLaunchPatch = Omit<Partial<PluginLaunchConfig>, 'mode'> & {
  mode?: PluginLaunchTarget | null
}
