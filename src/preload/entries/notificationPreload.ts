import { contextBridge, ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { NotificationOverlayApi, NotificationOverlayState } from '@shared/types/notification'

/** 浮层订阅宿主通知队列并回报内容尺寸，不具备通知客户端的创建能力。 */
const api: NotificationOverlayApi = {
  getState: () => ipcRenderer.invoke(IpcChannels.NotificationState),
  onState(listener) {
    const handler = (_event: Electron.IpcRendererEvent, state: NotificationOverlayState) => listener(state)
    ipcRenderer.on(IpcChannels.NotificationState, handler)
    return () => ipcRenderer.removeListener(IpcChannels.NotificationState, handler)
  },
  dismiss: id => ipcRenderer.invoke(IpcChannels.NotificationDismiss, id),
  measure: (width, height) => ipcRenderer.send(IpcChannels.NotificationMeasure, width, height),
  openLink: url => ipcRenderer.invoke(IpcChannels.NotificationOpenLink, url)
}
contextBridge.exposeInMainWorld('enestNotificationOverlay', api)
