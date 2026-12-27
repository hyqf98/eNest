/** 按主题包的字段契约合并和更新档案，不匹配的值先隔离而不是丢弃。 */
import type {
  AppearanceColorMode,
  ThemeColorToken,
  ThemeFieldCondition,
  ThemeIdentity,
  ThemePackV2,
  ThemeProfile,
  ThemeProfilePatch,
  ThemeSettingValue,
  ThemeSettingsField,
} from '@shared/types/appearance'
import { DEFAULT_BACKGROUND_PALETTES } from '@shared/theme/defaultTheme/backgroundPalettes'
import { parseThemeColor } from '@shared/theme/colors'
import {
  APPEARANCE_SCHEMA_VERSION,
  type Bag,
  COLOR_MODES,
  fail,
  identity,
  LEGACY_BACKGROUND_PENDING,
  object,
  plainClone,
  RESERVED_KEYS,
  SAFE_ID,
  SOURCE_ID,
  THEME_PROFILE_LEGACY,
  TOKEN_KEYS,
} from '@shared/theme/appearanceValues'
import { defaultValueMatchesField } from '@shared/theme/schema/settings'

export function safeIdentity(value: unknown, fallback: ThemeIdentity): ThemeIdentity {
  try {
    const result = identity(value, 'identity')
    return result
  } catch {
    return plainClone(fallback)
  }
}

/** 对来源和 ID 分别编码并加版本前缀，避免与对象原型属性冲突。 */
export function themeProfileKey(identity: ThemeIdentity): string {
  const result = identity ?? fail('identity is required')
  if (!SOURCE_ID.test(result.source) || !SAFE_ID.test(result.id)) fail('identity is invalid')
  return `v2:${encodeURIComponent(result.source)}:${encodeURIComponent(result.id)}`
}

export function validSettingValue(field: ThemeSettingsField, value: unknown, source: string, paletteIds?: ReadonlySet<string>): boolean {
  return defaultValueMatchesField(field, value as ThemeSettingValue, source, true, paletteIds)
}

/** 档案只可引用内置色板或同一主题包声明的色板。 */
function paletteIdsFor(pack: ThemePackV2): ReadonlySet<string> {
  return new Set<string>([
    ...DEFAULT_BACKGROUND_PALETTES.map(palette => palette.id),
    ...(pack.palettes ?? []).map(palette => palette.id),
  ])
}

export function fieldsFor(pack: ThemePackV2): Map<string, ThemeSettingsField> {
  return new Map(pack.settings.groups.flatMap(group => group.fields).map(field => [field.key, field]))
}

/** 隔离设置页和原生导航动作按相同的档案值判断字段能否编辑。 */
export function themeFieldAccess(field: ThemeSettingsField, fields: ReadonlyMap<string, ThemeSettingsField>, values: ThemeProfile['values']) {
  const matches = (condition: ThemeFieldCondition) => {
    const source = fields.get(condition.field)
    if (!source) return false
    const value = Object.hasOwn(values, source.key) ? values[source.key] : source.default
    return condition.not ? value !== condition.equals : value === condition.equals
  }
  const locks = field.disabledWhen
  return {
    visible: !field.visibleWhen || matches(field.visibleWhen),
    disabled: Array.isArray(locks) ? locks.some(matches) : Boolean(locks && matches(locks)),
  }
}

export function quarantine(profile: ThemeProfile, key: string, value: unknown, reason: string): void {
  if (!Object.hasOwn(profile.quarantined, key)) {
    profile.quarantined[key] = { value: plainClone(value), reason, schemaVersion: profile.schemaVersion }
  }
}

export function cleanProfileShell(identity: ThemeIdentity, schemaVersion: number): ThemeProfile {
  return { identity: plainClone(identity), schemaVersion, values: Object.create(null), colors: {}, quarantined: Object.create(null) }
}

