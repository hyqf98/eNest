import type { PluginPermission, PluginPermissionGrant } from '@shared/types/plugin/permissions'
import { PLUGIN_PERMISSIONS } from '@shared/types/plugin/permissions'

/**
 * 基础能力限于自身数据、宿主贡献或用户通过原生选择器授权的目标，
 * 不额外要求清单声明或弹窗。文件仍通过句柄校验目标、访问模式与运行实例，
 * 不能用原始路径充当授权。外部资源和系统级操作须按对应权限显式授权。
 */
export const BUILTIN_PLUGIN_CAPABILITIES = [
  'storage.local',
  'ui.setTitle',
  'ui.setIcon',
  'ui.setBadge',
  'ui.resize',
  'ui.toast',
  'log.write',
  'settings.register',
  'settings.page',
  'theme',
  'vault.write',
  'timer.background',
  'fs.read',
  'fs.write'
] as const satisfies readonly PluginPermission[]

const builtinCapabilities: ReadonlySet<string> = new Set(BUILTIN_PLUGIN_CAPABILITIES)

export function isBuiltinCapability(permission: string): boolean {
  return builtinCapabilities.has(permission)
}

/** 未列入基础清单的能力默认不受信任，不因新增名称而自动放行。 */
export function requiresUserConsent(permission: string): boolean {
  return !isBuiltinCapability(permission)
}

/** 授权界面只纳入已知的敏感能力和合法的授权状态。 */
export function filterPermissionGrants(value: unknown): Partial<Record<PluginPermission, PluginPermissionGrant>> {
  const result: Partial<Record<PluginPermission, PluginPermissionGrant>> = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result
  const entries = value as Record<string, unknown>
  for (const permission of PLUGIN_PERMISSIONS) {
    if (!requiresUserConsent(permission)) continue
    const grant = Object.hasOwn(entries, permission) ? entries[permission] : undefined
    if (grant === 'ask' || grant === 'allow' || grant === 'deny') result[permission] = grant
  }
  return result
}
