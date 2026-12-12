// 设置页只编辑下次启动的 GPU 偏好；自定义主题也使用这个宿主控件，不获取设置写权限。
import { useEffect, useId, useState } from 'react'
import { Switch } from '@renderer/components/ui/Switch'
import { notify } from '@renderer/features/notification/notifyService'
import { useI18n } from '@renderer/hooks/useI18n'
import { shellApi } from '@renderer/services/shellApi'
import type { HardwareAccelState } from '@shared/types/shell'

export function GpuRenderingSetting() {
  const { t } = useI18n()
  const id = useId()
  const [preference, setPreference] = useState<HardwareAccelState | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (saving) return
    let active = false
    let revision = 0
    let retry: number | undefined
    const cancel = () => {
      revision++
      window.clearTimeout(retry)
    }
    const refresh = async (attempt = 0) => {
      if (!active) return
      cancel()
      const current = revision
      try {
        const state = await shellApi.getHardwareAcceleration()
        if (current !== revision) return
        setPreference(state)
        const { rendering } = state
        if (attempt < 4 && (!rendering || rendering.compositing === 'unknown' || rendering.rasterization === 'unknown')) {
          retry = window.setTimeout(() => void refresh(attempt + 1), 250 * 2 ** attempt)
        }
      } catch {
        if (current === revision) notify.error(t('settings.general.hardwareAccelReadFailed'))
      }
    }
    const syncActivity = () => {
      const next = !document.hidden && document.hasFocus()
      if (active === next) return
      active = next
      if (active) void refresh()
      else cancel()
    }
    const off = shellApi.onEvent(event => {
      if (event.type === 'settings-changed' && event.generalKeys.includes('hardwareAcceleration')) void refresh()
    })
    document.addEventListener('visibilitychange', syncActivity)
    window.addEventListener('focus', syncActivity)
    window.addEventListener('blur', syncActivity)
    syncActivity()
    return () => {
      cancel()
      off()
      document.removeEventListener('visibilitychange', syncActivity)
      window.removeEventListener('focus', syncActivity)
      window.removeEventListener('blur', syncActivity)
    }
  }, [saving, t])

  async function change(next: boolean) {
    if (!preference || next === preference.enabled || saving) return
    setSaving(true)
    try {
      const result = await shellApi.setHardwareAcceleration(next)
      setPreference(result)
      if (result.restartIssue === 'plugin-save') notify.error(t('settings.general.hardwareAccelPluginsUnsaved'))
      if (result.restartIssue === 'manual-restart') notify.error(t('settings.general.hardwareAccelManualRestart'))
    } catch {
      notify.error(t('settings.general.hardwareAccelSaveFailed'))
    } finally { setSaving(false) }
  }

  const rendering = preference?.rendering
  return <div className="field gpu-rendering-setting">
    <div>
      <label className="label" htmlFor={id}>{t('settings.general.hardwareAccel')}</label>
      <p className="desc" id={`${id}-rendering`}>{t('settings.general.hardwareAccelCurrent', {
        compositing: t(`settings.general.hardwareAccelCompositing.${rendering?.compositing ?? 'unknown'}`),
        rasterization: t(`settings.general.hardwareAccelRasterization.${rendering?.rasterization ?? 'unknown'}`),
      })}</p>
      {preference?.needRestart && <p className="desc" role="status" id={`${id}-pending`}>{t('settings.general.hardwareAccelPending')}</p>}
    </div>
    <Switch id={id} checked={preference?.enabled ?? true} disabled={!preference || saving} onCheckedChange={change}
      aria-describedby={preference?.needRestart ? `${id}-rendering ${id}-pending` : `${id}-rendering`} title={t('settings.general.hardwareAccelDesc')} />
  </div>
}
