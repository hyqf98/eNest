/**
 * 宿主只持有崩溃或切换提供者后仍需重放的目录/详情导航。
 * 市场与已安装筛选、分类和搜索范围都留在提供者本地，不扩成宿主路由。
 */
export type WorkspacePage = 'catalog' | 'detail'
export type WorkspaceRoute =
  | { page: 'catalog' }
  | { page: 'detail'; pluginId: string }

/** 回执必须匹配本次导航的请求 ID 和页面代次；过期回执不确认新页面。 */
export interface WorkspaceNavigationAck {
  generation: number
  requestId: string
  ok: boolean
}
