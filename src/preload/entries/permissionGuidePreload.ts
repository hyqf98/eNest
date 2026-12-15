import { contextBridge, ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { PermissionGuideApi, PermissionGuideState } from '@shared/types/permissionGuide'

/** 底部授权浮条只读取宿主下发的应用信息，并请求原生拖动、打开设置或关闭自身。 */
const api: PermissionGuideApi = {
  getState: () => ipcRenderer.invoke(IpcChannels.PermissionGuideState),
  onState(listener) {
    const handler = (_event: Electron.IpcRendererEvent, state: PermissionGuideState) => listener(state)
    ipcRenderer.on(IpcChannels.PermissionGuideState, handler)
    return () => ipcRenderer.removeListener(IpcChannels.PermissionGuideState, handler)
  },
  drag: () => { ipcRenderer.send(IpcChannels.PermissionGuideDrag) },
  openSettings: () => { ipcRenderer.send(IpcChannels.PermissionGuideOpenSettings) },
  close: () => { ipcRenderer.send(IpcChannels.PermissionGuideClose) }
}
contextBridge.exposeInMainWorld('enestPermissionGuide', api)
