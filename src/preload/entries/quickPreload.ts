import { contextBridge, ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { QuickHostBridge } from '@shared/types/shellApi'
import { quickControllerBridge } from '@preload/quick/controller'
import { bindNativeInstallDrop } from '@preload/bridges/installDrop'
import { exposePluginWindowBridge } from '@preload/bridges/pluginWindow'
import { exposeNotificationClient } from '@preload/bridges/notificationClient'

contextBridge.exposeInMainWorld('enestQuickHost', {
  ...quickControllerBridge, getLocale: () => ipcRenderer.invoke(IpcChannels.QuickGetLocale)
} satisfies QuickHostBridge)
exposePluginWindowBridge()
exposeNotificationClient()
bindNativeInstallDrop()
contextBridge.exposeInMainWorld('enestInstallNative', true)
