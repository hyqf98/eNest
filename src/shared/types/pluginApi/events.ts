import type { AppLocale } from '@shared/types/locale'
import type { PluginCloseReason, PluginEnterPayload } from '@shared/types/plugin/lifecycle'
import type { PluginLaunchMode } from '@shared/types/plugin/presentation'

export type Listener = (data: unknown) => void

/** enter 事件载荷；mode = 本次进入的启动方式（quick 小窗 / shell 主窗） */
export type PluginEnterEvent = PluginEnterPayload & {
  tabId: string
  mode: PluginLaunchMode
}

/** out 事件载荷；isKill 恒为 false（杀死走 beforeClose/destroy） */
export type PluginOutEvent = { isKill: false }

/** beforeClose 事件载荷 */
export type PluginBeforeCloseEvent = { reason: PluginCloseReason }

/** 启动方式变更事件（quick ↔ shell 容器迁移，不重载页面） */
export type PluginModeChangeEvent = { mode: PluginLaunchMode }

/** 主题变量集合（壳子解析后的 CSS 自定义属性值） */
export type PluginThemeTokens = Record<string, string>

/** 主题变更事件（enest.ui.onThemeChange） */
export type PluginThemeChangeEvent = {
  mode: 'light' | 'dark'
  tokens: PluginThemeTokens
}

/** 热键触发事件（enest.hotkey.register 的回调 / enest.on('hotkey')） */
export type PluginHotkeyEvent = {
  accelerator: string
}

/** 语言变更事件（enest.i18n.onLocaleChange） */
export type PluginLocaleChangeEvent = {
  locale: AppLocale
}

/** 托盘动作事件（enest.on('tray-action')）：用户点击了菜单项，或卡片请求打开主界面。 */
export type PluginTrayActionEvent = import('@shared/types/tray').TrayActionEvent

/** 托盘卡片查询事件（enest.on('tray-card-query')）：面板打开时宿主向插件取卡片内容。 */
export type PluginTrayCardQueryEvent = import('@shared/types/tray').TrayCardQueryEvent

/** Quick 搜索查询事件（enest.contribute.onQuickQuery） */
export type PluginQuickQueryEvent = {
  reqId: string
  query: string
}

/** Quick provider 回传项（enest.contribute.respondQuickQuery 的 items 元素） */
export type PluginQuickQueryItem = {
  id?: string
  title?: string
  subtitle?: string
  explain?: string
  code?: string
  /** 选择此业务结果时随 onEnter 传回；应为可通过 IPC 克隆的数据。 */
  payload?: unknown
}

/** Quick provider 注册元数据 */
export type PluginQuickProviderMeta = {
  fallbackFor?: 'file-names'
  id: string
  explain?: string
  schemaVersion?: string
}

/** hotkey.register 结果：ok=false 时 error 携带冲突/失败原因 */
export type PluginHotkeyRegisterResult = {
  ok: boolean
  error?: string
}
