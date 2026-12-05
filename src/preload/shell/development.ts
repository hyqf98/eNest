import { expectOk, unwrapOk } from '@preload/bridges/result'
import type { NativeShellApi } from '@shared/types/shellApi'
import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { MissingDevPlugin } from '@shared/types/ipc/development'
import type { PluginCallTraceEntry } from '@shared/types/ipc/pluginRpc'
import type { DevPluginLoadOptions } from '@shared/types/plugin/development'
import type { PluginSummary } from '@shared/types/plugin/market'

/** 开发加载、热重载与调用追踪仅供可信壳，不能由插件文档调用。 */
export const developmentBridge = {
  loadDevPlugin: (dirPath: string, options?: DevPluginLoadOptions) =>
    unwrapOk<PluginSummary>(ipcRenderer.invoke(IpcChannels.ShellLoadDevPlugin, dirPath, options)),
  forgetDevPlugin: (pluginId: string) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellForgetDevPlugin, pluginId)),
  reloadPlugin: (pluginId: string) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellReloadPlugin, pluginId)),
  setDevKillOnHide: (pluginId: string, enabled?: boolean) =>
    unwrapOk<boolean>(ipcRenderer.invoke(IpcChannels.ShellSetDevKillOnHide, pluginId, enabled)),
  openDevTools: (pluginId: string) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellOpenDevTools, pluginId)),
  getPluginCallTrace: () =>
    ipcRenderer.invoke(IpcChannels.ShellGetPluginTrace) as Promise<PluginCallTraceEntry[]>,
  listMissingDevPlugins: () =>
    ipcRenderer.invoke(IpcChannels.ShellListMissingDevPlugins) as Promise<MissingDevPlugin[]>
} satisfies Pick<NativeShellApi, 
  | 'loadDevPlugin'
  | 'forgetDevPlugin'
  | 'reloadPlugin'
  | 'setDevKillOnHide'
  | 'openDevTools'
  | 'getPluginCallTrace'
  | 'listMissingDevPlugins'
>
