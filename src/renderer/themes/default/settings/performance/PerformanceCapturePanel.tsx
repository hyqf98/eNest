// 性能采集：录一段时间的资源占用并导出 Markdown 报告。只发宿主诊断请求，不在页面里测量。
// 从插件占用卡的标题栏图标点开，内容是一个小面板。
import { useEffect, useRef, useState } from 'react'
import { IconButton } from '@renderer/components/ui/IconButton'
import { DownloadIcon, PlayIcon, StopIcon } from '@renderer/components/icons'
import { useI18n } from '@renderer/hooks/useI18n'
import { isMockShell, shellApi } from '@renderer/services/shellApi'
import type { PerformanceCaptureState } from '@shared/types/performanceCapture'

/**
 * 开销约定：面板打开时读一次状态；只有正在录制时才每 5 秒轮询一次。
 * 空闲状态下不轮询，不录制就不花钱。
 * onRecordingChange 在「是否正在录制」变化时通知父级，标题栏图标据此高亮。
 */
export function PerformanceCapturePanel({ onRecordingChange }: { onRecordingChange?: (recording: boolean) => void }) {
  const { t, locale } = useI18n()
  const [state, setState] = useState<PerformanceCaptureState | null>(null)
  const [operation, setOperation] = useState<'start' | 'stop' | 'export' | null>(null)
  const busy = operation !== null
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const version = useRef(0)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; version.current++ } }, [])

  const running = state?.status === 'running' || state?.status === 'stopping'
  // 录制由主进程持有，面板隐藏后录制还在继续。面板只隐藏不卸载，这里的轮询照常跑，标题栏图标才跟得上。
  useEffect(() => { onRecordingChange?.(running) }, [running, onRecordingChange])

  const read = useRef(async (current: number) => {
    try {
      const next = await shellApi.getPerformanceCaptureState()
      if (mounted.current && current === version.current) { setState(next); setError(null) }
      return next
    } catch (reason) {
      if (mounted.current && current === version.current) setError(reason instanceof Error ? reason.message : String(reason))
      return null
    }
  })
  // 状态只在两处更新：面板打开时读一次；录制中每 5 秒读一次。空闲时不轮询，不录制就不花钱。
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      const next = await read.current(version.current)
      if (cancelled || !next) return
      if (next.status === 'running' || next.status === 'stopping') timer = setTimeout(() => { void poll() }, 5000)
    }
    if (running) void poll()
    else void read.current(version.current)
    return () => { cancelled = true; if (timer !== undefined) clearTimeout(timer) }
  }, [running])

  const act = async (action: 'start' | 'stop' | 'export') => {
    if (busy) return
    version.current++
    setOperation(action); setError(null); setNotice(null)
    try {
      if (action === 'export') {
        const result = await shellApi.exportPerformanceCapture(locale === 'en-US')
        if (mounted.current) setNotice(result.exported
          ? t('settings.performance.exported', { count: String(result.sampleCount) })
          : t('settings.performance.exportCancelled'))
      } else if (action === 'start') await shellApi.startPerformanceCapture()
      else await shellApi.stopPerformanceCapture()
      await read.current(version.current)
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      version.current++
      if (mounted.current) setOperation(null)
    }
  }
  const stopping = state?.status === 'stopping'
  const unavailable = isMockShell || state?.status === 'unavailable'
  const labels: Record<PerformanceCaptureState['status'], string> = {
    idle: t('settings.performance.statusIdle'), running: t('settings.performance.statusRunning'),
    stopping: t('settings.performance.statusStopping'), stopped: t('settings.performance.statusStopped'),
    unavailable: t('settings.performance.statusUnavailable')
  }
  const stops: Record<NonNullable<PerformanceCaptureState['stopReason']>, string> = {
    manual: t('settings.performance.stopManual'), 'time-limit': t('settings.performance.stopTimeLimit'),
    'sample-limit': t('settings.performance.stopSampleLimit'), 'size-limit': t('settings.performance.stopSizeLimit'),
    shutdown: t('settings.performance.stopShutdown')
  }
  return <div className="perf-capture" aria-labelledby="perf-capture-title" aria-busy={busy}>
    <div className="perf-capture-heading">
      <h3 id="perf-capture-title">{t('settings.performance.title')}</h3>
      {state && <span className="plugin-memory-badge" role="status">{labels[state.status]}</span>}
      {!state && !error && <span className="pk-loading-state is-compact" role="status">{t('settings.performance.loadingStatus')}</span>}
    </div>
    <p className="desc">{t('settings.performance.desc')}</p>
    <div className="performance-capture-actions">
      <IconButton
        label={state?.sampleCount ? t('settings.performance.startNew') : t('settings.performance.start')}
        icon={<PlayIcon />}
        aria-busy={operation === 'start'}
        disabled={busy || running || unavailable || !state}
        onClick={() => { void act('start') }}
      />
      <IconButton label={t('settings.performance.stop')} icon={<StopIcon />} disabled={busy || state?.status !== 'running'}
        aria-busy={operation === 'stop' || (!busy && stopping)} onClick={() => { void act('stop') }} />
      <IconButton
        label={running ? t('settings.performance.stopAndExport') : t('settings.performance.export')}
        icon={<DownloadIcon />}
        aria-busy={operation === 'export'}
        disabled={busy || stopping || !state?.sampleCount || unavailable}
        onClick={() => { void act('export') }}
      />
    </div>
    {state && state.status !== 'idle' && !unavailable && <p className="performance-capture-status" role="status">
      {t('settings.performance.summary', {
        count: String(state.sampleCount),
        size: (state.retainedBytes / 1024).toFixed(1),
        failed: String(state.failedSamples)
      })}
      {state.stopReason && ` · ${stops[state.stopReason]}`}
      {state.status === 'running' && state.deadlineAt && ` · ${t('settings.performance.stopsBy')} ${new Date(state.deadlineAt).toLocaleTimeString(locale)}`}
    </p>}
    <p className="plugin-memory-note">{t('settings.performance.note')}</p>
    {error && <p className="plugin-memory-error" role="alert">{error}</p>}
    {notice && <p className="plugin-memory-message" role="status">{notice}</p>}
  </div>
}
