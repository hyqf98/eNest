/** 水滴屏按需显示插件消息与活动，内容结束后自动隐藏。 */
import type { ResolvedAppearance } from '@shared/types/appearance'

export type DropletLevel = 'info' | 'success' | 'warn' | 'error'

/** 图标只支持「用插件自己的清单图标」：传 true。不接受包内路径或网址。 */
export type DropletIcon = true

/** 插件能提交给宿主的内容；字段在服务层逐项校验，不接受透传对象。 */
export interface DropletNotifyInput {
  title: string
  body?: string
  level?: DropletLevel
  /** 点击时以这个功能码打开本插件；必须是本插件声明过的命令功能。 */
  code?: string
  icon?: DropletIcon
}
export interface DropletActivityInput {
  title: string
  /** 0 到 1；不传表示不确定进度。 */
  progress?: number
  code?: string
  icon?: DropletIcon
}
export interface DropletActivityPatch {
  title?: string
  /** 0 到 1；传 null 表示改回不确定进度。 */
  progress?: number | null
}
export interface DropletActivityResult { title: string }

/** 设置页「测试」按钮的演示场景；内容写在宿主里，设置页只发场景名。 */
export type DropletDemoScene = 'message' | 'levels' | 'activity' | 'mixed' | 'long' | 'queue'

/** 插件页面可用的桥。用户点击时宿主直接带着功能码打开插件，不另发点击事件。 */
export interface DropletApi {
  notify(input: DropletNotifyInput): Promise<string>
  startActivity(input: DropletActivityInput): Promise<string>
  updateActivity(id: string, patch: DropletActivityPatch): Promise<boolean>
  endActivity(id: string, result?: DropletActivityResult): Promise<boolean>
}

/** 渲染页拿到的一条消息；来源由宿主绑定，只给显示用的名字与图标。 */
export interface DropletMessageItem {
  id: string
  /** 宿主发放的不透明句柄；渲染页只能用它指代这条消息。 */
  handle: string
  pluginName: string
  /** 已由宿主转成可显示的形式（data URL 或 enest:// 地址）；没有图标时缺省。 */
  icon?: string
  title: string
  body: string
  level: DropletLevel
  /** 0 表示常驻，直到用户关掉。 */
  durationMs: number
  /** 这条消息点击后能打开插件。 */
  actionable: boolean
  createdAt: number
}

/** 渲染页拿到的一条活动。 */
export interface DropletActivityItem {
  id: string
  handle: string
  pluginName: string
  icon?: string
  title: string
  /** 0 到 1；null 表示不确定进度。 */
  progress: number | null
  actionable: boolean
  createdAt: number
}

/** 渲染页 → 宿主的请求；字段在这里逐一校验，不接受透传对象。 */
export type DropletRequest =
  | { type: 'dismiss'; handle: string }
  | { type: 'open'; handle: string }
  /** 扩大时先让出空间，收小时等动画结束后再收窄原生窗口。 */
  | { type: 'measure'; width: number; height: number; finished: boolean }
  /** 收回动画结束，只能确认当前退场。 */
  | { type: 'settled'; handle: string }

export interface DropletRequestResult { ok: boolean; error?: string }

/** 仅标题或进度变化时复用已下发的图标、消息和外观。结构变化仍发送完整状态。 */
export type DropletEvent =
  | { type: 'state'; state: DropletState }
  | { type: 'progress'; revision: number; changes: Pick<DropletActivityItem, 'handle' | 'title' | 'progress'>[] }

export interface DropletState {
  revision: number
  /** 消息或最后一项活动的退场标识，防止上一次动画干扰新的内容。 */
  settlingHandle?: string
  /** 当前显示的那条消息；没有则为空。其余消息在宿主排队，这一条收起后再送。 */
  messages: DropletMessageItem[]
  activities: DropletActivityItem[]
  /** 有消息或活动时显示水滴，展开或收成小胶囊由用户控制。 */
  expanded: boolean
  /** 完整外观快照；渲染页用它设置主题、字体与动画档位，和主窗口保持一致。 */
  appearance: ResolvedAppearance
  /** 当前界面语言；水滴页没有设置桥，由宿主随状态下发。 */
  locale: 'zh-CN' | 'en-US'
}

/** 仅水滴渲染页可用；普通插件页与主题页没有此接口。 */
export interface DropletSurfaceApi {
  getState(): Promise<DropletState>
  onEvent(listener: (event: DropletEvent) => void): () => void
  request(request: DropletRequest): Promise<DropletRequestResult>
}
