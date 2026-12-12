/** 各区域的透明度共用默认主题档案。拖动只预览，提交后按各自最近一次回执恢复确认值。 */
import { useEffect, useRef, useState } from 'react'
import { useAppearanceStore } from '@renderer/hooks/useAppearance'
import { useI18n } from '@renderer/hooks/useI18n'
import { Slider } from '@renderer/components/ui/Slider'
import type { AppearanceLayout, ThemePackV2 } from '@shared/types/appearance'
import { DEFAULT_THEME_IDENTITY } from '@shared/theme/builtinThemes'
import { LAYOUT_OPACITY, LAYOUT_OPACITY_KEYS, layoutOpacityValue, type LayoutOpacityKey } from '@shared/theme/layoutOpacity'
import { themeFieldHelp, themeFieldLabel } from '@shared/theme/themeLabels'
import { Field } from './SettingsFields'

type OpacityDrafts = Partial<Record<LayoutOpacityKey, number>>
const inverse = (value: number) => Math.round((1 - value) * 10_000) / 10_000

function opacityFields(packs: ThemePackV2[]) {
  return packs.find(pack => pack.source === DEFAULT_THEME_IDENTITY.source && pack.id === DEFAULT_THEME_IDENTITY.id)
    ?.settings.groups.flatMap(group => group.fields).filter(field => field.type === 'slider' && field.binding.target === 'layout') ?? []
}

function applyOpacity(layout: AppearanceLayout, drafts: OpacityDrafts = {}) {
  for (const key of LAYOUT_OPACITY_KEYS) {
    const { property } = LAYOUT_OPACITY[key]
    const value = String(layoutOpacityValue(key, drafts[key] ?? layout[key]))
    if (document.documentElement.style.getPropertyValue(property) !== value) document.documentElement.style.setProperty(property, value)
  }
}

export function TransparencyFields() {
  const layout = useAppearanceStore(state => state.appearance.layout)
  const packs = useAppearanceStore(state => state.packs)
  const { locale, t } = useI18n()
  const fields = opacityFields(packs)
  const [drafts, setDrafts] = useState<OpacityDrafts>({})
  const [saveFailed, setSaveFailed] = useState(false)
  const pending = useRef<Partial<Record<LayoutOpacityKey, symbol>>>({})
  const saves = useRef(Promise.resolve())

  useEffect(() => { applyOpacity(layout, drafts) }, [layout, drafts])
  useEffect(() => () => {
    pending.current = {}
    applyOpacity(useAppearanceStore.getState().appearance.layout)
  }, [])

  const commit = (key: LayoutOpacityKey, value: number) => {
    const request = Symbol(key)
    pending.current[key] = request
    setSaveFailed(false)
    saves.current = saves.current.then(async () => {
      try {
        const state = useAppearanceStore.getState()
        const field = opacityFields(state.packs).find(candidate => candidate.binding.key === key)
        if (!field) throw new Error('Host layout binding unavailable')
        await state.updateThemeProfile({ theme: { ...DEFAULT_THEME_IDENTITY }, values: { [field.key]: value } })
      } catch {
        if (pending.current[key] === request) setSaveFailed(true)
      } finally {
        if (pending.current[key] === request) {
          delete pending.current[key]
          setDrafts(current => current[key] === value ? { ...current, [key]: undefined } : current)
        }
      }
    })
  }

  return (
    <>
      {LAYOUT_OPACITY_KEYS.map(key => {
        const field = fields.find(candidate => candidate.binding.key === key)
        if (!field) return null
        const { slider } = LAYOUT_OPACITY[key]
        const min = Math.max(slider.min, field.min ?? slider.min)
        const max = Math.min(slider.max, field.max ?? slider.max)
        const step = field.step ?? slider.step
        const confirmed = layoutOpacityValue(key, layout[key])
        const transparency = inverse(drafts[key] ?? confirmed)
        const stored = (value: number) => Math.min(max, Math.max(min, inverse(value)))
        const label = themeFieldLabel(field, locale)
        return (
          <Field key={key} label={label} desc={themeFieldHelp(field, locale)}>
            <div className="appearance-slider-row">
              <Slider
                aria-label={label}
                min={inverse(max)} max={inverse(min)} step={step}
                value={[transparency]}
                onValueChange={([next]) => {
                  const value = stored(next)
                  const draft = value === confirmed && !pending.current[key] ? undefined : value
                  setDrafts(current => ({ ...current, [key]: draft }))
                }}
                onValueCommit={([next]) => commit(key, stored(next))}
              />
              <output>{Math.round(transparency * 100)}%</output>
            </div>
          </Field>
        )
      })}
      {saveFailed && <p className="desc" role="alert">{t('settings.appearance.saveFailedRestore')}</p>}
    </>
  )
}
