import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { NativeShellApi, RAIL_METHODS } from '@shared/types/shellApi'
import { expectOk } from '@preload/bridges/result'
import { dockBridge } from './dock'

/** 在停靠球能力上增加侧栏导航和标签操作；布局最终以原生窗口状态为准。 */
export const railBridge = {
  ...dockBridge,
  goHome: () => expectOk(ipcRenderer.invoke(IpcChannels.ShellGoHome)),
  activatePlugin: (tabId: string) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellActivatePlugin, tabId)),
  closePlugin: (tabId: string) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellClosePlugin, tabId)),
  setOrbRailExpanded: (expanded: boolean) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellSetOrbRailExpanded, expanded)),
  setOrbDock: (dock: 'left' | 'right') =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellSetOrbDock, dock)),
  setOrbRailCaption: (open: boolean) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellSetOrbRailCaption, open)),
  activateRailContribution: id => ipcRenderer.invoke(IpcChannels.ShellActivateRailContribution, id)
} satisfies Pick<NativeShellApi, typeof RAIL_METHODS[number]>
