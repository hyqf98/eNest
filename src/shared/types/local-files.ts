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
