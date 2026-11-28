import { exposePluginWindowBridge } from '@preload/bridges/pluginWindow'
import { exposeNotificationClient } from '@preload/bridges/notificationClient'
import { bindNativeInstallDrop } from '@preload/bridges/installDrop'

// Detached windows intentionally receive no shell settings or plugin-management API.
exposePluginWindowBridge()
exposeNotificationClient()
bindNativeInstallDrop()
