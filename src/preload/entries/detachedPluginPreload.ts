import { exposePluginWindowBridge } from '@preload/chrome/pluginWindow'
import { exposeNotificationClient } from '@preload/notifications/client'
import { bindNativeInstallDrop } from '@preload/install/drop'

// 独立窗壳只获得窗口、通知和原生拖入桥，不接触宿主设置或插件管理。
exposePluginWindowBridge()
exposeNotificationClient()
bindNativeInstallDrop()
