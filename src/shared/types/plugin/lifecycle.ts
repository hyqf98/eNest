import type { PluginLaunchMode } from './presentation'

// —— 插件生命周期（对标 uTools onPluginEnter / onPluginOut）——

/**
 * openPlugin 可选进入载荷：code 对应 feature 指令，payload 为任意透传数据；
 * input 为 Quick 粘贴上下文（文本/图片/文件），由宿主按会话预算签发。
 */
export interface PluginEnterPayload {
  code?: string
  type?: 'text' | 'regex' | 'over' | 'img' | 'files'
  payload?: unknown
  input?: import('@shared/types/quick').QuickEnterInput
  /**
   * 本次进入的来由（quick / shortcut / open-with / mcp / launcher …）。
   *
   * 带 code 的进入有两种语义：用户从搜索、快捷键或「打开方式」里**明确选了**这个功能，
   * 应当直接执行；插件自己切页面、Tab 重新激活时只是恢复视图，不该重放动作。
   * 插件据此区分，避免「搜截图 → 打开插件首页还要再点一次」。
   */
  reason?: string
}

/** 关闭原因：用户关 Tab / 卸载插件 / 应用退出 */
export type PluginCloseReason = 'tab-close' | 'update' | 'uninstall' | 'app-quit'

/**
 * 主进程 → 插件 webContents 的生命周期消息（通道 plugin:lifecycle）。
 * enter/out 成对出现以便插件 pause/resume；beforeClose 可 ack；destroy 为尽力而为。
 */
export type PluginLifecycleMessage =
  | ({ event: 'enter'; tabId: string; mode: PluginLaunchMode } & PluginEnterPayload)
  | { event: 'out'; isKill: false }
  | { event: 'beforeClose'; reason: PluginCloseReason; operationId: string }
  | { event: 'beforeSuspend'; operationId: string }
  | { event: 'destroy' }
