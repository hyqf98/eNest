import { expectOk } from '@preload/bridges/result'
import type { NativeShellApi } from '@shared/types/shellApi'
import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { AppPaths, DataRootMigrationResult, OrphanDataClearResult, PluginDataClearResult, PluginDataExportResult, PluginDataUsage } from '@shared/types/appData'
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
  clearPluginData: (pluginId, revision) => ipcRenderer.invoke(IpcChannels.ShellClearPluginData, pluginId, revision) as Promise<PluginDataClearResult>,
  clearOrphanData: revision => ipcRenderer.invoke(IpcChannels.ShellClearOrphanData, revision) as Promise<OrphanDataClearResult>,
  // 导出结果同样透传：部分插件失败时界面要逐条展示原因。
  exportPluginData: pluginIds => ipcRenderer.invoke(IpcChannels.ShellExportPluginData, pluginIds) as Promise<PluginDataExportResult>
} satisfies Pick<NativeShellApi, 
  | 'getPaths'
  | 'openPath'
  | 'pickFile'
  | 'pickDirectory'
  | 'migrateDataRoot'
  | 'getPluginDataUsage'
  | 'clearPluginData'
  | 'clearOrphanData'
  | 'exportPluginData'
>
