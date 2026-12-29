/** 主题设置只能绑定宿主预定义的外观语义；字段类型、默认值和控件提示须与目标约束一致。 */
import type { ThemeBackgroundKey, ThemeColorToken, ThemeComponentKey, ThemeFieldCondition, ThemeFontKey, ThemeLayoutKey, ThemeNotificationKey, ThemeSettingBinding, ThemeSettingOptionPreview, ThemeSettingPresentation, ThemeSettingValue, ThemeSettingsField, ThemeSettingsSchema, ThemeSplashKey } from '@shared/types/appearance'
import { isAnimationLevel, isLoadingRunner } from '@shared/theme/animationLevel'
import { isLegacyBackgroundEffect } from '@shared/theme/backgroundEffects'
import { backgroundPalette, isSafePalettePaint } from '@shared/theme/defaultTheme/backgroundPalettes'
import { isPluginAssetPath } from '@shared/plugin/contract'
import { parseThemeColor } from '@shared/theme/colors'
import { BUILTIN_THEME_SOURCE } from '@shared/theme/builtinThemes'
import { LAYOUT_OPACITY, type LayoutOpacityKey } from '@shared/theme/layoutOpacity'
import { backgroundConfig, color, exactObject, fail, FONT_STACK, MEDIA_EFFECT, numberInRange, optionalText, SAFE_ID, safeVariantId, SPLASH_TYPES, text, TOKEN_KEYS, validTabStyle } from '@shared/theme/appearanceValues'
import { BACKGROUND_KEYS, FONT_KEYS, LAYOUT_KEYS, SPLASH_KEYS, BACKGROUND_KINDS, NOTIFICATION_KEYS, notificationValueAllowed, validSettingsTransition, validDetailTransition } from '@shared/theme/schema/variant'

const FIELD_TYPES = new Set(['color', 'slider', 'switch', 'select', 'font', 'media', 'token'])

const COMPONENT_KEYS = new Set<string>(['controlRadius', 'cardRadius', 'panelRadius', 'borderWidth'])

function binding(value: unknown, path: string): ThemeSettingBinding {
  const bag = exactObject(value, path, new Set(['target', 'key']))
  const target = bag.target
  if (target === 'token') {
    if (!TOKEN_KEYS.has(String(bag.key))) fail(`${path}.key is invalid`)
    return { target, key: bag.key as ThemeColorToken }
  }
  if (target === 'layout' || target === 'background' || target === 'component' || target === 'font') {
    const allowed = target === 'layout' ? LAYOUT_KEYS : target === 'background' ? BACKGROUND_KEYS
      : target === 'component' ? COMPONENT_KEYS : FONT_KEYS
    if (!allowed.has(String(bag.key))) fail(`${path}.key is invalid`)
    if (target === 'layout') return { target, key: bag.key as ThemeLayoutKey }
    if (target === 'background') return { target, key: bag.key as ThemeBackgroundKey }
    if (target === 'component') return { target, key: bag.key as ThemeComponentKey }
    return { target, key: bag.key as ThemeFontKey }
  }
  if (target === 'animation' && (bag.key === 'level' || bag.key === 'runner')) return { target, key: bag.key }
  // 设置绑定只接受标量键：choreography 是整块对象，不能当成一个可调字段暴露。
  if (target === 'splash' && bag.key !== 'choreography' && SPLASH_KEYS.has(String(bag.key))) return { target, key: bag.key as ThemeSplashKey }
  if (target === 'notification' && NOTIFICATION_KEYS.has(String(bag.key))) return { target, key: bag.key as ThemeNotificationKey }
  fail(`${path} is invalid`)
}

