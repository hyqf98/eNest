// 性能 tab 的新内容：订阅宿主推来的帧，拆成四张机器指标卡和插件占用列表。
// 插件内存监控、插件占用和性能采集合并在下面的一张卡里。
import { useCallback, useEffect, useRef, useState } from 'react'
import { Segmented } from '@renderer/components/ui/Segmented'
import { useI18n } from '@renderer/hooks/useI18n'
import { shellApi } from '@renderer/services/shellApi'
import { PERFORMANCE_SAMPLE_INTERVALS, normalizePerformanceSettings, type PerformanceFrame, type PerformanceSampleInterval, type PerformanceSettings, type PerformanceWaveMode } from '@shared/types/performance'
import { MetricCard } from './MetricCard'
import { PerformancePluginList } from './PerformancePluginList'
import { format } from './format'
import { followRefreshRate, waveScheduler, type RefreshRateReading } from './waveRenderer'
import './performance.css'

const EMPTY_SERIES: ReadonlyArray<number | null> = []

/** CPU 偏高时换警告色，吃满时换危险色；其他三项永远用强调色 */
function cpuTone(ratio: number | null): 'normal' | 'warning' | 'danger' {
  if (ratio === null) return 'normal'
  if (ratio >= 0.9) return 'danger'
  if (ratio >= 0.7) return 'warning'
  return 'normal'
}

