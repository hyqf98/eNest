import type { McpErrorCode, McpToolDeclaration } from './mcp'

export interface McpConfiguration { enabled: boolean; port: number }
export interface McpCatalogTool extends McpToolDeclaration { pluginId: string; pluginName: string }
/** 设置页专用投影：多一个 enabled，被关掉的工具也要列出来，否则关掉就点不回来。 */
export interface McpCatalogToolState extends McpCatalogTool { enabled: boolean }
export interface McpCatalogQuery { pluginId?: string; query?: string; cursor?: string; limit?: number }
export interface McpCatalogPage { tools: McpCatalogTool[]; nextCursor?: string }
export interface McpCatalogStatePage {
  tools: McpCatalogToolState[]
  nextCursor?: string
  /** 当前开关表（只含有内容的插件）；设置页据此区分「插件级关闭」与「逐个关掉」。 */
  switches: import('./mcpToolSwitch').McpToolSwitchSettings
}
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
