import type { AnimationLevel } from '@shared/types/appearanceRegistration'

export type NotificationLevel = 'info' | 'success' | 'warn' | 'error'
export type PluginToastType = NotificationLevel
export type NotificationFormat = 'text' | 'html' | 'markdown'
export type NotificationPosition = 'top' | 'center' | 'bottom-right'
/** 通知投递渠道：应用内覆盖窗卡片，或操作系统通知。 */
export type NotificationChannel = 'in-app' | 'system'

/** 卡片宽度跟随内容，但被夹在这组上下限之间；右下角是贴边小卡，上限比居中小一档。 */
export const NOTIFICATION_WIDTH_RANGE: Record<NotificationPosition, { min: number; max: number }> = {
  top: { min: 280, max: 460 }, center: { min: 320, max: 476 }, 'bottom-right': { min: 260, max: 400 }
}

export interface NotificationOptions {
  title?: string
  body?: string
  format?: NotificationFormat
  /** Defaults to bottom-right. top remains available for older host callers. */
  position?: NotificationPosition
  level?: NotificationLevel
  /** 0 keeps the card until dismissed; otherwise 1500–60000 ms. */
  duration?: number
  /** 默认 in-app：宿主覆盖窗卡片。system 走操作系统通知，不进覆盖窗队列。 */
  channel?: NotificationChannel
  /** @deprecated Use channel: 'system'. 等价于 channel:'system'。 */
  system?: boolean
}

/** 新旧 toast 调用共用同一载荷与渲染链路，旧字段仅为兼容别名。 */
export interface PluginToastOptions extends NotificationOptions {
  /** @deprecated Use body. */
  message?: string
  /** @deprecated Use level. */
  type?: PluginToastType
}

export interface NotificationItem {
  id: number
  title: string
  body: string
  format: NotificationFormat
  position: NotificationPosition
  level: NotificationLevel
  duration: number
  /** 已规范化的投递渠道；覆盖窗只会收到 in-app 项。 */
  channel: NotificationChannel
  /** 通知来源由宿主赋值，插件不能自行冒用别的来源。 */
  source?: string
  /** 仅供覆盖窗的「复制错误」使用，插件无法通过通知参数设置。 */
  errorDetail?: string
}

/** 系统通知的最小结构化参数；长度上限沿用覆盖窗的标题与正文上限。 */
export interface SystemNotificationOptions {
  title: string
  body?: string
  level?: NotificationLevel
  /** 系统提示音；默认 true。 */
  silent?: boolean
}

export interface NotificationOverlayState {
  items: NotificationItem[]
  position: NotificationPosition
  /** 当前位置的宽度上下限（CSS 像素），页面用它约束卡片，宿主用它夹住原生窗口宽度。 */
  widthRange: { min: number; max: number }
  animationLevel: AnimationLevel
  theme: { mode: 'light' | 'dark'; tokens: Record<string, string> }
  visible: boolean
  appearance?: import('./appearance').ResolvedAppearance
}

export interface NotificationClientApi {
  show(options: NotificationOptions): Promise<number>
  dismiss(id: number): Promise<void>
}

export interface NotificationOverlayApi {
  getState(): Promise<NotificationOverlayState>
  onState(listener: (state: NotificationOverlayState) => void): () => void
  dismiss(id: number): Promise<void>
  /** 回报卡片栈的内容宽度与高度（CSS 像素）；宿主在最小/最大宽度之间取整后设定原生窗口边界。 */
  measure(width: number, height: number): void
  openLink(url: string): Promise<void>
}
