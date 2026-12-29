// 理解主题公开字段条件、选项、单位和锁定规则；隐藏或禁用不意味着抹掉用户保存的值。
import type { ReactNode } from 'react'
import type { BackgroundConfig, CustomFontMeta } from '@shared/types/appearanceRegistration'
import type { ResolvedAppearance, ThemeBackgroundPaletteDeclaration, ThemeFieldCondition, ThemeSettingValue, ThemeSettingsField, ThemeSettingsSchema } from '@shared/types/appearance'
import { themeSettingsPresentation } from './settingsPresentation'
import { isLegacyBackgroundEffect, resolveBackgroundEffect } from '@shared/theme/backgroundEffects'
import { themeFieldHelp, themeFieldLabel, themeGroupDescription, themeGroupTitle, themeOptionDescription, themeOptionLabel } from '@shared/theme/themeLabels'
import { useI18n } from '@renderer/hooks/useI18n'
import { IconButton } from '@renderer/components/ui/IconButton'
import { DownloadIcon, ImageUpIcon, MonitorPlayIcon, RotateCcwIcon, XIcon } from '@renderer/components/icons'
import { Select } from '@renderer/components/ui/Select'
import { Slider } from '@renderer/components/ui/Slider'
import { Switch } from '@renderer/components/ui/Switch'
import { ColorPickerField } from '@renderer/components/ColorPickerField'
import { ThemeSettingChoices } from './ThemeSettingChoices'

export function themeFieldValue(field: ThemeSettingsField, appearance: ResolvedAppearance, values: Record<string, ThemeSettingValue>): ThemeSettingValue {
  if (Object.hasOwn(values, field.key)) return values[field.key]
  const binding = field.binding
  if (binding.target === 'token') return appearance.tokens[binding.key] ?? field.default
  if (binding.target === 'font') return appearance.fonts[binding.key] ?? field.default
  if (binding.target === 'splash') return appearance.splash?.[binding.key] ?? field.default
  if (binding.target === 'layout') return appearance.layout[binding.key] ?? field.default
  if (binding.target === 'component') return appearance.components[binding.key]
  if (binding.target === 'notification') return appearance.notifications[binding.key]
  if (binding.target === 'animation') {
    return binding.key === 'runner' ? appearance.animation.runner ?? field.default : appearance.animation.requested
  }
  // 系统减动时，快照中的速度受临时上限约束。编辑器展示用户预设或字段默认值。
  if (binding.key === 'speed' && !appearance.animation.continuous) return field.default
  if (binding.key === 'effect' && field.type === 'switch') return appearance.background.effect !== 'none'
  if (binding.key === 'media' && appearance.background.media?.type === 'color') return field.default
  return appearance.background[binding.key] ?? field.default
}

export function visibleThemeFields(fields: ThemeSettingsField[], allFields: ThemeSettingsField[], appearance: ResolvedAppearance, values: Record<string, ThemeSettingValue>): ThemeSettingsField[] {
  return fields.filter(field => {
    if (!field.visibleWhen) return true
    return conditionHolds(field.visibleWhen, allFields, appearance, values)
  })
}

/** Any listed condition disables the field; `not` inverts one condition. The stored value is kept. */
function conditionHolds(condition: ThemeFieldCondition, allFields: ThemeSettingsField[], appearance: ResolvedAppearance, values: Record<string, ThemeSettingValue>): boolean {
  const dependency = allFields.find(item => item.key === condition.field)
  if (!dependency) return false
  const holds = themeFieldValue(dependency, appearance, values) === condition.equals
  return 'not' in condition && condition.not ? !holds : holds
}

export function disabledThemeField(field: ThemeSettingsField, allFields: ThemeSettingsField[], appearance: ResolvedAppearance, values: Record<string, ThemeSettingValue>): boolean {
  return lockConditions(field).some(condition => conditionHolds(condition, allFields, appearance, values))
}

/** Labels of the conditions currently holding the field, so the note names what to change. */
function lockSourceLabels(field: ThemeSettingsField, allFields: ThemeSettingsField[], appearance: ResolvedAppearance, values: Record<string, ThemeSettingValue>, locale: ReturnType<typeof useI18n>['locale']): string[] {
  return lockConditions(field)
    .filter(condition => conditionHolds(condition, allFields, appearance, values))
    .map(condition => {
      const source = allFields.find(item => item.key === condition.field)
      return source ? themeFieldLabel(source, locale) : undefined
    })
    .filter((label): label is string => Boolean(label))
}

