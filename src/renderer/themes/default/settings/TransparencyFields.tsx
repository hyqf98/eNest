/**
 * 「设置 → 主题」中的标题栏和设置卡片透明度属于壳级布局，不随主题包切换。
 * 滑块显示从左到右递增的透明度百分比；存储仍是不透明度（0 全透明、1 实色），只在表单边界换算。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppearanceStore } from '@renderer/hooks/useAppearance'
import { useI18n } from '@renderer/hooks/useI18n'
import { Slider } from '@renderer/components/ui/Slider'
import type { ResolvedAppearance, ThemeIdentity, ThemeSettingsField, ThemeSettingValue } from '@shared/types/appearance'
import { DEFAULT_THEME_IDENTITY } from '@shared/theme/builtinThemes'
import { themeProfileKey } from '@shared/theme/appearance'
import { Field } from './SettingsFields'

/** 取整到 4 位小数：`1 - 0.2` 会得到 0.8，但 `1 - 0.82` 这类会得到 0.18000000000000005，直接喂 Slider 会露出长尾。 */
const round = (value: number) => Math.round(value * 10_000) / 10_000

export function TransparencyFields() {
  const appearance = useAppearanceStore((s) => s.appearance)
  const packs = useAppearanceStore((s) => s.packs)
  const { t } = useI18n()

  /** 两个字段都从当前主题的 schema 里取：主题可以决定是否暴露这两个滑块。 */
  const activePack = packs.find(pack => pack.source === DEFAULT_THEME_IDENTITY.source && pack.id === DEFAULT_THEME_IDENTITY.id)
  const fieldFor = (key: string) => activePack?.settings.groups
    .flatMap(group => group.fields)
    .find(field => field.binding.target === 'layout' && field.binding.key === key && field.type === 'slider')
  const tabField = fieldFor('tabOpacity')
  const cardField = fieldFor('cardOpacity')

  const min = Math.max(0, tabField?.min ?? 0)
  const max = Math.min(1, tabField?.max ?? 1)
  const step = tabField?.step ?? 0.05
  const tabEnabled = Boolean(tabField) && Number.isFinite(min) && Number.isFinite(max) && min < max && Number.isFinite(step) && step > 0

  const [tabDraft, setTabDraft] = useState<number | null>(null)
  const [cardDraft, setCardDraft] = useState<number | null>(null)
  const tabDraftRef = useRef<number | null>(null)
  const cardDraftRef = useRef<number | null>(null)
  const tabVersion = useRef(0)
  const requestVersion = useRef(0)
  const mounted = useRef(true)
  const saves = useRef(Promise.resolve())

  // 两个变量在离开页面时回到已保存值，避免预览残留在其它窗口。
  const restore = useCallback(() => {
    const layout = useAppearanceStore.getState().appearance.layout
    document.documentElement.style.setProperty('--appearance-tab-opacity', String(layout.tabOpacity ?? 0))
    document.documentElement.style.setProperty('--appearance-card-opacity', String(layout.cardOpacity ?? 0.2))
  }, [])
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; restore() }
  }, [restore])

  const commit = (field: ThemeSettingsField | undefined, value: ThemeSettingValue, version?: number) => {
    if (!field) return
    const request = ++requestVersion.current
    saves.current = saves.current.then(async () => {
      const state = useAppearanceStore.getState()
      try {
        const currentField = state.packs.find(pack => pack.source === DEFAULT_THEME_IDENTITY.source && pack.id === DEFAULT_THEME_IDENTITY.id)
          ?.settings.groups.flatMap(group => group.fields)
          .find(candidate => candidate.binding.target === 'layout' && candidate.binding.key === field.binding.key && candidate.type === field.type)
        if (!currentField) throw new Error('Host layout binding unavailable')
        await state.updateThemeProfile({ theme: { ...DEFAULT_THEME_IDENTITY }, values: { [currentField.key]: value } })
      } finally {
        if (mounted.current && version !== undefined && version === tabVersion.current) {
          tabDraftRef.current = null
          setTabDraft(null)
          restore()
        }
        // request 只用于抑制过期会话的报错提示，这里无需额外状态
        void request
      }
    })
  }

  const previewTab = (transparency: number) => {
    if (!tabEnabled) return
    const stored = Math.min(max, Math.max(min, round(1 - transparency)))
    tabVersion.current++
    tabDraftRef.current = stored
    setTabDraft(stored)
    document.documentElement.style.setProperty('--appearance-tab-opacity', String(stored))
    return stored
  }
  const previewCard = (transparency: number) => {
    if (!cardField) return
    const stored = Math.min(1, Math.max(0, round(1 - transparency)))
    cardDraftRef.current = stored
    setCardDraft(stored)
    document.documentElement.style.setProperty('--appearance-card-opacity', String(stored))
    return stored
  }

  const tabStored = tabDraft ?? appearance.layout.tabOpacity ?? 0
  const cardStored = cardDraft ?? appearance.layout.cardOpacity ?? 0.2
  if (!tabField && !cardField) return null

  return (
    <>
      {tabField && (
        <Field
          label={t('settings.transparency.titlebar')}
          desc={t('settings.transparency.titlebarDesc')}
        >
          <div className="appearance-slider-row">
            <Slider
              aria-label={t('settings.transparency.titlebar')}
              min={min} max={max} step={step}
              disabled={!tabEnabled}
              value={[round(1 - tabStored)]}
              onValueChange={([next]) => { previewTab(next) }}
              onValueCommit={([value]) => {
                const stored = previewTab(value)
                if (stored !== undefined) commit(tabField, stored, tabVersion.current)
              }}
            />
            <output>{Math.round(round(1 - tabStored) * 100)}%</output>
          </div>
        </Field>
      )}
      {cardField && (
        <Field
          label={t('settings.transparency.card')}
          desc={t('settings.transparency.cardDesc')}
        >
          <div className="appearance-slider-row">
            <Slider
              aria-label={t('settings.transparency.card')}
              min={0} max={1} step={cardField.step ?? 0.05}
              value={[round(1 - cardStored)]}
              onValueChange={([next]) => { previewCard(next) }}
              onValueCommit={([value]) => {
                const stored = previewCard(value)
                if (stored !== undefined) commit(cardField, stored)
              }}
            />
            <output>{Math.round(round(1 - cardStored) * 100)}%</output>
          </div>
        </Field>
      )}
    </>
  )
}
