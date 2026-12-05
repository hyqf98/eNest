// 标准 Quick 快捷键以候选卡片显示；已有组合无法匹配预设时仍保留自定义录制。
import { useEffect, useState } from 'react'
import { useI18n } from '@renderer/hooks/useI18n'
import { ShortcutRecorder } from './ShortcutRecorder'
import { formatAccelerator } from './shortcutCapture'
import { useShortcutProbe } from './useShortcutProbe'
import { ShortcutProbeFeedback } from './ShortcutProbeFeedback'

const PRESETS = ['Alt+Space', 'Control+Space']
/** 预设快捷键列表；设置页「恢复默认」也使用这一份。 */
export const QUICK_PRESET_HOTKEYS: readonly string[] = PRESETS

/** Only persisted, successfully registered keys are marked active. */
export function HotkeyPresetCards({ hotkeys, activeHotkey, registered, forced = [], disabled, enabled, systemConfirmationRequired, onChange }: {
  hotkeys: string[]
  activeHotkey: string
  registered: string[]
  /** 通过低级键盘钩子强制接管的键（Windows） */
  forced?: string[]
  disabled: boolean
  enabled: boolean
  systemConfirmationRequired?: boolean
  onChange(hotkeys: string[], activeHotkey: string, overrideToken?: string, force?: boolean): void
}) {
  const { t } = useI18n()
  const custom = hotkeys.find(key => !PRESETS.includes(key)) ?? ''
  const [draft, setDraft] = useState(custom)
  const [recording, setRecording] = useState(false)
  const [editing, setEditing] = useState(false)
  const draftProbe = useShortcutProbe(draft !== custom ? draft : '', recording, 'quick')
  const save = (overrideToken?: string, force?: boolean): void => {
    onChange([...PRESETS, ...(!PRESETS.includes(draft) ? [draft] : [])], draft, overrideToken, force)
  }
  useEffect(() => setDraft(custom), [custom])
  // 录制完成后草稿即新组合键；探测空闲直接自动保存（冲突时在卡片下方确认或强制覆盖）。
  useEffect(() => {
    if (recording || !draft || draft === custom) return
    if (draftProbe.probe?.status === 'free') save()
  }, [recording, draft, custom, draftProbe.probe?.status])
  const cardState = (key: string) => ({
    active: activeHotkey === key,
    forced: forced.includes(key),
    badge: systemConfirmationRequired && activeHotkey === key ? t('settings.hotkeyCards.badgePending')
      : registered.includes(key) ? (forced.includes(key) ? t('settings.hotkeyCards.badgeForced') : t('settings.hotkeyCards.badgeActive')) : undefined
  })
  return (
    <>
      <div className="hotkey-cards">
        {PRESETS.map((key, index) => {
          const state = cardState(key)
          return (
            <button type="button" key={key}
              className={`hotkey-card${state.active ? ' active' : ''}${state.forced ? ' is-forced' : ''}`}
              disabled={disabled || recording} aria-pressed={state.active}
              onClick={() => onChange([...PRESETS, ...(custom ? [custom] : [])], key)}>
              <span className="hotkey-card-top">
                <span className="hotkey-card-slot">{t('settings.hotkeyCards.presetSlot', { slot: index === 0 ? 'A' : 'B' })}</span>
                {state.badge && <span className="hotkey-card-badge">{state.badge}</span>}
              </span>
              <span className="hotkey-card-acc">{formatAccelerator(key)}</span>
              <span className="hotkey-card-foot">{state.active
                ? systemConfirmationRequired ? t('settings.hotkeyCards.confirmInSystem')
                  : registered.includes(key) ? t('settings.hotkeyCards.activeNow') : t('settings.hotkeyCards.selectedNotActive')
                : t('settings.hotkeyCards.clickToSwitch')}</span>
            </button>
          )
        })}
        {/* 自定义卡片：默认与预设卡同样式；点击原位切换为录制，实时显示按下的组合键。 */}
        {editing || recording ? (
          <div className={`hotkey-card hotkey-card-custom is-recording${cardState(custom).active ? ' active' : ''}`}>
            <span className="hotkey-card-top"><span className="hotkey-card-slot">{t('settings.hotkeyCards.custom')}</span>
              {cardState(custom).badge && <span className="hotkey-card-badge">{cardState(custom).badge}</span>}</span>
            <ShortcutRecorder value={draft} onChange={setDraft} disabled={disabled} label={t('settings.hotkeyCards.customAria')} autoStart
              onRecordingChange={active => { setRecording(active); if (!active) setEditing(false) }} compact />
            <span className="hotkey-card-foot">{recording ? t('settings.hotkeyCards.recordingHint') : t('settings.hotkeyCards.pressKeys')}</span>
          </div>
        ) : (
          <button type="button"
            className={`hotkey-card hotkey-card-custom${cardState(custom).active ? ' active' : ''}${cardState(custom).forced ? ' is-forced' : ''}`}
            disabled={disabled} aria-pressed={cardState(custom).active && !!custom}
            onClick={() => { setDraft(custom); setEditing(true) }}>
            <span className="hotkey-card-top"><span className="hotkey-card-slot">{t('settings.hotkeyCards.custom')}</span>
              {cardState(custom).badge && <span className="hotkey-card-badge">{cardState(custom).badge}</span>}</span>
            <span className="hotkey-card-acc">{custom ? formatAccelerator(custom) : t('settings.hotkeyCards.customPlaceholder')}</span>
            <span className="hotkey-card-foot">{custom
              ? cardState(custom).active ? t('settings.hotkeyCards.activeEditHint') : t('settings.hotkeyCards.clickToEdit')
              : t('settings.hotkeyCards.clickToSet')}</span>
          </button>
        )}
      </div>
      {!recording && !editing && custom && draft && draft !== custom && <ShortcutProbeFeedback {...draftProbe}
        inactive={!enabled} disabled={disabled} onRetry={draftProbe.recheck} onConfirm={token => save(token)}
        onForce={() => save(undefined, true)} />}
    </>
  )
}