function lockConditions(field: ThemeSettingsField): ThemeFieldCondition[] {
  if (!field.disabledWhen) return []
  return Array.isArray(field.disabledWhen) ? field.disabledWhen : [field.disabledWhen]
}

interface ThemeSettingsFieldsProps {
  schema: ThemeSettingsSchema
  appearance: ResolvedAppearance
  values: Record<string, ThemeSettingValue>
  customFonts: CustomFontMeta[]
  importingFont: string | null
  /** Active pack declarations so custom atmosphere presets render their swatch instead of a placeholder. */
  palettes?: ThemeBackgroundPaletteDeclaration[]
  disabled?: boolean
  onChange: (field: ThemeSettingsField, value: ThemeSettingValue) => void
  onCommit: () => void
  onPickMedia: (field: ThemeSettingsField) => void
  onImportFont: (field: ThemeSettingsField) => void
  onRemoveFont?: (font: CustomFontMeta) => void
  onPreviewSplash?: () => void
  onResetColors?: () => void
}

// 透明度用百分数编辑，主题档案仍保存原来的 0～1 不透明度。
function transparencyPercent(opacity: number): number {
  return Math.round((1 - opacity) * 10_000) / 100
}

function sliderText(field: ThemeSettingsField, value: number, format: (v: number) => string): string {
  if (field.binding.target === 'font' && field.binding.key === 'scale') {
    return `${Math.round(value * 100)}% (${Number((14 * value).toFixed(1))}px)`
  }
  if (field.presentation === 'transparency') return format(value) + '%'
  if (field.binding.key === 'opacity') return Math.round(value * 100) + '%'
  if (field.binding.target === 'background' && field.binding.key === 'speed') return format(value) + '×'
  return format(value)
}

/** 字体示例按槽位取文：英文槽看拉丁字形，中文槽看汉字，等宽槽看代码与数字。 */
function fontSpecimen(field: ThemeSettingsField, t: ReturnType<typeof useI18n>['t']): string {
  const key = field.binding.target === 'font' ? field.binding.key : ''
  if (key === 'cjk') return t('settings.themeFields.fontSpecimenCjk')
  if (key === 'mono') return t('settings.themeFields.fontSpecimenMono')
  return t('settings.themeFields.fontSpecimenLatin')
}

