import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { NativeShellApi, DOCK_METHODS } from '@shared/types/shellApi'
import type { OrbEventPayload, OrbRailState } from '@shared/types/ipc/orbRail'
import { expectOk } from '@preload/bridges/result'
import type { Unsubscribe } from '@shared/types/pluginApi/system'

/** 停靠球只需读取 Orb 状态和切换壳视图，不具备侧栏的插件操作。 */
export const dockBridge = {
  getOrbState: () =>
    ipcRenderer.invoke(IpcChannels.ShellGetOrbState) as Promise<OrbRailState>,
  onOrbEvent(cb): Unsubscribe {
    const handler = (
      _e: Electron.IpcRendererEvent,
      payload: OrbEventPayload
    ) => cb(payload)
    ipcRenderer.on(IpcChannels.ShellOrbEvent, handler)
    return () => ipcRenderer.removeListener(IpcChannels.ShellOrbEvent, handler)
  },
  setShellView: (view: string) =>
    expectOk(ipcRenderer.invoke(IpcChannels.ShellSetView, view))
} satisfies Pick<NativeShellApi, typeof DOCK_METHODS[number]>