export function PerformanceSection() {
  const { t, locale } = useI18n()
  const [{ frame, previous }, setFrames] = useState<{ frame: PerformanceFrame | null; previous: PerformanceFrame | null }>({ frame: null, previous: null })
  const [prefs, setPrefs] = useState<PerformanceSettings>(() => normalizePerformanceSettings())
  const [refresh, setRefresh] = useState<RefreshRateReading>({ current: null, highest: null, displayCount: 0 })
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const waveMode = prefs.waveMode

  // 订阅在挂载时建立、卸载时退掉：主进程按订阅者有无启停采样。切走 tab 再回来会先收到带完整历史的帧。
  useEffect(() => shellApi.onPerformanceFrame(next => {
    if (!mounted.current) return
    // 只留前后两次实际收到的读数，隐藏期间和用户调档后的间隔由采样时间决定。
    setFrames(last => ({ frame: next, previous: last.frame && next.sampledAt > last.frame.sampledAt ? last.frame : null }))
  }), [])
  const live = frame !== null

  // 两项偏好存在通用设置的同一个对象里，和其他设置一样跨重启保留。别的入口改了它也跟着变。
  const readPrefs = useCallback(async () => {
    try {
      const settings = await shellApi.getSettings('general')
      const next = normalizePerformanceSettings(settings.general?.performance as PerformanceSettings | undefined)
      if (mounted.current) setPrefs(next)
    } catch { /* 读不到就保持当前的 */ }
  }, [])
  useEffect(() => {
    void readPrefs()
    const off = shellApi.onEvent(payload => { if (payload.type === 'settings-changed' && payload.generalKeys.includes('performance')) void readPrefs() })
    return off
  }, [readPrefs])

  // 调度器全页只有一份，模式在这里设一次；各画布只按「是不是静止」决定自己加不加入。
  useEffect(() => { waveScheduler.setMode(waveMode) }, [waveMode])

  // 跟随窗口所在那块屏的实际刷新率，用来在控件上显示「X 帧」。窗口拖到另一块屏会自动重测；
  // 多块屏各记一个值，见过的最高值一并带出来。
  useEffect(() => {
    if (waveMode !== 'auto') { setRefresh({ current: null, highest: null, displayCount: 0 }); return }
    return followRefreshRate(setRefresh)
  }, [waveMode])

  /** 两项偏好作为一个整体写：主进程是整体替换 performance 这个对象，只写一半会把另一半冲掉 */
  const savePrefs = (next: PerformanceSettings): void => {
    setPrefs(next)
    void shellApi.setSettings({ general: { performance: next } }).catch(() => {
      // 写失败就重新读一遍宿主里的值，不让界面显示一个没存上的选择
      void readPrefs()
    })
  }

  const cards = frame?.cards
  const detail = frame?.detail
  const appCpuRatio = detail?.logicalCpuCount ? cards?.appCpu.ratio ?? null : null
  const appMemoryRatio = cards?.appMemory.ratio ?? null
  const machineCpuRatio = cards?.machineCpu.ratio ?? null
  // 整机内存的已用比例：主进程只给了字节数，在这里换算
  const machineMemoryRatio = detail?.machineMemoryUsedBytes != null && detail.machineMemoryTotalBytes ? detail.machineMemoryUsedBytes / detail.machineMemoryTotalBytes : null
  // 「最重插件」卡点击后要跳到的那一行。用 ref 存插件 ID、用计数触发列表滚动，连点两次也能再跳
  const focusPluginRef = useRef<string | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  // 隐藏和切换档位都会改变相邻采样点的间隔，按真实时间显示历史读数。
  // 不到一分钟只说秒；一分钟以上说「X 分 Y 秒」，Y 为 0 时省掉；一小时以上说「X 小时 Y 分」。
  const intervalSeconds = Math.max(1, Math.round((frame?.intervalMs ?? 1000) / 1000))
  const hoverLabel = (pointsAgo: number): string => {
    if (pointsAgo === 0) return t('settings.performanceTab.hoverNow')
    const sampledAt = frame?.sampleTimes?.at(-1 - pointsAgo)
    const seconds = frame && sampledAt !== undefined ? Math.round((frame.sampledAt - sampledAt) / 1000) : pointsAgo * intervalSeconds
    if (seconds < 60) return t('settings.performanceTab.hoverAgo', { seconds: String(seconds) })
    const minutes = Math.floor(seconds / 60)
    const restSeconds = seconds % 60
    if (minutes < 60) return restSeconds === 0
      ? t('settings.performanceTab.hoverAgoMinutes', { minutes: String(minutes) })
      : t('settings.performanceTab.hoverAgoMinutesSeconds', { minutes: String(minutes), seconds: String(restSeconds) })
    const hours = Math.floor(minutes / 60)
    const restMinutes = minutes % 60
    return restMinutes === 0
      ? t('settings.performanceTab.hoverAgoHours', { hours: String(hours) })
      : t('settings.performanceTab.hoverAgoHoursMinutes', { hours: String(hours), minutes: String(restMinutes) })
  }

  return (
    <div className="perf-section">
      <div className="perf-toolbar">
        <span className="perf-live" data-live={live} aria-hidden="true" />
        {frame
          ? <span className="perf-sampled">{t('settings.performanceTab.sampledAt', { time: format.time(frame.sampledAt, locale) })}</span>
          : <span className="pk-loading-state is-compact" role="status">{t('common.loading')}</span>}
        {/* 数据盘剩多少：硬盘、网络卡去掉后，这是唯一还值得留的硬盘信息，收成工具栏里的一句小字 */}
        {detail?.diskCapacity && <span className="perf-capacity">
          {t('settings.performanceTab.diskCapacity', { free: format.bytes(detail.diskCapacity.freeBytes, locale), total: format.bytes(detail.diskCapacity.totalBytes, locale) })}
        </span>}
        {/* 分段控件只收字符串值：档位在边界上转一次，写回设置时再转回数字 */}
        <Segmented<string>
          className="perf-interval"
          ariaLabel={t('settings.performanceTab.intervalAria')}
          value={String(prefs.sampleIntervalSeconds)}
          onChange={value => {
            const seconds = Number(value) as PerformanceSampleInterval
            if (PERFORMANCE_SAMPLE_INTERVALS.includes(seconds)) void savePrefs({ ...prefs, sampleIntervalSeconds: seconds })
          }}
          options={PERFORMANCE_SAMPLE_INTERVALS.map(seconds => ({ value: String(seconds), label: t('settings.performanceTab.intervalSeconds', { seconds: String(seconds) }) }))}
        />
        <Segmented<PerformanceWaveMode>
          className="perf-fps"
          ariaLabel={t('settings.performanceTab.fpsAria')}
          value={waveMode}
          onChange={mode => { void savePrefs({ ...prefs, waveMode: mode }) }}
          options={[
            { value: 'auto', label: refresh.current ? t('settings.performanceTab.fpsAutoWithRate', { hz: String(refresh.current) }) : t('settings.performanceTab.fpsAuto') },
            { value: '30', label: t('settings.performanceTab.fps30') },
            { value: 'static', label: t('settings.performanceTab.fpsStatic') },
          ]}
        />
      </div>
      {frame?.error && <p className="plugin-memory-error" role="alert">{frame.error}</p>}

      <div className="perf-cards">
        {/* 处理器：eNest 自己占了整机的多少。单核口径的百分比换成占全部核心的比例，才和「整机 38%」是同一个尺度 */}
        <MetricCard
          title={t('settings.performanceTab.appCpu')}
          value={format.percent(appCpuRatio)}
          compare={detail?.appCpuOneCorePercent != null ? t('settings.performanceTab.usedCores', { count: format.cores(detail.appCpuOneCorePercent, locale) }) : '—'}
          detail={detail?.logicalCpuCount ? t('settings.performanceTab.cores', { count: String(detail.logicalCpuCount) }) : t('settings.performanceTab.coresUnknown')}
          series={cards?.appCpu.series ?? EMPTY_SERIES}
          values={cards?.appCpu.values ?? EMPTY_SERIES}
          formatValue={(ratio: number) => detail?.logicalCpuCount ? format.percent(ratio) : '—'}
          hoverLabel={hoverLabel}
          tone={cpuTone(appCpuRatio)}
          colorName="--accent" fallbackColor="#007aff" hueShift={0} lightness={-0.06}
          fpsMode={waveMode} live={live}
        />
        {/* 内存：eNest 自己用了多少。大数字给字节数（和下面列表的合计是同一个数），对比行给占整机的比例 */}
        <MetricCard
          title={t('settings.performanceTab.appMemory')}
          value={format.bytes(detail?.appMemoryBytes, locale)}
          compare={t('settings.performanceTab.ofMachine', { percent: format.percent(appMemoryRatio) })}
          detail={t('settings.performanceTab.ofTotal', { total: format.bytes(detail?.machineMemoryTotalBytes, locale) })}
          series={cards?.appMemory.series ?? EMPTY_SERIES}
          values={cards?.appMemory.values ?? EMPTY_SERIES}
          // 序列里存的是占整机的比例，悬停时按整机总内存换算回字节
          formatValue={(ratio: number) => detail?.machineMemoryTotalBytes ? format.bytes(ratio * detail.machineMemoryTotalBytes, locale) : '—'}
          hoverLabel={hoverLabel}
          colorName="--accent" fallbackColor="#007aff" hueShift={0} lightness={0.08}
          fpsMode={waveMode} live={live}
        />
        {/* 整机负载：机器还扛得住吗。这张卡说的是整台机器，所以标题旁标「整机」 */}
        <MetricCard
          title={t('settings.performanceTab.cpu')}
          badge={t('settings.performanceTab.machineBadge')}
          value={format.percent(machineCpuRatio)}
          compare={t('settings.performanceTab.usedPercent', { percent: format.percent(machineMemoryRatio) })}
          // 可回收值只有 macOS、Linux 读得到；Windows 上只说已用多少
          detail={t('settings.performanceTab.ofTotal', { total: format.bytes(detail?.machineMemoryTotalBytes, locale) })
            + (detail?.machineMemoryReclaimableBytes != null ? t('settings.performanceTab.reclaimable', { size: format.bytes(detail.machineMemoryReclaimableBytes, locale) }) : '')}
          series={cards?.machineCpu.series ?? EMPTY_SERIES}
          values={cards?.machineCpu.values ?? EMPTY_SERIES}
          formatValue={(ratio: number) => format.percent(ratio)}
          hoverLabel={hoverLabel}
          tone={cpuTone(machineCpuRatio)}
          colorName="--accent" fallbackColor="#007aff" hueShift={-36} lightness={0.02} saturation={-0.3}
          fpsMode={waveMode} live={live}
        />
        {/* 最重的插件：打开这页十有八九想问「哪个插件在作怪」，答案直接放卡上。点一下跳到列表里那一行 */}
        <MetricCard
          title={t('settings.performanceTab.topPlugin')}
          value={detail?.topPlugin ? detail.topPlugin.name : '—'}
          textValue
          compare={detail?.topPlugin ? t('settings.performanceTab.ofApp', { percent: format.percent(cards?.topPlugin.ratio ?? null) }) : t('settings.performanceTab.noPlugins')}
          detail={detail?.topPlugin ? format.bytes(detail.topPlugin.memoryBytes, locale) : ''}
          series={cards?.topPlugin.series ?? EMPTY_SERIES}
          values={cards?.topPlugin.values ?? EMPTY_SERIES}
          formatValue={(ratio: number) => format.percent(ratio)}
          hoverLabel={hoverLabel}
          colorName="--accent" fallbackColor="#007aff" hueShift={0} lightness={0.16}
          fpsMode={waveMode} live={live}
          onClick={detail?.topPlugin ? () => { focusPluginRef.current = detail.topPlugin!.pluginId; setFocusRequest(version => version + 1) } : undefined}
        />
      </div>

      <PerformancePluginList
        frame={frame}
        previous={previous}
        focusPluginId={focusPluginRef.current}
        focusRequest={focusRequest}
      />
    </div>
  )
}