export function ThemeSettingsFields({ schema, appearance, values, customFonts, importingFont, palettes, disabled, onChange, onCommit, onPickMedia, onImportFont, onRemoveFont, onPreviewSplash, onResetColors }: ThemeSettingsFieldsProps) {
  const { t, locale } = useI18n()
  const fields = schema.groups.flatMap(group => group.fields)
  const commit = (field: ThemeSettingsField, value: ThemeSettingValue) => { onChange(field, value); onCommit() }

  const formatValue = (value: number) => Number(value).toLocaleString(locale, { maximumFractionDigits: 2 })

  const renderSlider = (field: ThemeSettingsField, compact = false) => {
    const value = Number(themeFieldValue(field, appearance, values))
    const label = themeFieldLabel(field, locale)
    const help = themeFieldHelp(field, locale)
    const unavailable = disabled || disabledThemeField(field, fields, appearance, values)
    const transparency = field.presentation === 'transparency'
    const shown = transparency ? transparencyPercent(value) : value
    return (
      <div key={field.key} className="appearance-slider-row" data-theme-field={compact ? field.key : undefined} title={help}>
        {compact && <span className="appearance-slider-label">{label}</span>}
        <Slider disabled={unavailable} aria-label={label} aria-description={help}
          min={transparency ? transparencyPercent(field.max ?? 1) : field.min}
          max={transparency ? transparencyPercent(field.min ?? 0) : field.max}
          step={transparency ? Number(((field.step ?? 0.01) * 100).toFixed(6)) : field.step}
          value={[shown]}
          onValueChange={([next]) => onChange(field, transparency ? Math.round((100 - next) * 100) / 10_000 : next)}
          // 键盘操作可先触发提交，再给出新值。等同一事件的值收齐后统一保存。
          onValueCommit={() => queueMicrotask(onCommit)} onBlur={onCommit} />
        <output>{sliderText(field, shown, formatValue)}</output>
      </div>
    )
  }

  const renderField = (field: ThemeSettingsField): ReactNode => {
    const value = themeFieldValue(field, appearance, values)
    const media = field.type === 'media' && value && typeof value === 'object' ? value as BackgroundConfig : null
    const label = themeFieldLabel(field, locale)
    const help = themeFieldHelp(field, locale)
    // 「主题默认」必须落回字段默认值本身：等宽字段的默认值非空，写空串会丢掉主题字体栈。
    const fontOptions = field.type === 'font' ? [...new Map([
      { label: String(value) || t('settings.themeFields.themeDefault'), value: String(value) },
      { label: t('settings.themeFields.themeDefault'), value: String(field.default) },
      ...(field.options ?? []).map(option => ({ label: themeOptionLabel(option, locale), value: String(option.value) })),
      ...customFonts.map(font => ({ label: font.name, value: `"${font.family}", sans-serif` })),
    ].map(option => [option.value, option])).values()] : []
    const selectedFont = field.type === 'font' ? customFonts.find(font => typeof value === 'string' && value.split(',').some(part => part.trim().replace(/^(["'])(.*)\1$/, '$2') === font.family)) : undefined
    const presentation = themeSettingsPresentation(field)
    const choices = presentation && presentation !== 'slider-cluster' ? presentation : undefined
    // 选项自带的说明：选中哪一项就解释哪一项，避免「品牌色 / 主题色」点了没反应。
    const selectedOption = field.type === 'select' ? field.options?.find(option => option.value === value) : undefined
    const selectedDescription = selectedOption ? themeOptionDescription(selectedOption, locale) : undefined
    const previousEffect = !selectedOption && field.binding.target === 'background' && field.binding.key === 'effect'
      && typeof value === 'string' && isLegacyBackgroundEffect(value) ? resolveBackgroundEffect(value) : undefined
    const locked = disabledThemeField(field, fields, appearance, values)
    // 说明由命中的条件推导，不读主题 ID：告诉用户改哪一项才能解锁。
    const lockSources = locked ? lockSourceLabels(field, fields, appearance, values, locale) : []
    const unavailable = locked || disabled
    return <div key={field.key} className={`field appearance-field appearance-field-${field.type} appearance-field-target-${field.binding.target}${choices ? ` appearance-field-${choices}` : ''}${locked ? ' appearance-field-locked' : ''}`} data-theme-field={field.key} aria-disabled={locked || undefined}>
      <div>
        <div className="label">{label}</div>
        {selectedDescription && <p className="desc">{selectedDescription}</p>}
        {previousEffect && <p className="desc">{locale === 'en-US' ? `${previousEffect.nameEn} is still active` : `当前沿用「${previousEffect.name}」`}</p>}
        {field.type === 'font' && <p className="appearance-font-preview" style={{ fontFamily: String(value || 'var(--font)') }}>{fontSpecimen(field, t)}</p>}
        {field.type === 'media' && <p className="desc">{media ? media.type === 'video' ? t('settings.themeFields.videoSelected') : t('settings.themeFields.imageSelected') : t('settings.themeFields.noMedia')}</p>}
        {help && <p className="desc">{help}</p>}
        {locked && lockSources.length > 0 && <p className="desc appearance-field-lock-note">{t('settings.themeFields.lockedBy', { label: lockSources.join(' / ') })}</p>}
        {field.binding.target === 'splash' && field.binding.key === 'type' && appearance.background.effect !== 'none' && <p className="desc">{t('settings.themeFields.splashEffectNote')}</p>}
        {field.binding.target === 'splash' && field.binding.key === 'type' && appearance.background.effect === 'none' && appearance.background.media?.type === 'color' && <p className="desc">{t('settings.themeFields.splashColorNote')}</p>}
        {field.type === 'media' && field.binding.target === 'background' && !locked && appearance.background.effect !== 'none' && <p className="desc">{t('settings.themeFields.mediaEffectNote')}</p>}
      </div>
      {(field.type === 'color' || field.type === 'token') && <div className="appearance-color-control"><ColorPickerField disabled={unavailable} preserveAlpha label={label} value={String(value)} onChange={next => onChange(field, next)} onCommit={onCommit} /><code>{String(value)}</code></div>}
      {field.type === 'slider' && renderSlider(field)}
      {field.type === 'switch' && <Switch disabled={unavailable} aria-label={label} checked={value === true} onCheckedChange={next => commit(field, next)} />}
      {choices && <ThemeSettingChoices label={label} disabled={unavailable} presentation={choices}
        layoutVariants={field.binding.target === 'layout' && field.binding.key === 'variant'}
        runnerVariants={field.binding.target === 'animation' && field.binding.key === 'runner'}
        options={field.options ?? []} palettes={palettes} value={value as string | number | boolean | null} onChange={next => commit(field, next)} />}
      {field.type === 'font' && <div className="settings-combo settings-combo-font">
        <Select disabled={unavailable} ariaLabel={label} value={String(value) || '__theme-default'} onChange={selected => commit(field, selected === '__theme-default' ? String(field.default) : selected)} options={fontOptions.map(option => ({ ...option, value: option.value || '__theme-default' }))} />
        <IconButton label={importingFont === field.key ? t('settings.themeFields.importing') : t('settings.themeFields.importFontAria', { label })} icon={<DownloadIcon />}
          disabled={unavailable || importingFont !== null} aria-busy={importingFont === field.key || undefined} onClick={() => onImportFont(field)} />
        {selectedFont && onRemoveFont && <IconButton tone="danger" label={t('settings.themeFields.removeFont')} icon={<XIcon />} disabled={unavailable} onClick={() => onRemoveFont(selectedFont)} />}
      </div>}
      {field.type === 'media' && <div className="settings-combo settings-combo-actions">
        <IconButton label={field.binding.target === 'splash' ? t('settings.themeFields.pickImage') : t('settings.themeFields.pickMedia')} icon={<ImageUpIcon />} disabled={unavailable} onClick={() => onPickMedia(field)} />
        {media && <IconButton tone="danger" label={t('settings.themeFields.removeMedia')} icon={<XIcon />} disabled={unavailable} onClick={() => commit(field, null)} />}
      </div>}
    </div>
  }

  return <>{schema.groups.map(group => {
    const visibleFields = visibleThemeFields(group.fields, fields, appearance, values)
    const first = visibleFields[0]
    if (!first) return null
    // 只有组首明确声明的下拉跟随标题，条件隐藏其他字段时不移动后面的控件。
    const headerField = first === group.fields[0] && first.presentation === 'dropdown' ? first : undefined
    const bodyFields = headerField ? visibleFields.slice(1) : visibleFields
    // 纯 token/color 组渲染为横排色板网格，替代逐行 field 列表
    const swatchGroup = bodyFields.every(field => field.type === 'token' || field.type === 'color')
    // 组级工具按钮：收进组头右侧，不再堆在组底贴分割线
    const resetColorsAction = onResetColors && group.fields.some(field => field.binding.target === 'token')
    const previewSplashAction = onPreviewSplash && group.fields.some(field => field.binding.target === 'splash')
    const title = themeGroupTitle(group, locale)
    const description = themeGroupDescription(group, locale)
    return <section key={group.id} className="appearance-settings-group" aria-label={title} data-theme-group={group.id}>
      <div className="appearance-group-head">
        <div className="appearance-group-head-row">
          <h3 className="appearance-group-title" title={title}>{title}</h3>
          {headerField && renderField(headerField)}
          {(resetColorsAction || previewSplashAction) && (
            <div className="appearance-group-tools">
              {resetColorsAction && <IconButton label={t('settings.themeFields.resetColors')} icon={<RotateCcwIcon />} disabled={disabled} onClick={onResetColors} />}
              {previewSplashAction && <IconButton label={t('settings.themeFields.replaySplash')} icon={<MonitorPlayIcon />} disabled={disabled} onClick={onPreviewSplash} />}
            </div>
          )}
        </div>
        {description && <p className="hint">{description}</p>}
      </div>
      {bodyFields.length > 0 && (swatchGroup
        ? <div className="appearance-swatch-grid">
          {bodyFields.map(field => <ColorPickerField key={field.key} compact disabled={disabled || disabledThemeField(field, fields, appearance, values)} preserveAlpha label={themeFieldLabel(field, locale)} value={String(themeFieldValue(field, appearance, values))} onChange={next => onChange(field, next)} onCommit={onCommit} />)}
        </div>
        : <div className="appearance-group-fields">{groupFields(bodyFields)}</div>)}
    </section>
  })}</>

  /** 连续数值微调合并进同一个调节块：一屏能用更少的纵向空间把圆角、间距等一起调完。 */
  function groupFields(visibleFields: ThemeSettingsField[]) {
    const nodes: ReactNode[] = []
    for (let index = 0; index < visibleFields.length;) {
      const field = visibleFields[index]
      if (themeSettingsPresentation(field) !== 'slider-cluster') {
        nodes.push(renderField(field))
        index++
        continue
      }
      const run: ThemeSettingsField[] = []
      while (index < visibleFields.length && themeSettingsPresentation(visibleFields[index]) === 'slider-cluster') run.push(visibleFields[index++])
      nodes.push(<div key={`cluster-${run[0].key}`} className="appearance-slider-cluster">{run.map(field => renderSlider(field, true))}</div>)
    }
    return nodes
  }
}
