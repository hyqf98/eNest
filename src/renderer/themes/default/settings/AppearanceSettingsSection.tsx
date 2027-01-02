// 主题配置只管模式和已安装主题，参数、预览与保存都跟随当前主题的声明。
import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { CustomFontMeta, ThemeMode } from '@shared/types/appearanceRegistration'
import type { ResolvedAppearance, ThemeIdentity, ThemeProfilePatch, ThemeSettingValue, ThemeSettingsField } from '@shared/types/appearance'
import { appearanceStyleProperties, composeFontStacks, themeProfileKey } from '@shared/theme/appearance'
import { themePackName } from '@shared/theme/themeLabels'
import { useAppearanceStore } from '@renderer/hooks/useAppearance'
import { useI18n } from '@renderer/hooks/useI18n'
import { applyAppearanceToDom } from '@renderer/services/appearanceDom'
import { shellApi } from '@renderer/services/shellApi'
import { IconButton } from '@renderer/components/ui/IconButton'
import { PaletteIcon, RotateCcwIcon, RotateCwIcon } from '@renderer/components/icons'
import { Field, SettingsEmpty } from './SettingsFields'
import { Segmented } from '@renderer/components/ui/Segmented'
import { ThemeSelectionCards } from './ThemeSelectionCards'
import { themeFieldValue, ThemeSettingsFields } from './ThemeSettingsFields'
import './appearanceSettings.css'

function previewField(appearance: ResolvedAppearance, field: ThemeSettingsField, value: ThemeSettingValue): void {
  const binding = field.binding
  if (binding.target === 'token') appearance.tokens[binding.key] = String(value)
  else if (binding.target === 'layout') (appearance.layout[binding.key] as unknown) = value
  else if (binding.target === 'component') (appearance.components[binding.key] as unknown) = value
  else if (binding.target === 'font') (appearance.fonts[binding.key] as unknown) = value
  else if (binding.target === 'splash') (appearance.splash[binding.key] as unknown) = value
  else if (binding.target === 'notification') (appearance.notifications[binding.key] as unknown) = value
  else if (binding.target === 'background') {
    if (binding.key === 'effect') appearance.background.effect = field.type === 'switch' ? value ? appearance.background.effect : 'none' : String(value)
    else (appearance.background[binding.key] as unknown) = value
  }
}

