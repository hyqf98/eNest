import { quickControllerBridge } from '@preload/quick/controller'
import { railBridge } from '@preload/chrome/rail'
import { expectOk } from '@preload/bridges/result'
import type { NativeShellApi } from '@shared/types/shellApi'
import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { ApplicationScanResult, QuickHotkeyApplyResult, QuickHotkeyConfig, QuickHotkeyPatch } from '@shared/types/quick'
import { catalogBridge } from './catalog'
import { appearanceBridge } from './appearance'
import { developmentBridge } from './development'
import { settingsBridge } from './settings'
import { dataBridge } from './data'
import { installationBridge } from './installation'
import { accountsBridge } from './accounts'
import { logBridge } from './logs'

/** 仅为主壳组装完整宿主接口；隔离入口应按角色装配各自子集。 */
export const shellBridge: NativeShellApi = {
  ...quickControllerBridge,
  ...railBridge,
  ...catalogBridge,
  ...appearanceBridge,
  ...developmentBridge,
  ...settingsBridge,
  ...dataBridge,
  ...installationBridge,
  ...accountsBridge,
  ...logBridge,
  getMcpStatus: () => ipcRenderer.invoke(IpcChannels.ShellMcpStatus),
  configureMcp: input => ipcRenderer.invoke(IpcChannels.ShellMcpConfigure, input),
  copyMcpConnectionConfig: () => ipcRenderer.invoke(IpcChannels.ShellMcpCopyConnection),
  listMcpTools: query => ipcRenderer.invoke(IpcChannels.ShellMcpCatalog, query),
  listMcpToolStates: query => ipcRenderer.invoke(IpcChannels.ShellMcpToolStates, query),
  setMcpToolSwitch: patch => ipcRenderer.invoke(IpcChannels.ShellMcpSetToolSwitch, patch),
  listTrayContributions: () => ipcRenderer.invoke(IpcChannels.ShellTrayList),
  previewTrayPanel: () => ipcRenderer.invoke(IpcChannels.ShellTrayPreview),
  setTraySwitch: patch => ipcRenderer.invoke(IpcChannels.ShellTraySetSwitch, patch),
  setTrayCardOrder: patch => ipcRenderer.invoke(IpcChannels.ShellTraySetCardOrder, patch),
  runDropletDemo: scene => ipcRenderer.invoke(IpcChannels.ShellDropletDemo, scene),
  openExternal: url => ipcRenderer.invoke(IpcChannels.ShellOpenExternal, url),
  setPluginInset: (left: number) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellSetPluginInset, left)),
  setPluginTopInset: (top: number) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellSetPluginTopInset, top)),
  syncOrbState: (state) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellSyncOrbState, state)),
  setHomeVisible: (visible, mode) => ipcRenderer.invoke(IpcChannels.ShellSetHomeVisible, visible, mode) as Promise<void>,
  getHomeTransitionFrame: direction => ipcRenderer.invoke(IpcChannels.ShellGetHomeTransitionFrame, direction) as Promise<ArrayBuffer | null>,
  reportFirstPaint: () => ipcRenderer.send(IpcChannels.ShellFirstPaint),
  reportStartupState: state => ipcRenderer.send(IpcChannels.ShellStartupState, state),
  waitForStartup: () => ipcRenderer.invoke(IpcChannels.ShellWaitForStartup),
  quitApp: () => ipcRenderer.send(IpcChannels.ShellQuit),
  navigateWorkspace: route => ipcRenderer.invoke(IpcChannels.ShellNavigateWorkspace, route) as Promise<void>,
  retryHome: target => ipcRenderer.invoke(IpcChannels.ShellRetryHome, target) as Promise<void>,
  getHomeState: () => ipcRenderer.invoke(IpcChannels.ShellGetHomeState),
  openInstallPanel: () => ipcRenderer.send(IpcChannels.InstallSurfaceOpen),
  openNativeModal: request => ipcRenderer.invoke(IpcChannels.ModalOpen, request),
  systemNotify: async (title: string, body?: string) => {
    await expectOk(ipcRenderer.invoke(IpcChannels.ShellSystemNotify, title, body))
  },
  minimizeWindow: () => ipcRenderer.send(IpcChannels.WindowMinimize),
  maximizeWindow: () => ipcRenderer.send(IpcChannels.WindowMaximize),
  closeWindow: () => ipcRenderer.send(IpcChannels.WindowClose),
  quickToggle: () => ipcRenderer.invoke(IpcChannels.QuickToggle).then(() => undefined),
  quickScanApps: (force?: boolean) =>
    ipcRenderer.invoke(IpcChannels.QuickScanApps, { force }) as Promise<ApplicationScanResult>,
  quickGetConfig: () =>
    ipcRenderer.invoke(IpcChannels.QuickGetConfig) as Promise<QuickHotkeyConfig>,
  quickSetHotkeys: (payload: QuickHotkeyPatch) => ipcRenderer.invoke(IpcChannels.QuickSetHotkeys, payload) as Promise<QuickHotkeyApplyResult>,
  quickProbeHotkey: (acc: string) =>
    ipcRenderer.invoke(IpcChannels.QuickProbeHotkey, { acc }) as Promise<
      import('@shared/types/quick').QuickHotkeyProbeResult
    >,
}

