import { contextBridge, ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { NotificationClientApi } from '@shared/types/notification'

/** 普通壳页面只可请求显示或关闭通知，队列和通知浮层的状态由宿主持有。 */
export function exposeNotificationClient(): void {
  const api: NotificationClientApi = {
    show: options => ipcRenderer.invoke(IpcChannels.NotificationShow, options),
    dismiss: id => ipcRenderer.invoke(IpcChannels.NotificationDismiss, id)
  }
  contextBridge.exposeInMainWorld('enestNotifications', api)
}
