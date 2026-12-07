/** 宿主能力标识；基础能力直接可用，敏感能力需在 manifest 声明并取得用户授权。 */
export type PluginPermission =
  | 'backend.node'
  | 'service.listen'
  | 'clipboard.read'
  | 'clipboard.write'
  | 'clipboard.readImage'
  | 'clipboard.writeImage'
  | 'clipboard.history'
  | 'clipboard.paste'
  | 'timer.background'
  | 'screen.capture'
  | 'screen.record'
  | 'pin.create'
  | 'net.fetch'
  | 'shell.openExternal'
  | 'launcher.access'
  | 'web.login'
  | 'storage.local'
  | 'notify'
  | 'ui.setTitle'
  | 'ui.setIcon'
  | 'ui.setBadge'
  | 'ui.resize'
  | 'ui.toast'
  | 'log.write'
  | 'settings.register'
  | 'settings.page'
  | 'hotkey'
  | 'contribute'
  | 'vault.write'
  | 'net.database'
  | 'net.database.query'
  | 'net.database.schema'
  | 'net.messaging'
  | 'net.messaging.read'
  | 'net.messaging.admin'
  | 'net.socket'
  | 'fs.rename'
  | 'fs.read'
  | 'fs.write'
  | 'sys.control'
  | 'sys.sshAgent'
  | 'sys.inspect'
  | 'theme'

/**
 * 权限白名单全列表（与 PluginPermission 联合类型一一对应）。
 * 运行时 manifest 校验用；新增权限时同步：联合类型 + 此常量 +
 * eNest_plugin/docs/plugin-manifest.schema.json 的 permissions 枚举。
 */
export const PLUGIN_PERMISSIONS: readonly PluginPermission[] = [
  'backend.node',
  'service.listen',
  'clipboard.read',
  'clipboard.write',
  'clipboard.readImage',
  'clipboard.writeImage',
  'clipboard.history',
  'clipboard.paste',
  'timer.background',
  'screen.capture',
  'screen.record',
  'pin.create',
  'net.fetch',
  'shell.openExternal',
  'launcher.access',
  'web.login',
  'storage.local',
  'notify',
  'ui.setTitle',
  'ui.setIcon',
  'ui.setBadge',
  'ui.resize',
  'ui.toast',
  'log.write',
  'settings.register',
  'settings.page',
  'hotkey',
  'contribute',
  'vault.write',
  'net.database',
  'net.database.query',
  'net.database.schema',
  'net.messaging',
  'net.messaging.read',
  'net.messaging.admin',
  'net.socket',
  'fs.rename',
  'fs.read',
  'fs.write',
  'sys.control',
  'sys.sshAgent',
  'sys.inspect',
  'theme'
]

/**
 * 敏感权限授权三态（壳层用户决策，持久化于 SettingsStore.plugins 段）：
 * - allow：静默放行
 * - ask：调用时由主进程原生对话框确认（敏感权限缺省值）
 * - deny：静默拒绝；基础能力不受此授权表控制
 */
export type PluginPermissionGrant = 'allow' | 'ask' | 'deny'