function scalar(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

function bindingValueType(binding: ThemeSettingBinding): 'color' | 'number' | 'boolean' | 'string' | 'media' {
  if (binding.target === 'token') return 'color'
  if (binding.target === 'font') return binding.key === 'scale' ? 'number' : 'string'
  if (binding.target === 'animation') return 'string'
  if (binding.target === 'splash') return binding.key === 'media' ? 'media' : binding.key === 'opacity' ? 'number' : 'string'
  if (binding.target === 'notification') return ['layout', 'accent', 'shadow'].includes(binding.key) ? 'string' : 'number'
  if (binding.target === 'layout' && ['variant', 'tabStyle', 'orbDock', 'settingsTransition', 'detailTransition'].includes(binding.key)) return 'string'
  if (binding.target === 'layout' && binding.key === 'tabAutoHide') return 'boolean'
  if (binding.target === 'background') {
    if (binding.key === 'media') return 'media'
    if (binding.key === 'color') return 'color'
    if (['texture', 'effect', 'kind', 'palette', 'fit'].includes(binding.key)) return 'string'
    return 'number'
  }
  if (binding.target === 'layout' && binding.key === 'columns') return 'number'
  if (binding.target === 'component' || binding.target === 'layout') return 'number'
  return 'number'
}

function bindingMatchesField(field: ThemeSettingsField): boolean {
  const binding = field.binding
  if (field.type === 'color') return binding.target === 'token' || binding.target === 'background' && binding.key === 'color'
  if (field.type === 'token') return binding.target === 'token'
  if (field.type === 'slider') {
    return binding.target !== 'animation' && bindingValueType(binding) === 'number'
  }
  if (field.type === 'switch') {
    return (binding.target === 'background' && field.binding.key === 'effect') ||
      (binding.target === 'layout' && field.binding.key === 'tabAutoHide')
  }
  if (field.type === 'select') {
    if (binding.target === 'animation') return true
    return (binding.target === 'layout' || binding.target === 'background' || binding.target === 'component' || binding.target === 'notification' || binding.target === 'splash') && bindingValueType(binding) !== 'media' && bindingValueType(binding) !== 'color'
  }
  if (field.type === 'font') return binding.target === 'font'
  if (field.type === 'media') return (binding.target === 'background' || binding.target === 'splash') && binding.key === 'media'
  return false
}

const PRESENTATIONS = new Set<ThemeSettingPresentation>(['segmented', 'cards', 'dropdown', 'slider-cluster', 'transparency'])

function presentationHint(value: unknown, path: string): ThemeSettingPresentation {
  return PRESENTATIONS.has(value as ThemeSettingPresentation)
    ? value as ThemeSettingPresentation
    : fail(`${path} is not a supported presentation`)
}

/** 控件形态只能改变显示方式，反向百分比仅适用于布局中的不透明度字段。 */
function presentationMatchesField(presentation: ThemeSettingPresentation, field: ThemeSettingsField): boolean {
  const optionCount = field.options?.length ?? 0
  if (presentation === 'cards' || presentation === 'dropdown') return field.type === 'select' && optionCount >= 1
  if (presentation === 'transparency') return field.type === 'slider' && field.binding.target === 'layout' && Object.hasOwn(LAYOUT_OPACITY, field.binding.key)
  if (presentation === 'segmented') return field.type === 'select' && optionCount >= 1 && optionCount <= 5
  return field.type === 'slider' && numericBindingRange(field.binding) !== undefined
}

/** Option thumbnails are data only: a two-stop swatch or a same-plugin asset under `assets/`. */
function optionPreview(value: unknown, path: string, source: string): ThemeSettingOptionPreview {
  const bag = exactObject(value, path, new Set(['kind', 'stops', 'src']))
  if (bag.kind === 'swatch') {
    const stops = bag.stops
    if (!Array.isArray(stops) || stops.length !== 2) fail(`${path}.stops must contain exactly 2 paints`)
    const paints = stops.map((stop, index) => {
      const paint = text(stop, `${path}.stops.${index}`, 1024)
      if (!isSafePalettePaint(paint)) fail(`${path}.stops.${index} is not a safe paint`)
      return paint
    })
    if (bag.src !== undefined) fail(`${path} cannot mix swatch and asset`)
    return { kind: 'swatch', stops: [paints[0], paints[1]] }
  }
  if (bag.kind === 'asset') {
    if (bag.stops !== undefined) fail(`${path} cannot mix swatch and asset`)
    const raw = text(bag.src, `${path}.src`, 512)
    if (!raw.startsWith('assets/') || !isPluginAssetPath(raw)) fail(`${path}.src escapes its plugin assets`)
    if (!/\.(png|jpe?g|gif|webp|svg)$/i.test(raw)) fail(`${path}.src is not an image`)
    return { kind: 'asset', src: `enest://plugin/${source}/${raw}` }
  }
  return fail(`${path}.kind is unsupported`)
}

function numericBindingRange(binding: ThemeSettingBinding): [number, number] | undefined {
  if (binding.target === 'splash' && binding.key === 'opacity') return [0, 1]
  if (binding.target === 'notification') {
    return ({ radius: [0, 24], borderWidth: [0, 6], density: [0.8, 1.2] } as Record<string, [number, number]>)[binding.key]
  }
  if (binding.target === 'background') {
    if (['intensity', 'warmth', 'grain', 'wash', 'opacity'].includes(binding.key)) return [0, 1]
    if (binding.key === 'speed' || binding.key === 'scale') return [0.25, 2]
    if (binding.key === 'direction') return [0, 360]
  }
  if (binding.target === 'font' && binding.key === 'scale') return [0.9, 1.3]
  if (binding.target === 'layout') {
    if (Object.hasOwn(LAYOUT_OPACITY, binding.key)) {
      const { slider } = LAYOUT_OPACITY[binding.key as LayoutOpacityKey]
      return [slider.min, slider.max]
    }
    return ({ density: [0.8, 1.2], gap: [0, 32], sidebarWidth: [220, 440], contentWidth: [640, 1920], columns: [1, 6] } as Record<string, [number, number]>)[binding.key]
  }
  if (binding.target === 'component') {
    return [0, ({ controlRadius: 24, cardRadius: 32, panelRadius: 40, borderWidth: 6 })[binding.key]]
  }
  return undefined
}

export function defaultValueMatchesField(field: ThemeSettingsField, value: ThemeSettingValue, source = 'schema-validation', allowLibrary = false, paletteIds?: ReadonlySet<string>): boolean {
  if (field.binding.target === 'layout' && field.binding.key === 'tabStyle' && !validTabStyle(value)) return false
  if (field.binding.target === 'notification' && !notificationValueAllowed(field.binding.key, value)) return false
  if (!semanticChoiceAllowed(field.binding, value, paletteIds)) return false
  const semanticRange = numericBindingRange(field.binding)
  if (semanticRange && (typeof value !== 'number' || value < semanticRange[0] || value > semanticRange[1])) return false
  if (field.type === 'color' || field.type === 'token') {
    return typeof value === 'string' && Boolean(parseThemeColor(value))
  }
  if (field.type === 'slider') {
    return typeof value === 'number' && Number.isFinite(value) &&
      value >= (field.min ?? -Infinity) && value <= (field.max ?? Infinity)
  }
  if (field.type === 'switch') {
    return typeof value === 'boolean' && typeof field.default === 'boolean'
  }
  if (field.type === 'select') {
    const expected = bindingValueType(field.binding)
    // 内置主题档案可以沿用已隐藏的动效和早期保存的插件动效。
    const savedEffect = allowLibrary && source === BUILTIN_THEME_SOURCE && field.binding.target === 'background'
      && field.binding.key === 'effect' && typeof value === 'string'
      && (value.startsWith('plugin:') || isLegacyBackgroundEffect(value))
    return value !== undefined && ((field.options ?? []).some(option => option.value === value) || savedEffect) &&
      (expected === 'number' ? typeof value === 'number' : expected === 'boolean' ? typeof value === 'boolean' : typeof value === 'string')
  }
  if (field.type === 'font') return typeof value === 'string' && FONT_STACK.test(value)
  if (field.type === 'media') return value === null || (
    (() => {
      try {
        const media = backgroundConfig(value, 'media', source, allowLibrary)
        if (field.binding.target === 'splash' && media.type !== 'image') return false
        return true
      } catch {
        return false
      }
    })()
  )
  return false
}

function semanticChoiceAllowed(binding: ThemeSettingBinding, value: unknown, paletteIds?: ReadonlySet<string>): boolean {
  if (binding.target === 'layout' && binding.key === 'orbDock') return value === 'left' || value === 'right'
  if (binding.target === 'layout' && binding.key === 'settingsTransition') return validSettingsTransition(value)
  if (binding.target === 'layout' && binding.key === 'detailTransition') return validDetailTransition(value)
  if (binding.target === 'animation') return binding.key === 'runner' ? isLoadingRunner(value) : isAnimationLevel(value)
  if (binding.target === 'splash' && binding.key === 'type') return SPLASH_TYPES.has(String(value))
  if (binding.target === 'background') {
    if (binding.key === 'kind') return BACKGROUND_KINDS.has(String(value))
    if (binding.key === 'palette') {
      return paletteIds ? paletteIds.has(String(value)) : Boolean(backgroundPalette(value))
    }
    if (binding.key === 'fit') return value === 'cover' || value === 'contain'
    if (binding.key === 'texture') return typeof value === 'string' && SAFE_ID.test(value)
    if (binding.key === 'effect' && typeof value !== 'boolean') return typeof value === 'string' && MEDIA_EFFECT.test(value)
  }
  return true
}

export function validateThemeSettingsSchema(value: unknown, path: string, source: string, paletteIds: ReadonlySet<string>): ThemeSettingsSchema {
  const bag = exactObject(value, path, new Set(['version', 'groups']))
  const version = numberInRange(bag.version, `${path}.version`, 1, 100)
  if (!Array.isArray(bag.groups) || bag.groups.length < 1 || bag.groups.length > 12) {
    fail(`${path}.groups must contain 1 to 12 groups`)
  }
  const groupIds = new Set<string>()
  const fieldKeys = new Set<string>()
  const destinations = new Set<string>()
  // Conditions reference the whole schema, so their targets are checked after every key is known.
  const pendingRefs: Array<{ field: ThemeSettingsField; path: string; kind: 'visibleWhen' | 'disabledWhen'; conditions: ThemeFieldCondition[] }> = []
  let fieldCount = 0
  const groups = bag.groups.map((rawGroup, groupIndex) => {
    const groupPath = `${path}.groups.${groupIndex}`
    const groupBag = exactObject(rawGroup, groupPath, new Set(['id', 'title', 'titleEn', 'description', 'descriptionEn', 'fields']))
    const id = safeVariantId(groupBag.id, `${groupPath}.id`)
    if (groupIds.has(id)) fail(`${groupPath}.id is duplicate`)
    groupIds.add(id)
    if (!Array.isArray(groupBag.fields) || fieldCount + groupBag.fields.length > 52) {
      fail(`${groupPath}.fields exceeds the schema field limit`)
    }
    fieldCount += groupBag.fields.length
    const fields = groupBag.fields.map((rawField, fieldIndex) => {
      const fieldPath = `${groupPath}.fields.${fieldIndex}`
      const fieldBag = exactObject(rawField, fieldPath, new Set([
        'key', 'label', 'labelEn', 'type', 'default', 'binding', 'min', 'max', 'step', 'options', 'presentation', 'help', 'helpEn', 'visibleWhen', 'disabledWhen',
      ]))
      const key = safeVariantId(fieldBag.key, `${fieldPath}.key`)
      if (fieldKeys.has(key)) fail(`${fieldPath}.key is duplicate`)
      fieldKeys.add(key)
      const fieldType = String(fieldBag.type)
      if (!FIELD_TYPES.has(fieldType)) fail(`${fieldPath}.type is invalid`)
      const field: ThemeSettingsField = {
        key,
        label: text(fieldBag.label, `${fieldPath}.label`, 96),
        type: fieldType as ThemeSettingsField['type'],
        default: fieldBag.default as ThemeSettingValue,
        binding: binding(fieldBag.binding, `${fieldPath}.binding`),
      }
      const labelEn = optionalText(fieldBag.labelEn, `${fieldPath}.labelEn`, 96)
      if (labelEn !== undefined) field.labelEn = labelEn
      const destination = `${field.binding.target}:${field.binding.key}`
      if (destinations.has(destination)) fail(`${fieldPath}.binding is duplicate`)
      destinations.add(destination)
      if (!bindingMatchesField(field)) fail(`${fieldPath}.binding does not match ${field.type}`)
      const presentation = fieldBag.presentation === undefined
        ? undefined
        : presentationHint(fieldBag.presentation, `${fieldPath}.presentation`)
      if (fieldBag.min !== undefined) field.min = numberInRange(fieldBag.min, `${fieldPath}.min`, -1e6, 1e6)
      if (fieldBag.max !== undefined) field.max = numberInRange(fieldBag.max, `${fieldPath}.max`, -1e6, 1e6)
      if (field.min !== undefined && field.max !== undefined && field.min > field.max) fail(`${fieldPath}.range is reversed`)
      if (fieldBag.step !== undefined) field.step = numberInRange(fieldBag.step, `${fieldPath}.step`, 0.001, 1000)
      if (field.type === 'slider' && (field.min === undefined || field.max === undefined || field.step === undefined)) {
        fail(`${fieldPath} requires min, max and step`)
      }
      const range = numericBindingRange(field.binding)
      if (range && ((field.min !== undefined && field.min < range[0]) || (field.max !== undefined && field.max > range[1]))) {
        fail(`${fieldPath}.range exceeds its semantic binding`)
      }
      if (field.type === 'select' || field.type === 'font' && fieldBag.options !== undefined) {
        if (!Array.isArray(fieldBag.options) || fieldBag.options.length < 1 || fieldBag.options.length > 12) {
          fail(`${fieldPath}.options must contain 1 to 12 values`)
        }
        const values = new Set<string | number | boolean>()
        field.options = fieldBag.options.map((option, optionIndex) => {
          const optionPath = `${fieldPath}.options.${optionIndex}`
          const optionBag = exactObject(option, optionPath, new Set(['label', 'labelEn', 'value', 'description', 'descriptionEn', 'preview']))
          const value = optionBag.value
          if (!scalar(value) || values.has(value)) fail(`${optionPath}.value is invalid or duplicate`)
          if (field.type === 'select') {
            const expected = bindingValueType(field.binding)
            if (typeof value !== expected || typeof value === 'number' && !Number.isFinite(value)) fail(`${optionPath}.value does not match its semantic binding`)
            if (range && (typeof value !== 'number' || value < range[0] || value > range[1])) fail(`${optionPath}.value exceeds its semantic binding`)
          }
          // 版式由主题定义。沿用静态 layout.variant 的标识约束，保存时再按声明的选项集合校验。
          if (field.binding.target === 'layout' && field.binding.key === 'variant') safeVariantId(value, `${optionPath}.value`)
          if (field.binding.target === 'layout' && field.binding.key === 'tabStyle' && !validTabStyle(value)) fail(`${optionPath}.value is not a supported tab style`)
          if (field.binding.target === 'notification' && !notificationValueAllowed(field.binding.key, value)) fail(`${optionPath}.value is not a supported notification style`)
          if (!semanticChoiceAllowed(field.binding, value, paletteIds)) fail(`${optionPath}.value is not a supported semantic choice`)
          if (field.type === 'font' && (typeof value !== 'string' || !FONT_STACK.test(value))) fail(`${optionPath}.value is not a font stack`)
          values.add(value)
          // 字体字段永远渲染成下拉加预览，缩略图没有落点；明确拒绝而不是静默丢弃。
          if (optionBag.preview !== undefined && field.type === 'font') fail(`${optionPath}.preview is not rendered for font fields`)
          const preview = optionBag.preview === undefined ? undefined : optionPreview(optionBag.preview, `${optionPath}.preview`, source)
          const labelEn = optionalText(optionBag.labelEn, `${optionPath}.labelEn`, 96)
          const descriptionEn = optionalText(optionBag.descriptionEn, `${optionPath}.descriptionEn`, 160)
          return {
            label: text(optionBag.label, `${optionPath}.label`, 96),
            value,
            ...(labelEn === undefined ? {} : { labelEn }),
            ...(optionBag.description === undefined ? {} : { description: text(optionBag.description, `${optionPath}.description`, 160) }),
            ...(descriptionEn === undefined ? {} : { descriptionEn }),
            ...(preview === undefined ? {} : { preview }),
          }
        })
      } else if (fieldBag.options !== undefined) fail(`${fieldPath} cannot declare options`)
      // 兼容性依赖已解析的 options 数量，必须放在 options 之后。
      if (presentation !== undefined) {
        if (!presentationMatchesField(presentation, field)) fail(`${fieldPath}.presentation does not fit this field`)
        field.presentation = presentation
      }
      if (fieldBag.help !== undefined) field.help = text(fieldBag.help, `${fieldPath}.help`, 240)
      const helpEn = optionalText(fieldBag.helpEn, `${fieldPath}.helpEn`, 240)
      if (helpEn !== undefined) field.helpEn = helpEn
      if (fieldBag.visibleWhen !== undefined) {
        const conditionBag = exactObject(fieldBag.visibleWhen, `${fieldPath}.visibleWhen`, new Set(['field', 'equals']))
        const conditionField = safeVariantId(conditionBag.field, `${fieldPath}.visibleWhen.field`)
        if (!scalar(conditionBag.equals)) fail(`${fieldPath}.visibleWhen.equals is invalid`)
        field.visibleWhen = { field: conditionField, equals: conditionBag.equals }
        pendingRefs.push({ field, path: fieldPath, kind: 'visibleWhen', conditions: [field.visibleWhen] })
      }
      if (fieldBag.disabledWhen !== undefined) {
        const listed = Array.isArray(fieldBag.disabledWhen)
        const raws: unknown[] = listed ? [...fieldBag.disabledWhen as unknown[]] : [fieldBag.disabledWhen as unknown]
        if (!raws.length || raws.length > 8) fail(`${fieldPath}.disabledWhen must contain 1 to 8 conditions`)
        const parsed: ThemeFieldCondition[] = raws.map((raw, index) => {
          const conditionPath = `${fieldPath}.disabledWhen${listed ? `.${index}` : ''}`
          const conditionBag = exactObject(raw, conditionPath, new Set(['field', 'equals', 'not']))
          const conditionField = safeVariantId(conditionBag.field, `${conditionPath}.field`)
          if (!scalar(conditionBag.equals)) fail(`${conditionPath}.equals is invalid`)
          if (conditionBag.not !== undefined && typeof conditionBag.not !== 'boolean') fail(`${conditionPath}.not is invalid`)
          return conditionBag.not === undefined
            ? { field: conditionField, equals: conditionBag.equals }
            : { field: conditionField, equals: conditionBag.equals, not: conditionBag.not }
        })
        field.disabledWhen = listed ? parsed : parsed[0]
        pendingRefs.push({ field, path: fieldPath, kind: 'disabledWhen', conditions: parsed })
      }
      if (!defaultValueMatchesField(field, field.default, source, false, paletteIds)) fail(`${fieldPath}.default is invalid`)
      return field
    })
    const titleEn = optionalText(groupBag.titleEn, `${groupPath}.titleEn`, 96)
    const descriptionEn = optionalText(groupBag.descriptionEn, `${groupPath}.descriptionEn`, 240)
    return {
      id,
      title: text(groupBag.title, `${groupPath}.title`, 96),
      ...(titleEn === undefined ? {} : { titleEn }),
      ...(groupBag.description === undefined ? {} : { description: text(groupBag.description, `${groupPath}.description`, 240) }),
      ...(descriptionEn === undefined ? {} : { descriptionEn }),
      fields,
    }
  })
  /*
   * 条件引用的是整张 schema 的字段，声明顺序无关：互斥的两项常常前后相邻引用，
   * 所以必须等全部 key 收集完再校验，否则后向引用会被误拒。
   */
  for (const { field, path, kind, conditions } of pendingRefs) {
    for (const condition of conditions) {
      if (!fieldKeys.has(condition.field)) fail(`${path}.${kind}.field does not exist`)
    }
    // A disabledWhen list cannot depend on itself, which would lock the field permanently.
    if (kind === 'disabledWhen' && conditions.some(condition => condition.field === field.key)) {
      fail(`${path}.disabledWhen cannot reference itself`)
    }
  }
  return { version, groups }
}