/** 生效档案只保留当前契约支持的值；升级后重新合法的隔离值可以恢复。 */
export function reconcileThemeProfile(pack: ThemePackV2 | null, profile: ThemeProfile): ThemeProfile {
  const currentIdentity = safeIdentity(profile.identity, THEME_PROFILE_LEGACY)
  const result = cleanProfileShell(currentIdentity, APPEARANCE_SCHEMA_VERSION)
  Object.assign(result.quarantined, plainClone(profile.quarantined ?? Object.create(null)))
  const colorsIn = profile.colors ?? {}
  for (const mode of COLOR_MODES) {
    const modeColors = object(colorsIn[mode] ?? {}, `profile.colors.${mode}`)
    result.colors[mode] = {}
    for (const [key, value] of Object.entries(modeColors)) {
      if (!TOKEN_KEYS.has(key) || typeof value !== 'string' || !parseThemeColor(value)) {
        quarantine(result, `colors.${mode}.${key}`, value, 'invalid-or-unsupported-color')
      } else {
        result.colors[mode]![key as ThemeColorToken] = value
      }
    }
  }
  if (!pack) {
    for (const [key, value] of Object.entries(profile.values ?? {})) {
      quarantine(result, `values.${key}`, value, 'theme-unavailable')
    }
    return result
  }
  if (pack.source !== currentIdentity.source || pack.id !== currentIdentity.id) return result
  result.schemaVersion = pack.schemaVersion
  const fields = fieldsFor(pack)
  const paletteIds = paletteIdsFor(pack)
  for (const [key, value] of Object.entries(profile.values ?? {})) {
    const field = fields.get(key)
    if (!field) {
      quarantine(result, `values.${key}`, value, 'field-removed')
      continue
    }
    if (!validSettingValue(field, value, pack.source, paletteIds)) {
      quarantine(result, `values.${key}`, value, 'field-invalid')
      continue
    }
    result.values[key] = plainClone(value) as ThemeSettingValue
  }
  for (const [key, entry] of Object.entries(result.quarantined)) {
    const match = /^values\.(.+)$/.exec(key)
    const field = match ? fields.get(match[1]) : undefined
    if (field && validSettingValue(field, entry.value, pack.source, paletteIds)) {
      if (!Object.hasOwn(result.values, field.key)) result.values[field.key] = plainClone(entry.value) as ThemeSettingValue
      delete result.quarantined[key]
    }
  }
  return result
}

function patchColors(
  colors: ThemeProfile['colors'],
  patch: NonNullable<ThemeProfilePatch['colors']>,
): ThemeProfile['colors'] {
  const result = plainClone(colors)
  for (const rawMode of Object.keys(patch)) {
    if (!COLOR_MODES.includes(rawMode as AppearanceColorMode)) throw new Error('invalid theme profile color mode')
    const mode = rawMode as AppearanceColorMode
    const incoming = patch[mode] && typeof patch[mode] === 'object' && !Array.isArray(patch[mode]) ? patch[mode] as Bag : fail(`colors.${mode} must be an object`)
    if (Reflect.ownKeys(incoming).some(key => typeof key !== 'string' || RESERVED_KEYS.has(key))) {
      throw new Error(`colors.${mode} contains a reserved key`)
    }
    result[mode] = { ...(result[mode] ?? {}) }
    for (const [key, value] of Object.entries(incoming)) {
      if (!TOKEN_KEYS.has(key)) throw new Error(`invalid theme color token "${key}"`)
      if (value === null) delete result[mode]![key as ThemeColorToken]
      else if (typeof value === 'string' && parseThemeColor(value)) result[mode]![key as ThemeColorToken] = value
      else throw new Error(`invalid theme color value "${key}"`)
    }
  }
  return result
}

/** 整批检查字段补丁再返回新档案，任一字段无效都不会部分写入旧档案。 */
export function patchThemeProfile(
  pack: ThemePackV2 | null,
  profile: ThemeProfile,
  patch: ThemeProfilePatch,
): ThemeProfile {
  const patchIdentity = identity(patch.theme, 'patch.theme')
  if (pack && (pack.source !== patchIdentity.source || pack.id !== patchIdentity.id)) {
    throw new Error('theme patch identity does not match pack')
  }
  if (patchIdentity.source !== profile.identity.source || patchIdentity.id !== profile.identity.id) {
    throw new Error('theme patch identity does not match profile')
  }
  if (patch.reset) return cleanProfileShell(patchIdentity, pack?.schemaVersion ?? APPEARANCE_SCHEMA_VERSION)
  const base = reconcileThemeProfile(pack, profile)
  const next: ThemeProfile = {
    ...base,
    values: plainClone(base.values),
    colors: base.colors,
    quarantined: plainClone(base.quarantined),
  }
  if (patch.values !== undefined) {
    const incoming = object(patch.values, 'patch.values')
    const fields = pack ? fieldsFor(pack) : new Map<string, ThemeSettingsField>()
    const paletteIds = pack ? paletteIdsFor(pack) : undefined
    for (const [key, value] of Object.entries(incoming)) {
      const field = fields.get(key)
      if (!field) throw new Error(`unknown theme setting "${key}"`)
      if (!validSettingValue(field, value, pack!.source, paletteIds)) throw new Error(`invalid theme setting "${key}"`)
      next.values[key] = plainClone(value) as ThemeSettingValue
      if (field.binding.target === 'background') delete next.quarantined[LEGACY_BACKGROUND_PENDING]
    }
  }
  if (patch.colors !== undefined) next.colors = patchColors(next.colors, patch.colors)
  return next
}
