/** 全局呼出快捷启动小窗的设置 */
export interface QuickLauncherSettings {
  /** 是否启用全局热键；false 时不注册 */
  enabled: boolean
  /** 可选 accelerator 列表（设置页预设槽位展示用） */
  hotkeys: string[]
  /** 当前唯一生效的 accelerator；空/缺失时回退 hotkeys[0] */
  activeHotkey?: string
  /** 用户确认强制接管（低级键盘钩子吞键）的组合键；仅 Windows 可用 */
  forcedHotkeys?: string[]
}
