/**
 * 「设置 → 主题 → 标签栏」通过默认主题 profile 的 layout 绑定编辑经典顶栏、悬浮圆轨和自动隐藏。
 * 导航布局属于壳，按已解析的外观快照生效；切换第三方主题不重置偏好或会话标签。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppearanceStore } from '@renderer/hooks/useAppearance'
import { useI18n } from '@renderer/hooks/useI18n'
import { Segmented } from '@renderer/components/ui/Segmented'
import { Switch } from '@renderer/components/ui/Switch'
import { Button } from '@renderer/components/ui/Button'
import type { ThemeIdentity, ThemeSettingsField, ThemeSettingValue } from '@shared/types/appearance'
import { DEFAULT_THEME_IDENTITY } from '@shared/theme/builtinThemes'
import { Field } from './SettingsFields'

export function TabBarFields() {
  const appearance = useAppearanceStore((s) => s.appearance)
  const packs = useAppearanceStore((s) => s.packs)
  const hydrated = useAppearanceStore((s) => s.hydrated)
  const { t } = useI18n()
  const [readFailed, setReadFailed] = useState(false)
  const [readAttempt, setReadAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    if (!hydrated) {
      void useAppearanceStore.getState().hydrate().catch(() => {
        if (!cancelled) setReadFailed(true)
      })
    }
    return () => { cancelled = true }
  }, [hydrated, readAttempt])

  // Navigation preferences use the host's existing profile even while another theme is active.
  const pack = hydrated ? packs.find(candidate => candidate.source === DEFAULT_THEME_IDENTITY.source && candidate.id === DEFAULT_THEME_IDENTITY.id) : undefined

  if (!hydrated) {
    return (
      <p className="desc appearance-inline-status" role="status">
        {readFailed ? t('settings.tabbar.readFailed') : t('common.loading')}
        {readFailed && <Button variant="ghost" size="sm" onClick={() => { setReadFailed(false); setReadAttempt(value => value + 1) }}>{t('settings.tabbar.retry')}</Button>}
      </p>
    )
  }
  if (!pack) return <p className="desc appearance-inline-status" role="status">{t('settings.tabbar.unavailable')}</p>
  return (
    <TabBarControls
      key={JSON.stringify([pack.source, pack.id, pack.version, pack.settings.version])}
      identity={DEFAULT_THEME_IDENTITY}
      fields={pack.settings.groups.flatMap(group => group.fields)}
    />
  )
}

/** Only schema-declared bindings are writable; drafts never mutate the appearance store. */
function TabBarControls({ identity, fields }: {
  identity: ThemeIdentity
  fields: ThemeSettingsField[]
}) {
  const appearance = useAppearanceStore((s) => s.appearance)
  const { t } = useI18n()
  const fieldFor = (key: string, type: ThemeSettingsField['type']) => fields.find(field => field.binding.target === 'layout' && field.binding.key === key && field.type === type)
  const styleField = fieldFor('tabStyle', 'select')
  const autoHideField = fieldFor('tabAutoHide', 'switch')
  const tabStyle = appearance.layout.tabStyle === 'orb' ? 'orb' : 'classic'
  const isClassic = tabStyle === 'classic'
  const [saveFailed, setSaveFailed] = useState(false)
  const requestVersion = useRef(0)
  const mounted = useRef(true)
  const saves = useRef(Promise.resolve())

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const commit = useCallback((field: ThemeSettingsField | undefined, value: ThemeSettingValue) => {
    if (!field) return
    const request = ++requestVersion.current
    setSaveFailed(false)
    // Serialize commits without disabling a slider that may already be in another gesture.
    saves.current = saves.current.then(async () => {
      const state = useAppearanceStore.getState()
      try {
        const currentField = state.packs.find(pack => pack.source === identity.source && pack.id === identity.id)
          ?.settings.groups.flatMap(group => group.fields).find(candidate => candidate.binding.target === 'layout' && candidate.binding.key === field.binding.key && candidate.type === field.type)
        if (!currentField) throw new Error('Host navigation binding unavailable')
        await state.updateThemeProfile({ theme: { ...identity }, values: { [currentField.key]: value } })
      } catch {
        if (mounted.current && request === requestVersion.current) setSaveFailed(true)
      }
    })
  }, [identity])

  const autoHideLabel = t('settings.tabbar.autoHide')
  return (
    <>
      <Field
        label={t('settings.general.tabStyle')}
        desc={t('settings.general.tabStyleDesc')}
      >
        <Segmented
          ariaLabel={t('settings.general.tabStyle')}
          value={tabStyle}
          disabled={!styleField}
          options={[
            { value: 'classic', label: t('settings.general.tabStyleClassic'), disabled: !styleField?.options?.some(option => option.value === 'classic') },
            { value: 'orb', label: t('settings.general.tabStyleOrb'), disabled: !styleField?.options?.some(option => option.value === 'orb') },
          ]}
          onChange={next => commit(styleField, next)}
        />
      </Field>
      {isClassic && (
        <Field label={autoHideLabel} desc={t('settings.tabbar.autoHideDesc')}>
          <Switch
            aria-label={autoHideLabel}
            checked={appearance.layout.tabAutoHide === true}
            disabled={!autoHideField}
            onCheckedChange={next => commit(autoHideField, next)}
          />
        </Field>
      )}
      {(!styleField || (isClassic && !autoHideField)) && <p className="desc">{t('settings.tabbar.partialUnavailable')}</p>}
      {saveFailed && <p className="desc" role="alert">{t('settings.tabbar.saveFailed')}</p>}
    </>
  )
}
