/** 业务设置不能触及宿主授权元数据或对象原型属性。 */
const RESERVED_PLUGIN_SETTINGS_KEYS: ReadonlySet<string> = new Set([
  'permissionGrants',
  '__proto__',
  'prototype',
  'constructor'
])

export function isPluginSettingKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !RESERVED_PLUGIN_SETTINGS_KEYS.has(value)
}
