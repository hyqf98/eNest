/** 装配普通插件页的公开能力与生命周期事件；调用授权和资源归属仍由主进程校验。 */
import type { Listener, PluginEnterEvent, PluginOutEvent, PluginBeforeCloseEvent, PluginModeChangeEvent } from '@shared/types/pluginApi/events'
import type { EnestPluginApi } from '@shared/types/pluginApi'
import { call } from './rpc'
import { registerMcpHandlers } from './mcp'
import { getActivationContext, registerActivationHandlers } from './activation'
import { getLaunchMode, onPluginEvent, offPluginEvent } from './events'
import { enterCodeFromQuery, pluginId } from './identity'
import { uiApi } from './ui'
import { contributionApi } from './contributions'
import { storageApi } from './storage'
import { captureApi, systemApi } from './system'
import { networkApi } from './network'
import { dropletApi } from './droplet'

export const pluginPageApi: EnestPluginApi = {
  launch: { getContext: getActivationContext, registerHandlers: registerActivationHandlers },
  mcp: { registerHandlers: registerMcpHandlers },
  ...uiApi,
  ...contributionApi,
  ...storageApi,
  ...captureApi,
  ...networkApi,
  ...systemApi,
  droplet: dropletApi,
  on: onPluginEvent,
  off: offPluginEvent,

  onEnter(cb) {
    const handler: Listener = (data) => cb(data as PluginEnterEvent)
    onPluginEvent('enter', handler)
    return () => offPluginEvent('enter', handler)
  },
  onOut(cb) {
    const handler: Listener = (data) => cb(data as PluginOutEvent)
    onPluginEvent('out', handler)
    return () => offPluginEvent('out', handler)
  },
  runtime: { acquireActivity: (reason) => call<string>('runtime.acquire', [reason]), releaseActivity: (token) => call<void>('runtime.release', [token]) },
  backend: { call: (method, args = [], options = {}) => call('backend.call', [method, args, options]), stop: () => call('backend.stop') },
  service: { status: () => call('service.status') },
  onBeforeSuspend(cb) {
    onPluginEvent('beforeSuspend', cb)
    return () => offPluginEvent('beforeSuspend', cb)
  },
  onBeforeClose(cb) {
    // 透传 cb 的返回值：返回 Promise 时 dispatch 侧据此等待 settle 再 ack
    const handler: Listener = (data) => cb(data as PluginBeforeCloseEvent)
    onPluginEvent('beforeClose', handler)
    return () => offPluginEvent('beforeClose', handler)
  },
  onDestroy(cb) {
    const handler: Listener = () => cb()
    onPluginEvent('destroy', handler)
    return () => offPluginEvent('destroy', handler)
  },
  getPluginId: () => pluginId(),
  getEnterCode: () => enterCodeFromQuery(),
  getLaunchMode,
  onModeChange(cb) {
    const handler: Listener = (data) => cb((data as PluginModeChangeEvent).mode)
    onPluginEvent('mode-change', handler)
    return () => offPluginEvent('mode-change', handler)
  }
}
