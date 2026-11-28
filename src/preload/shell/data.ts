import { expectOk } from '@preload/bridges/result'
import type { NativeShellApi } from '@shared/types/shellApi'
import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { AppPaths, DataRootMigrationResult, OrphanDataClearResult, PluginDataClearResult, PluginDataUsage } from '@shared/types/appData'
import type { PickFileOptions } from '@shared/types/shell'

export const dataBridge = {
  getPaths: () => ipcRenderer.invoke(IpcChannels.ShellGetPaths) as Promise<AppPaths>,
  openPath: (path) => expectOk(ipcRenderer.invoke(IpcChannels.ShellOpenPath, path)),
  pickFile: (options?: PickFileOptions) =>
    ipcRenderer.invoke(IpcChannels.ShellPickFile, options) as Promise<string | null>,
  pickDirectory: () => ipcRenderer.invoke(IpcChannels.ShellPickDirectory) as Promise<string | null>,
  // 这三个通道直接透传结果：部分失败时渲染层需要完整的成功/失败清单，不能在桥里变成异常
  migrateDataRoot: targetRoot => ipcRenderer.invoke(IpcChannels.ShellMigrateDataRoot, targetRoot) as Promise<DataRootMigrationResult>,
  getPluginDataUsage: () => ipcRenderer.invoke(IpcChannels.ShellGetPluginDataUsage) as Promise<PluginDataUsage>,
  clearPluginData: pluginId => ipcRenderer.invoke(IpcChannels.ShellClearPluginData, pluginId) as Promise<PluginDataClearResult>,
  clearOrphanData: () => ipcRenderer.invoke(IpcChannels.ShellClearOrphanData) as Promise<OrphanDataClearResult>
} satisfies Pick<NativeShellApi, 
  | 'getPaths'
  | 'openPath'
  | 'pickFile'
  | 'pickDirectory'
  | 'migrateDataRoot'
  | 'getPluginDataUsage'
  | 'clearPluginData'
  | 'clearOrphanData'
>
