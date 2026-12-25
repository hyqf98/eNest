import { contextBridge, ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { TrayPanelApi, TrayPanelEvent, TrayPanelRequest, TrayPanelResult, TrayPanelState } from '@shared/types/tray'

/** 托盘主文档通过受限请求调整卡片顺序和布局。子框只持有卡片桥，不接触此接口。 */
const api: TrayPanelApi = {
  getState: () => ipcRenderer.invoke(IpcChannels.TrayPanelGetState),
  request: (request: TrayPanelRequest) => ipcRenderer.invoke(IpcChannels.TrayPanelRequest, request) as Promise<TrayPanelResult>,
  onEvent: listener => {
    const handle = (_event: Electron.IpcRendererEvent, event: TrayPanelEvent): void => listener(event)
    ipcRenderer.on(IpcChannels.TrayPanelEvent, handle)
    return () => { ipcRenderer.removeListener(IpcChannels.TrayPanelEvent, handle) }
  }
}
contextBridge.exposeInMainWorld('enestTrayPanel', api)
