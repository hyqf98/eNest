/** net.socket 数据事件（enest.net.onNetData / enest.on('net.data')） */
export type NetDataEvent = {
  socketId: string
  /** base64 编码的分片（64KB / 20ms 双阈值节流合并） */
  chunk: string
}

/** net.socket 关闭事件（enest.net.onNetClose / enest.on('net.close')） */
export type NetCloseEvent = {
  socketId: string
  reason: string
}

/** net.fetch 流式分片事件（enest.net.onChunk / enest.on('net.chunk')） */
export type NetChunkEvent = {
  reqId: string
  /** base64（流式响应）或 utf8 文本（SSE data: 行） */
  chunk: string
  done?: boolean
  error?: string
}

/** net.socket.connect 返回 */
export type NetSocketHandle = {
  socketId: string
}

/** net.socket.serveWs 返回：插件页内 new WebSocket(url) 直连 */
export type NetWsEndpoint = {
  url: string
  /** 一次性 token（已含在 url query；单独暴露便于自定义拼装） */
  token: string
  port: number
}

/** net.socket.list 条目 */
export type NetSocketListItem = {
  socketId: string
  host: string
  port: number
  tls: boolean
  sessionId?: string
  status: string
  openedAt: number
  rxBytes: number
  txBytes: number
  ws?: { port: number; url: string } | null
}

/** net.fetch 返回（stream:true 时 body 为空、分片走 net.chunk） */
export type NetFetchResult = {
  status: number
  headers: Record<string, string>
  body: string
  streamed?: boolean
  reqId?: string
}
