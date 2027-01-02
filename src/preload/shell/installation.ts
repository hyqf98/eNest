import { expectOk, unwrapOk } from '@preload/bridges/result'
import type { NativeShellApi } from '@shared/types/shellApi'
import { ipcRenderer, webUtils } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { InstallJobInfo } from '@shared/types/ipc/install'
import type { ShellEventPayload } from '@shared/types/ipc/shellEvents'
import type { UpdateStatePayload } from '@shared/types/ipc/update'
import type { MarketInstallOptions, MarketInstallResult } from '@shared/types/plugin/marketInstall'
import type { PluginSummary } from '@shared/types/plugin/market'
import type { Unsubscribe } from '@shared/types/pluginApi/system'

/** 主壳管理安装、卸载与更新；独立安装浮层不加载这些管理操作。 */
export const installationBridge = {
  uninstallPlugin: (pluginId: string, expectedVersion?: string) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellUninstallPlugin, pluginId, expectedVersion)),
  setPluginEnabled: (pluginId: string, enabled: boolean) =>
    unwrapOk<PluginSummary>(
      ipcRenderer.invoke(IpcChannels.ShellSetPluginEnabled, pluginId, enabled)
    ),
  installMarketPlugin: (pluginId: string, opts?: MarketInstallOptions) =>
    unwrapOk<MarketInstallResult>(
      ipcRenderer.invoke(IpcChannels.ShellInstallMarketPlugin, pluginId, opts)
    ),
  installPlugin: (sourcePath: string) =>
    unwrapOk<InstallJobInfo>(ipcRenderer.invoke(IpcChannels.ShellInstallPlugin, sourcePath)),
  getInstallQueue: () =>
    ipcRenderer.invoke(IpcChannels.ShellGetInstallQueue) as Promise<{
      active: InstallJobInfo[]
      waiting: InstallJobInfo[]
    }>,
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  checkForUpdates: () =>
    ipcRenderer.invoke(IpcChannels.ShellCheckUpdate) as Promise<UpdateStatePayload>,
  downloadUpdate: () =>
    ipcRenderer.invoke(IpcChannels.ShellDownloadUpdate) as Promise<UpdateStatePayload>,
  installUpdate: () =>
    ipcRenderer.invoke(IpcChannels.ShellInstallUpdate) as Promise<UpdateStatePayload>,
  getUpdateState: () =>
    ipcRenderer.invoke(IpcChannels.ShellGetUpdateState) as Promise<UpdateStatePayload>,
  onInstallProgress(cb): Unsubscribe {
    const handler = (_e: Electron.IpcRendererEvent, payload: ShellEventPayload) => {
      if (payload.type === 'install-progress') cb(payload)
    }
    ipcRenderer.on(IpcChannels.ShellEvent, handler)
    return () => ipcRenderer.removeListener(IpcChannels.ShellEvent, handler)
  }
} satisfies Pick<NativeShellApi, 
  | 'installMarketPlugin'
  | 'installPlugin'
  | 'getInstallQueue'
  | 'getPathForFile'
  | 'onInstallProgress'
  | 'uninstallPlugin'
  | 'setPluginEnabled'
  | 'checkForUpdates'
  | 'downloadUpdate'
  | 'installUpdate'
  | 'getUpdateState'
>
