/** 句柄只授予当前插件访问用户已选择的本地目标；`displayPath` 不构成授权。 */
export interface LocalFileHandle {
  id: string
  name: string
  kind: 'file' | 'directory'
  size: number
  displayPath: string
}

export interface LocalFilePickOptions {
  kind?: 'file' | 'directory' | 'any'
  multiple?: boolean
  /** 默认只读；写入能力由用户在选择目标时单独授权。 */
  access?: 'read' | 'write'
}

export type PluginInputContext = 'workbench' | 'terminal' | 'editor' | 'overlay'
/** 用户选定的单层新图片收件目录；路径及身份只保存在本机宿主。 */
export interface LocalImageInboxState { name: string | null; active: boolean }
export type LocalImageInboxEvent = { token: string; name: string } | { error: string }

/**
 * 持续目录授权的申请选项。`path` 只是插件给用户的建议，不构成授权：
 * 最终授权的是用户在原生目录选择框里确认的目录。`access` 默认只读。
 */
export interface LocalDirectoryGrantOptions {
  /** 独立授权槽，1～48 位英文字母、数字、短横线或下划线。省略时使用原来的单目录授权。 */
  key?: string
  /** 建议授权的绝对路径，选择框会预定位到这里 */
  path?: string
  /** 默认只读；`write` 由用户在选择框标题里单独看到并确认 */
  access?: 'read' | 'write'
  /** 插件说明用途，显示在确认框里 */
  purpose?: string
}
/** 持续目录授权的当前状态。`path` 只用于显示，不构成授权。 */
export interface LocalDirectoryGrantState {
  /** 命名授权通过 directory-grant:<key> 引用，真实句柄只存在于当前运行实例。 */
  key?: string
  /** 已授权目录的绝对路径；未授权时为 null */
  path: string | null
  writable: boolean
  /** 本实例里是否已能通过 `list` 读取；目录被替换或不可读时为 false */
  active: boolean
}

/** 已授权目标的只读监听事件。文件事件的 `relativePath` 只含该文件名。
 *  目录事件默认只含直接子项名，递归时是相对被监听目录的 `/` 分隔相对路径。 */
export type LocalFileWatchEvent =
  | { watchId: string; kind: 'changed' | 'created' | 'removed' | 'overflow'; relativePath?: string }
  | { watchId: string; kind: 'closed'; reason: 'released' | 'changed' | 'closed' }
