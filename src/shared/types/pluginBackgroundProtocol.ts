/** 搜索取消沿用原请求 ID，只发出取消信号，不等于请求已完成。 */
export type BackgroundRequest =
  | { id: number; kind: 'event'; event: string; data: unknown }
  | { id: number; kind: 'call'; method: string; args: unknown[] }
  | { id: number; kind: 'search'; query: string; limit: number; deadlineAt?: number }
  | { id: number; kind: 'cancel-search' }

export interface BackgroundResponse {
  id: number
  ok: boolean
  data?: unknown
  error?: string
}

/** 主进程与预加载一致使用 JSON 编码后的字节数限制。 */
export const BACKGROUND_MESSAGE_LIMIT = 48 * 1024 * 1024
