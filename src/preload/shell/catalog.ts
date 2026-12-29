import { expectOk, unwrapOk } from '@preload/bridges/result'
import type { DevDebugStartResult } from '@shared/types/plugin/development'
import type { NativeShellApi } from '@shared/types/shellApi'
import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { PluginDirtyState, PluginSaveSummary } from '@shared/types/ipc/pluginSave'
import type { PluginLaunchSetResult } from '@shared/types/shell'
import type { PluginMemorySnapshot } from '@shared/types/pluginMemory'
import type { PerformanceFrame } from '@shared/types/performance'

/** 可信壳的目录与插件运行管理接口；快捷键注册结果和诊断数据以宿主回执为准。 */
export const catalogBridge = {
  getPlugins: () => ipcRenderer.invoke(IpcChannels.ShellGetPlugins),
  getMarketStatus: (refresh = false) => ipcRenderer.invoke(IpcChannels.ShellGetMarketStatus, refresh),
  getPluginDiagnostics: () => ipcRenderer.invoke(IpcChannels.ShellGetPluginDiagnostics),
  getPluginMemorySnapshot: (force = false) => ipcRenderer.invoke(IpcChannels.ShellGetPluginMemorySnapshot, force) as Promise<PluginMemorySnapshot>,
  /** 先登记监听再订阅：主进程从订阅那一刻起才发，早于监听的推送会丢。退订后主进程停止采样。 */
  onPerformanceFrame(cb: (frame: PerformanceFrame) => void) {
    const handler = (_e: Electron.IpcRendererEvent, frame: PerformanceFrame) => cb(frame)
    ipcRenderer.on(IpcChannels.ShellPerformanceEvent, handler)
    void ipcRenderer.invoke(IpcChannels.ShellPerformanceSubscribe).catch(() => {/* 离开设置页或宿主不支持时静默 */ })
    return () => {
      ipcRenderer.removeListener(IpcChannels.ShellPerformanceEvent, handler)
      void ipcRenderer.invoke(IpcChannels.ShellPerformanceUnsubscribe).catch(() => {/* 同上 */ })
    }
  },
  startPerformanceCapture: () => ipcRenderer.invoke(IpcChannels.ShellStartPerformanceCapture),
  getPerformanceCaptureState: () => ipcRenderer.invoke(IpcChannels.ShellGetPerformanceCaptureState),
  stopPerformanceCapture: () => ipcRenderer.invoke(IpcChannels.ShellStopPerformanceCapture),
  exportPerformanceCapture: (en = false) => ipcRenderer.invoke(IpcChannels.ShellExportPerformanceCapture, en === true),
  restoreTabs: (ids) => ipcRenderer.invoke(IpcChannels.ShellRestoreTabs, ids).then(() => undefined),
  openPlugin: (id, enter, intent) => {
    const request = ipcRenderer.invoke(IpcChannels.ShellOpenPlugin, id, enter, intent)
    return intent === 'debug' ? unwrapOk<DevDebugStartResult>(request) : expectOk(request)
  },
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
  | 'onPerformanceFrame'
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
