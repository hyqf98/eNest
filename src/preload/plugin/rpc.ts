import { ipcRenderer } from 'electron'
import type { McpErrorCode } from '@shared/types/mcp'
import * as IpcChannels from '@shared/types/ipc'
import { type PluginCallRequest, type PluginCallResult } from '@shared/types/ipc/pluginRpc'
import { pluginId } from './identity'

/** 统一调用入口：组装 PluginCallRequest，经 IPC 发送到主进程 pluginHandlers 分发 */
export async function call<T = unknown>(method: string, args: unknown[] = []): Promise<T> {
  const request: PluginCallRequest = {
    pluginId: pluginId(),
    method,
    args
  }
  const result = (await ipcRenderer.invoke(IpcChannels.PluginCall, request)) as PluginCallResult
  if (!result?.ok) {
    const error = new Error(result?.error || 'plugin call failed') as Error & { code?: McpErrorCode }
    if (result?.errorCode) error.code = result.errorCode
    throw error
  }
  return result.data as T
}
