import type { McpErrorCode, McpToolDeclaration } from './mcp'

export interface McpConfiguration { enabled: boolean; port: number }
export interface McpCatalogTool extends McpToolDeclaration { pluginId: string; pluginName: string }
export interface McpCatalogQuery { pluginId?: string; query?: string; cursor?: string; limit?: number }
export interface McpCatalogPage { tools: McpCatalogTool[]; nextCursor?: string }
/** 只记录调用状态和耗时，不把工具入参或结果放进设置页日志。 */
export interface McpCallRecord {
  requestId: string
  startedAt: number
  source: string
  pluginId: string
  toolId: string
  status: 'success' | 'error' | 'cancelled'
  durationMs: number
  errorCode?: McpErrorCode
}
export interface McpStatus {
  configuration: McpConfiguration
  state: 'disabled' | 'starting' | 'running' | 'error'
  endpoint: string
  error?: string
  recentCalls: McpCallRecord[]
}
