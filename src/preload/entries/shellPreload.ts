import { contextBridge } from 'electron'
import { shellBridge } from '@preload/shell/bridge'
import { bindNativeInstallDrop } from '@preload/bridges/installDrop'
import { exposeNotificationClient } from '@preload/bridges/notificationClient'
import { exposePluginWindowBridge } from '@preload/bridges/pluginWindow'

contextBridge.exposeInMainWorld('enestShell', shellBridge)
exposePluginWindowBridge()
exposeNotificationClient()
bindNativeInstallDrop()
contextBridge.exposeInMainWorld('enestInstallNative', true)
