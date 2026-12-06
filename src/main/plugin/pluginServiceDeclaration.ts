/**
 * 常驻服务的清单声明解析与期望状态判定（纯逻辑，不依赖 Electron）。
 * 服务进程的拉起与回收在 pluginServiceRuntime.ts；这里只回答两个问题：
 * 「这个插件的清单声明了合法的服务吗」和「用户现在是否希望它运行」。
 */
import type { PluginManifest } from '@shared/types/plugin/manifest'
import type { PluginServiceDeclaration } from '@shared/types/plugin/backend'
import { isPluginSettingKey } from '@shared/plugin/settingsKeys'

/** 与 pluginServiceRuntime 复用的声明形状；manifest 已经过 schema，这里仍按不可信输入复核。 */
export function parseServiceDeclaration(value: unknown): PluginServiceDeclaration | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (typeof record.name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(record.name)) return null
  // 开关键必填：常驻必须是用户的显式选择，没有开关的服务无法被开启，按不合法处理。
  if (typeof record.setting !== 'string' || !isPluginSettingKey(record.setting) || record.setting.length > 128) return null
  const defaultPort = record.defaultPort
  if (defaultPort !== undefined && (typeof defaultPort !== 'number' || !Number.isSafeInteger(defaultPort) || defaultPort < 1 || defaultPort > 65535)) return null
  const loopbackOnly = record.loopbackOnly === undefined ? true : record.loopbackOnly
  if (typeof loopbackOnly !== 'boolean') return null
  return {
    name: record.name, setting: record.setting, loopbackOnly,
    ...(defaultPort === undefined ? {} : { defaultPort })
  }
}

/** 清单里声明的服务；形状不合法时返回 null（安装校验已拒绝，这里是运行时兜底）。 */
export function serviceDeclarationOf(manifest: PluginManifest | null | undefined): PluginServiceDeclaration | null {
  return parseServiceDeclaration(manifest?.backend?.service)
}

/** 清单是否同时声明了服务所需的两项权限。 */
export function declaresServicePermissions(manifest: PluginManifest | null | undefined): boolean {
  const permissions = manifest?.permissions ?? []
  return permissions.includes('backend.node') && permissions.includes('service.listen')
}

/** 用户是否希望这个服务运行：声明存在且按插件设置里声明的开关键为 true（缺省关闭）。 */
export function desiredServiceSetting(
  manifest: PluginManifest | null | undefined,
  settings: Record<string, unknown>
): boolean {
  const declaration = serviceDeclarationOf(manifest)
  if (!declaration) return false
  return settings[declaration.setting] === true
}

/**
 * `key` 是否为该插件声明的服务开关键。与 resident 设置键同理：没有声明式设置分区时，
 * 这个键只能由插件自己的设置页写入，宿主在 settings.set 里据此刻意放行。
 */
export function isServiceSettingKey(manifest: PluginManifest | null | undefined, key: unknown): boolean {
  const declaration = serviceDeclarationOf(manifest)
  return typeof key === 'string' && declaration?.setting === key && isPluginSettingKey(key)
}
