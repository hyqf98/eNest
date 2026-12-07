import { expectOk } from '@preload/bridges/result'
import type { NativeShellApi } from '@shared/types/shellApi'
import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { PluginDirtyState, PluginSaveSummary } from '@shared/types/ipc/pluginSave'
import type { PluginLaunchSetResult } from '@shared/types/shell'
import type { PluginMemorySnapshot } from '@shared/types/pluginMemory'

/** 可信壳的目录与插件运行管理接口；快捷键注册结果和诊断数据以宿主回执为准。 */
export const catalogBridge = {
  getPlugins: () => ipcRenderer.invoke(IpcChannels.ShellGetPlugins),
  getMarketStatus: (refresh = false) => ipcRenderer.invoke(IpcChannels.ShellGetMarketStatus, refresh),
  getPluginDiagnostics: () => ipcRenderer.invoke(IpcChannels.ShellGetPluginDiagnostics),
  getPluginMemorySnapshot: (force = false) => ipcRenderer.invoke(IpcChannels.ShellGetPluginMemorySnapshot, force) as Promise<PluginMemorySnapshot>,
  startPerformanceCapture: () => ipcRenderer.invoke(IpcChannels.ShellStartPerformanceCapture),
  getPerformanceCaptureState: () => ipcRenderer.invoke(IpcChannels.ShellGetPerformanceCaptureState),
  stopPerformanceCapture: () => ipcRenderer.invoke(IpcChannels.ShellStopPerformanceCapture),
  exportPerformanceCapture: (en = false) => ipcRenderer.invoke(IpcChannels.ShellExportPerformanceCapture, en === true),
  restoreTabs: (ids) => ipcRenderer.invoke(IpcChannels.ShellRestoreTabs, ids).then(() => undefined),
  openPlugin: (id: string, enter?: { code?: string; payload?: unknown }) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellOpenPlugin, id, enter)),
  stopPluginResources: pluginId => expectOk(ipcRenderer.invoke(IpcChannels.ShellStopPluginResources, pluginId)),
  hidePlugins: () => expectOk(ipcRenderer.invoke(IpcChannels.ShellHidePlugins)),
  getPluginShortcuts: () => ipcRenderer.invoke(IpcChannels.ShellGetPluginShortcuts),
  savePluginShortcut: input => ipcRenderer.invoke(IpcChannels.ShellSavePluginShortcut, input),
  removePluginShortcut: id => ipcRenderer.invoke(IpcChannels.ShellRemovePluginShortcut, id),
  probePluginShortcut: (accelerator, excludeId) => ipcRenderer.invoke(IpcChannels.ShellProbePluginShortcut, accelerator, excludeId),
  launchPluginShortcut: id => ipcRenderer.invoke(IpcChannels.ShellLaunchPluginShortcut, id),
  beginShortcutCapture: () => ipcRenderer.invoke(IpcChannels.ShellBeginShortcutCapture),
  endShortcutCapture: token => ipcRenderer.invoke(IpcChannels.ShellEndShortcutCapture, token),
  setPluginLaunch: (pluginId, patch) =>
    ipcRenderer.invoke(IpcChannels.ShellSetPluginLaunch, pluginId, patch) as Promise<PluginLaunchSetResult>,
  getPluginReadme: (pluginId: string) =>
    ipcRenderer.invoke(IpcChannels.ShellGetPluginReadme, pluginId) as Promise<string>,
  getPluginsDirty: () =>
    ipcRenderer.invoke(IpcChannels.ShellGetPluginsDirty) as Promise<PluginDirtyState>,
  saveAllPlugins: () =>
    ipcRenderer.invoke(IpcChannels.ShellSaveAllPlugins) as Promise<PluginSaveSummary>
} satisfies Pick<NativeShellApi, 
  | 'getPlugins'
  | 'getMarketStatus'
  | 'getPluginDiagnostics'
  | 'getPluginMemorySnapshot'
  | 'startPerformanceCapture'
  | 'getPerformanceCaptureState'
  | 'stopPerformanceCapture'
  | 'exportPerformanceCapture'
  | 'restoreTabs'
  | 'openPlugin'
  | 'stopPluginResources'
  | 'hidePlugins'
  | 'getPluginShortcuts'
  | 'savePluginShortcut'
  | 'removePluginShortcut'
  | 'probePluginShortcut'
  | 'launchPluginShortcut'
  | 'beginShortcutCapture'
  | 'endShortcutCapture'
  | 'setPluginLaunch'
  | 'getPluginReadme'
  | 'getPluginsDirty'
  | 'saveAllPlugins'
>
