/// <reference types="vite/client" />

/**
 * 声明各渲染文档的可选 preload 桥接；每个表面只能使用自身获得的受限能力。
 * 没有原生桥接时，只有 DEV 浏览器预览可以加载独立夹具。
 */
interface Window {
  /** preload 桥接的 shell 能力；仅 DEV 浏览器预览可在缺失时使用独立夹具。 */
  enestShell?: import('@shared/types/shellApi').ShellApi
  enestQuickHost?: import('@shared/types/shellApi').QuickHostBridge
  enestBuiltinChrome?: import('@shared/types/shellApi').BuiltinChromeBridge
  enestChrome?: import('@shared/types/themeChrome').ThemeChromeApi
  enestSettings?: import('@shared/types/themeSettings').EnestSettingsApi
  enestWindows?: import('@shared/types/plugin-window').PluginWindowsApi
  enestNotifications?: import('@shared/types/notification').NotificationClientApi
  enestNotificationOverlay?: import('@shared/types/notification').NotificationOverlayApi
  enestPermissionGuide?: import('@shared/types/permissionGuide').PermissionGuideApi
}
