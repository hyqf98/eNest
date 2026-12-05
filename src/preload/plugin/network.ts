import type { Listener } from '@shared/types/pluginApi/events'
import type { NetDataEvent, NetCloseEvent, NetChunkEvent, NetSocketHandle, NetWsEndpoint, NetSocketListItem, NetFetchResult } from '@shared/types/pluginApi/network'
import type { EnestPluginApi } from '@shared/types/pluginApi'
import { call } from './rpc'
import { onPluginEvent, offPluginEvent } from './events'

/** 网络能力只转发参数、连接 ID 和事件；连接归属、权限与代理均由主进程处理。 */
export const networkApi = {
  net: {
    fetch: (req: {
      url: string
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
      headers?: Record<string, string>
      body?: string
      bodyBase64?: string
      auth?: { secretRef: string; header?: string; scheme?: 'bearer' | 'raw' }
      timeoutMs?: number
      stream?: boolean
    }) => call<NetFetchResult>('net.fetch', [req]),
    websocket: {
      connect: input => call<{ socketId: string }>('net.websocket.connect', [input]),
      send: (socketId, data, binary = false) => call<{ sent: number }>('net.websocket.send', [socketId, data, binary]),
      close: socketId => call<boolean>('net.websocket.close', [socketId]),
      onMessage(cb) {
        const handler: Listener = data => cb(data as { socketId: string; data: string; binary: boolean })
        onPluginEvent('net.websocket.message', handler)
        return () => offPluginEvent('net.websocket.message', handler)
      },
      onClose(cb) {
        const handler: Listener = data => cb(data as { socketId: string; code: number; reason: string })
        onPluginEvent('net.websocket.close', handler)
        return () => offPluginEvent('net.websocket.close', handler)
      }
    },
    socket: {
      connect: (input: {
        sessionId?: string
        host: string
        port: number
        tls?: boolean
        timeoutMs?: number
      }) => call<NetSocketHandle>('net.socket.connect', [input]),
      send: (socketId, data, encoding = 'utf8') =>
        call<{ sent: number }>('net.socket.send', [socketId, data, encoding]),
      close: (socketId: string) => call<boolean>('net.socket.close', [socketId]),
      list: () => call<NetSocketListItem[]>('net.socket.list'),
      serveWs: (socketId: string) => call<NetWsEndpoint>('net.socket.serveWs', [socketId])
    },
    onNetData(cb) {
      const handler: Listener = (data) => {
        const p = data as NetDataEvent
        if (p && typeof p === 'object' && typeof p.socketId === 'string' && typeof p.chunk === 'string') cb(p)
      }
      onPluginEvent('net.data', handler)
      return () => offPluginEvent('net.data', handler)
    },
    onNetClose(cb) {
      const handler: Listener = (data) => {
        const p = data as NetCloseEvent
        if (p && typeof p === 'object' && typeof p.socketId === 'string') cb(p)
      }
      onPluginEvent('net.close', handler)
      return () => offPluginEvent('net.close', handler)
    },
    onChunk(cb) {
      const handler: Listener = (data) => {
        const p = data as NetChunkEvent
        if (p && typeof p === 'object' && typeof p.reqId === 'string') cb(p)
      }
      onPluginEvent('net.chunk', handler)
      return () => offPluginEvent('net.chunk', handler)
    },
  }
} satisfies Pick<EnestPluginApi, 'net'>