export function AppearanceSettingsSection() {
  const appearance = useAppearanceStore(useShallow(({ appearance, profile, packs, customFonts, hydrated }) => ({ appearance, profile, packs, customFonts, hydrated })))
  const { t, locale } = useI18n()
  const [draft, setDraft] = useState<{ theme: string; values: Record<string, ThemeSettingValue> }>()
  const [switching, setSwitching] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const [importingFont, setImportingFont] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)
  const pending = useRef<ThemeProfilePatch | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const saves = useRef(Promise.resolve())
  const saveCount = useRef(0)
  const draftVersion = useRef(0)
  const activeKey = themeProfileKey(appearance.profile.identity)
  const activePack = appearance.packs.find(pack => pack.source === appearance.profile.identity.source && pack.id === appearance.profile.identity.id)
  const fields = activePack?.settings.groups.flatMap(group => group.fields) ?? []
  const drafts = draft?.theme === activeKey ? draft.values : undefined
  const mergedValues = { ...appearance.profile.values, ...drafts }

  const mediaValues = (field: ThemeSettingsField, value: ThemeSettingValue): Record<string, ThemeSettingValue> => {
    const next: Record<string, ThemeSettingValue> = { [field.key]: value }
    const kind = fields.find(candidate => candidate.binding.target === field.binding.target &&
      candidate.binding.key === (field.binding.target === 'splash' ? 'type' : 'kind'))
    if (!kind) return next
    if (value && typeof value === 'object') next[kind.key] = value.type
    else {
      // 用户可能已切回渐变，删除暂存的图片时只清理该文件引用。
      const previous = themeFieldValue(field, appearance.appearance, mergedValues)
      const currentKind = themeFieldValue(kind, appearance.appearance, mergedValues)
      if (previous && typeof previous === 'object' && currentKind === previous.type) {
        next[kind.key] = kind.options?.some(option => option.value === 'none') ? 'none' : kind.default
      }
    }
    return next
  }

  const flush = (): Promise<void> => {
    clearTimeout(timer.current)
    const patch = pending.current
    pending.current = null
    if (!patch) return saves.current
    const version = draftVersion.current
    saveCount.current++
    setSaving(true)
    saves.current = saves.current.catch(() => undefined).then(async () => {
      try {
        await useAppearanceStore.getState().updateThemeProfile(patch)
        setError(undefined)
      } catch {
        setError(t('settings.appearance.saveFailedRestore'))
      } finally {
        saveCount.current--
        setSaving(saveCount.current > 0)
        if (version === draftVersion.current && !pending.current) setDraft(undefined)
      }
    })
    return saves.current
  }
  const flushRef = useRef(flush)
  flushRef.current = flush

  useEffect(() => {
    void useAppearanceStore.getState().hydrate().catch(() => setError(t('settings.appearance.readFailed')))
    return () => {
      void flushRef.current()
      applyAppearanceToDom(useAppearanceStore.getState().appearance)
    }
  }, [t])

  useEffect(() => {
    if (!drafts) {
      applyAppearanceToDom(appearance.appearance)
      return
    }
    const preview = structuredClone(appearance.appearance)
    const fontDraft = fields.some(field => field.binding.target === 'font' && ['latin', 'cjk'].includes(field.binding.key) && Object.hasOwn(drafts, field.key))
    const originalBody = preview.fonts.body
    for (const field of fields) if (Object.hasOwn(drafts, field.key)) previewField(preview, field, drafts[field.key])
    if (fontDraft) {
      const modeFonts = activePack?.variants[preview.mode].fonts
      preview.fonts.body = composeFontStacks(preview.fonts.latin || modeFonts?.latin || '', preview.fonts.cjk || modeFonts?.cjk || '') || originalBody
      if (!preview.fonts.heading || preview.fonts.heading === originalBody) preview.fonts.heading = preview.fonts.body
    }
    for (const [property, value] of Object.entries(appearanceStyleProperties(preview))) {
      if (document.documentElement.style.getPropertyValue(property) !== value) document.documentElement.style.setProperty(property, value)
    }
    document.documentElement.dataset.notificationLayout = preview.notifications.layout
    document.documentElement.dataset.notificationAccent = preview.notifications.accent
    document.documentElement.dataset.notificationShadow = preview.notifications.shadow
  }, [appearance.appearance, drafts, activePack])

  const queue = (field: ThemeSettingsField, value: ThemeSettingValue) => {
    if (pending.current && themeProfileKey(pending.current.theme) !== activeKey) void flush()
    const patch = pending.current ?? { theme: { ...appearance.profile.identity }, values: {} }
    const values = field.type === 'media' ? mediaValues(field, value) : { [field.key]: value }
    if (field.type === 'token' && field.binding.target === 'token') {
      const mode = appearance.appearance.mode
      patch.colors = { ...patch.colors, [mode]: { ...patch.colors?.[mode], [field.binding.key]: value as string } }
    } else patch.values = { ...patch.values, ...values }
    pending.current = patch
    draftVersion.current++
    setDraft(previous => ({
      theme: activeKey,
      values: previous?.theme === activeKey ? { ...previous.values, ...values } : values,
    }))
    clearTimeout(timer.current)
    // 拖动只预览，松手或键盘调节完成后再提交到其他窗口。
    if (field.type !== 'slider') timer.current = setTimeout(() => { void flushRef.current() }, 160)
  }

  const activate = async (identity: ThemeIdentity) => {
    const key = themeProfileKey(identity)
    setSwitching(key)
    await flush()
    try { await useAppearanceStore.getState().activateTheme(identity); setError(undefined) }
    catch { setError(t('settings.appearance.themeSwitchFailed')) }
    finally { setSwitching(current => current === key ? null : current) }
  }

  const setMode = async (mode: ThemeMode) => {
    await flush()
    try { await useAppearanceStore.getState().setMode(mode) }
    catch { setError(t('settings.appearance.modeSaveFailed')) }
  }

  const pickMedia = async (field: ThemeSettingsField) => {
    const theme = { ...appearance.profile.identity }
    await flush()
    try {
      if (!shellApi.pickAppearanceMedia) throw new Error('native media import unavailable')
      const media = await shellApi.pickAppearanceMedia({ imageOnly: field.binding.target === 'splash' })
      if (media) await useAppearanceStore.getState().updateThemeProfile({ theme, values: mediaValues(field, media) })
    } catch { setError(t('settings.appearance.mediaImportFailed')) }
  }

  const importFont = async (field: ThemeSettingsField) => {
    const theme = { ...appearance.profile.identity }
    await flush()
    setImportingFont(field.key)
    try {
      if (!shellApi.importAppearanceFont) throw new Error('native font import unavailable')
      const font = await shellApi.importAppearanceFont()
      if (font) {
        await useAppearanceStore.getState().refresh()
        await useAppearanceStore.getState().updateThemeProfile({ theme, values: { [field.key]: `"${font.family}", sans-serif` } })
      }
    } catch { setError(t('settings.appearance.fontImportFailed')) }
    finally { setImportingFont(null) }
  }

  const removeFont = async (font: CustomFontMeta) => {
    await flush()
    try {
      if (!shellApi.removeAppearanceFont) throw new Error('native font management unavailable')
      await shellApi.removeAppearanceFont(font.id)
      await useAppearanceStore.getState().refresh()
    } catch { setError(t('settings.appearance.fontRemoveFailed')) }
  }

  const resetTheme = async () => {
    await flush()
    try {
      await useAppearanceStore.getState().updateThemeProfile({ theme: appearance.profile.identity, reset: true })
      setError(undefined)
    } catch { setError(t('settings.appearance.resetThemeFailed')) }
  }

  const resetColors = async () => {
    await flush()
    try {
      const colors = Object.fromEntries(Object.keys(appearance.profile.colors[appearance.appearance.mode] ?? {}).map(key => [key, null]))
      await useAppearanceStore.getState().updateThemeProfile({ theme: appearance.profile.identity, colors: { [appearance.appearance.mode]: colors } })
    } catch { setError(t('settings.appearance.colorsResetFailed')) }
  }

  const reload = () => {
    setError(undefined)
    void useAppearanceStore.getState().refresh().catch(() => setError(t('settings.appearance.readFailed')))
  }

  return (
    <div className="appearance-settings-stack">
      <section className="s-card appearance-settings appearance-card appearance-card-switch" aria-busy={Boolean(switching)} aria-label={t('settings.appearance.configCardAria')}>
        <header className="appearance-card-head">
          <h2>{t('settings.appearance.configTitle')}</h2>
          <p className="hint">
            {appearance.packs.length > 1
              ? t('settings.appearance.configHintMany', { count: String(appearance.packs.length) })
              : t('settings.appearance.configHintSingle')}
          </p>
        </header>
        <Field className="appearance-field appearance-field-segmented" label={t('settings.appearance.modeAria')}>
          <Segmented className="theme-setting-segmented" ariaLabel={t('settings.appearance.modeAria')} value={appearance.appearance.requestedMode} onChange={mode => void setMode(mode)} options={[
            { value: 'light', label: t('settings.appearance.modeLight') }, { value: 'dark', label: t('settings.appearance.modeDark') }, { value: 'system', label: t('settings.appearance.modeSystem') },
          ]} />
        </Field>
        {!appearance.hydrated
          ? error ? <p className="desc appearance-inline-status is-error" role="alert">{error}
              <IconButton label={t('settings.appearance.reload')} icon={<RotateCwIcon />} onClick={reload} /></p>
            : <div className="pk-loading-state" role="status">{t('settings.appearance.loadingThemes')}</div>
          : appearance.packs.length > 0
            ? <ThemeSelectionCards packs={appearance.packs} selected={appearance.profile.identity} mode={appearance.appearance.mode}
                applied={appearance.appearance} pendingKey={switching} disabled={Boolean(switching) || importingFont !== null}
                onSelect={identity => void activate(identity)} />
            : <SettingsEmpty icon={<PaletteIcon />} title={t('settings.appearance.emptyThemes')}
                action={<IconButton label={t('settings.appearance.reload')} icon={<RotateCwIcon />} onClick={reload} />} />}
      </section>

      <section className="s-card appearance-settings appearance-card appearance-card-tuning" aria-busy={Boolean(switching)} aria-label={t('settings.appearance.tuningCardAria')}>
        <div className="appearance-card-head">
          <div className="appearance-parameter-title">
            <h2>{t('settings.appearance.tuningTitle')}</h2>
            {activePack && <span>{themePackName(activePack, locale)}</span>}
          </div>
          <div className="appearance-group-tools">
            <span className="appearance-save-status" role="status">{saving
              ? <span className="pk-loading-state is-compact">{t('settings.appearance.saving')}</span>
              : t('settings.appearance.savedHint')}</span>
            {activePack && <IconButton label={t('settings.appearance.resetTheme')} icon={<RotateCcwIcon />} disabled={Boolean(switching)} onClick={resetTheme} />}
          </div>
        </div>
        {appearance.hydrated && error && <p className="desc appearance-inline-status is-error" role="alert">{error}</p>}
        {appearance.appearance.diagnostics.some(item => item.code === 'home.recovery') && <div className="appearance-recovery" role="status"><p>{t('settings.appearance.recoveryNotice')}</p><IconButton label={retrying ? t('settings.appearance.retrying') : t('settings.appearance.retryTheme')} icon={<RotateCwIcon />} disabled={retrying} aria-busy={retrying} onClick={async () => {
          await flush()
          setRetrying(true)
          try {
            if (!shellApi.retryHome) throw new Error('native recovery unavailable')
            await shellApi.retryHome()
            await useAppearanceStore.getState().refresh()
          } catch { setError(t('settings.appearance.retryFailed')) }
          finally { setRetrying(false) }
        }} /></div>}
        {activePack && activePack.settings.groups.length > 0
          ? <ThemeSettingsFields key={activeKey} schema={activePack.settings}
              appearance={appearance.appearance} values={mergedValues} customFonts={appearance.customFonts}
              importingFont={importingFont} palettes={activePack.palettes} disabled={Boolean(switching)}
              onChange={queue} onCommit={() => void flush()} onPickMedia={field => void pickMedia(field)}
              onImportFont={field => void importFont(field)} onRemoveFont={font => void removeFont(font)}
              onResetColors={() => void resetColors()}
              onPreviewSplash={() => { void flush().then(() => window.dispatchEvent(new Event('enest:preview-splash'))) }} />
          : appearance.hydrated && <p className="desc appearance-inline-status">{t('settings.appearance.tuningHintEmpty')}</p>}
        {appearance.appearance.animation.requested !== appearance.appearance.animation.effective && <p className="desc appearance-inline-status">{t('settings.appearance.animationReduced')}</p>}
      </section>
    </div>
  )
}
