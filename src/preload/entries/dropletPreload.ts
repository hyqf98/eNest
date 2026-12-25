import { contextBridge, ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { DropletEvent, DropletRequest, DropletRequestResult, DropletState, DropletSurfaceApi } from '@shared/types/droplet'

/** 水滴渲染页只读得到消息、活动与外观，能上报的只有关闭、打开、尺寸与收回完成；是否采纳由宿主决定。 */
const api: DropletSurfaceApi = {
  getState: () => ipcRenderer.invoke(IpcChannels.DropletGetState),
  request: (request: DropletRequest) => ipcRenderer.invoke(IpcChannels.DropletRequest, request) as Promise<DropletRequestResult>,
  onEvent: listener => {
    const handle = (_event: Electron.IpcRendererEvent, event: DropletEvent): void => listener(event)
    ipcRenderer.on(IpcChannels.DropletEvent, handle)
    return () => { ipcRenderer.removeListener(IpcChannels.DropletEvent, handle) }
  }
}
contextBridge.exposeInMainWorld('enestDroplet', api)
