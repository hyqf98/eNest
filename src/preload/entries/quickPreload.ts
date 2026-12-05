import { contextBridge, ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { QuickHostBridge } from '@shared/types/shellApi'
import { quickControllerBridge } from '@preload/quick/controller'
import { bindNativeInstallDrop } from '@preload/install/drop'
import { exposePluginWindowBridge } from '@preload/chrome/pluginWindow'
import { exposeNotificationClient } from '@preload/notifications/client'

// Quick 壳控制器与各原生小桥独立暴露，不把主窗的设置和管理接口带入 Quick。
contextBridge.exposeInMainWorld('enestQuickHost', {
  ...quickControllerBridge, getLocale: () => ipcRenderer.invoke(IpcChannels.QuickGetLocale)
} satisfies QuickHostBridge)
exposePluginWindowBridge()
exposeNotificationClient()
bindNativeInstallDrop()
contextBridge.exposeInMainWorld('enestInstallNative', true)
