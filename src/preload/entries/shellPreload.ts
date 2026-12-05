import { contextBridge } from 'electron'
import { shellBridge } from '@preload/shell/bridge'
import { bindNativeInstallDrop } from '@preload/install/drop'
import { exposeNotificationClient } from '@preload/notifications/client'
import { exposePluginWindowBridge } from '@preload/chrome/pluginWindow'

// 完整的宿主管理桥只暴露给可信主壳；原生拖放与窗口能力仍走各自的通道。
contextBridge.exposeInMainWorld('enestShell', shellBridge)
exposePluginWindowBridge()
exposeNotificationClient()
bindNativeInstallDrop()
contextBridge.exposeInMainWorld('enestInstallNative', true)
