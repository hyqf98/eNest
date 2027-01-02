// 插件行使用当前帧比较开销。展开后对比上一次推送，并按需读取进程快照。
import { useCallback, useEffect, useRef, useState } from 'react'
import { PluginIcon } from '@renderer/components/PluginIcon'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Input } from '@renderer/components/ui/Input'
import { Select } from '@renderer/components/ui/Select'
import { Switch } from '@renderer/components/ui/Switch'
import { ActivityIcon, ChevronUpIcon, HouseIcon, MonitorPlayIcon, RotateCwIcon, SettingsIcon, XIcon } from '@renderer/components/icons'
import { SettingsEmpty } from '@renderer/themes/default/settings/SettingsFields'
import { DEFAULT_THEME_IDENTITY } from '@shared/theme/builtinThemes'
import { useI18n } from '@renderer/hooks/useI18n'
import { useShellStore } from '@renderer/stores/shellStore'
import { notify } from '@renderer/features/notification/notifyService'
import { pluginErrorMessage } from '@shared/plugin/pluginErrorMessage'
import { shellApi } from '@renderer/services/shellApi'
import { normalizePluginMemoryMonitor, type PluginMemoryMonitorSettings } from '@shared/types/pluginMemory'
import type { PerformanceFrame, PerformancePluginProcess, PerformancePluginRow } from '@shared/types/performance'
import { format } from './format'
import { formatMemoryThreshold, parseMemoryThreshold } from './memoryThreshold'
import { PerformanceCapturePanel } from './PerformanceCapturePanel'
// 徽章、错误、提示、阈值输入框和采集面板沿用了原内存卡的那组类名，样式还在 pluginMemory.css 里
import '@renderer/themes/default/settings/pluginMemory.css'

type SortKey = 'memory' | 'cpu'
type Panel = 'none' | 'settings' | 'capture'

/** 与顶部占用最高的插件卡采用同一口径。缺测时只给出已知下限，完全缺测显示占位符。 */
function pluginUsage(row: PerformancePluginRow, cores: number | null) {
  const partial = row.memoryBytes === null || row.sharedMemoryBytes === null || row.unmeasuredProcessCount > 0
  const measured = row.attributedMemoryBytes ?? ((row.memoryBytes ?? 0) + (row.sharedMemoryBytes ?? 0))
  const memory = partial && !measured ? null : measured
  const cpu = row.cpuOneCorePercent !== null && cores !== null && cores > 0 ? Math.min(1, row.cpuOneCorePercent / 100 / cores) : null
  return { row, memory, cpu, partial }
}

export function PerformancePluginList({ frame, previous, focusPluginId, focusRequest }: {
  frame: PerformanceFrame | null
  previous: PerformanceFrame | null
  /** 要跳到的那一行的插件 ID */
  focusPluginId?: string | null
  /** 每次想跳转时加一；为 0 表示还没请求过 */
  focusRequest?: number
}) {
  const { t, locale } = useI18n()
  const plugins = useShellStore(state => state.plugins)
  const [sort, setSort] = useState<SortKey>('memory')
  const [closing, setClosing] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  // 进程明细不随每秒的帧推送（它占一帧的约三成体积，却只在展开时才看），展开某一行时才去内存快照里取一次
  const [processes, setProcesses] = useState<Record<string, PerformancePluginProcess[]>>({})
  const [panel, setPanel] = useState<Panel>('none')
  const [captureActive, setCaptureActive] = useState(false)

  const running = (frame?.plugins ?? []).filter(row => row.status !== 'idle')
  const sorted = running.map(row => pluginUsage(row, frame?.detail.logicalCpuCount ?? null))
    .sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1) || a.row.name.localeCompare(b.row.name))
  const maximum = sorted[0]?.[sort] ?? 0
  const scale = t(sort === 'memory' ? 'settings.performanceTab.memoryScale' : 'settings.performanceTab.cpuScale')
  const appMemoryBytes = frame?.appMemoryBytes ?? null

  const closePlugin = async (row: PerformancePluginRow): Promise<void> => {
    if (!row.canClose || closing.has(row.pluginId)) return
    setClosing(previous => new Set(previous).add(row.pluginId))
    try {
      // 运行列表由宿主下一次采样推送，关闭时只清理这次展开的详情。
      await shellApi.stopPluginResources(row.pluginId)
      setExpanded(previous => {
        const next = new Set(previous)
        next.delete(row.pluginId)
        return next
      })
    } catch (error) {
      notify.error(t('settings.performanceTab.closeFailed', { name: row.name, error: pluginErrorMessage(error, '请稍后重试。') }))
    } finally {
      setClosing(previous => { const next = new Set(previous); next.delete(row.pluginId); return next })
    }
  }
  /** 只在展开时读取进程快照。连续开合时，旧请求的回复不能覆盖最近一次展开。 */
  const detailRequests = useRef(new Map<string, symbol>())
  const expandRow = (pluginId: string): void => {
    const request = Symbol()
    detailRequests.current.set(pluginId, request)
    setProcesses(previous => ({ ...previous, [pluginId]: [] }))
    setExpanded(previous => { if (previous.has(pluginId)) return previous; const next = new Set(previous); next.add(pluginId); return next })
    void shellApi.getPluginMemorySnapshot(false).then(snapshot => {
      if (detailRequests.current.get(pluginId) !== request) return
      const entry = snapshot.plugins.find(plugin => plugin.pluginId === pluginId)
      setProcesses(previous => ({ ...previous, [pluginId]: entry ? [...entry.processes].sort((a, b) => (b.memoryBytes ?? 0) - (a.memoryBytes ?? 0)).slice(0, 16)
        .map(item => ({ pid: item.pid, kind: item.kind, shared: item.shared, memoryBytes: item.memoryBytes, metric: item.metric })) : [] }))
    }).catch(() => { /* 进程快照暂不可用时仍可查看实时汇总。 */ }).finally(() => {
      if (detailRequests.current.get(pluginId) === request) detailRequests.current.delete(pluginId)
    })
  }
  const toggleExpanded = (row: PerformancePluginRow): void => {
    if (expanded.has(row.pluginId)) setExpanded(previous => { const next = new Set(previous); next.delete(row.pluginId); return next })
    else expandRow(row.pluginId)
  }
  // 「最重插件」卡点一下：展开那一行、滚到可见、闪一下强调。focusRequest 每次点击加一，连点同一个人也能再跳。
  const listRef = useRef<HTMLUListElement>(null)
  const [flashPluginId, setFlashPluginId] = useState<string | null>(null)
  useEffect(() => {
    if (!focusRequest || !focusPluginId) return
    expandRow(focusPluginId)
    const item = listRef.current?.querySelector<HTMLElement>(`[data-plugin-id="${CSS.escape(focusPluginId)}"]`)
    item?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    setFlashPluginId(focusPluginId)
    const timer = setTimeout(() => setFlashPluginId(null), 1600)
    return () => { clearTimeout(timer) }
  }, [focusRequest])
  const togglePanel = (next: Panel): void => { setPanel(previous => previous === next ? 'none' : next) }
  const memory = (bytes: number | null | undefined): string => format.bytes(bytes, locale)
  const kindLabel: Record<PerformancePluginProcess['kind'], string> = {
    renderer: t('settings.pluginMemory.processRenderer'), backend: t('settings.pluginMemory.processBackend'),
    development: t('settings.pluginMemory.processDevelopment'), runtime: t('settings.pluginMemory.processRuntime'), host: t('settings.pluginMemory.processHost'),
  }
  const metricLabel: Record<PerformancePluginProcess['metric'], string> = {
    footprint: t('settings.pluginMemory.metricFootprint'), private: t('settings.pluginMemory.metricPrivate'),
    'resident-swap': t('settings.pluginMemory.metricResidentSwap'), resident: t('settings.pluginMemory.metricResident'), unavailable: t('settings.pluginMemory.metricUnavailable'),
  }

  return (
    <section className="s-card perf-plugins" aria-labelledby="perf-plugins-title">
      <div className="s-card-head">
        <h2 id="perf-plugins-title">{t('settings.performanceTab.pluginsTitle')}</h2>
        <div className="perf-plugins-actions">
          <Select<SortKey>
            ariaLabel={t('settings.performanceTab.sortLabel')}
            value={sort}
            fitOptions
            options={[
              { value: 'memory', label: t('settings.performanceTab.sortMemory') },
              { value: 'cpu', label: t('settings.performanceTab.sortCpu') },
            ]}
            onChange={setSort}
          />
          <IconButton label={t('settings.performance.open')} icon={<MonitorPlayIcon />} aria-expanded={panel === 'capture'}
            data-active={captureActive || undefined} onClick={() => togglePanel('capture')} />
          <IconButton label={t('settings.performanceTab.monitorSettings')} icon={<SettingsIcon />} aria-expanded={panel === 'settings'}
            onClick={() => togglePanel('settings')} />
        </div>
      </div>
      {frame && <p className="perf-plugins-summary">
        <span>{t('settings.performanceTab.appTotal', { memory: memory(appMemoryBytes), cpu: format.percent(frame.detail.logicalCpuCount ? frame.cards.appCpu.ratio : null) })}</span>
        <span>{t('settings.performanceTab.runningCount', { count: String(running.length) })}</span>
        <span>{t('settings.performanceTab.hostTotal', { memory: memory(frame.hostMemoryBytes) })}</span>
      </p>}
      {running.some(row => row.sharedMemoryBytes) && <p className="perf-shared-note">{t('settings.performanceTab.sharedNote')}</p>}
      {panel === 'settings' && <MemoryMonitorSettings onClose={() => setPanel('none')} />}
      {/* 采集面板只隐藏不卸载：录制中它的轮询要继续，标题栏图标才跟得上；空闲时它不轮询，不花钱。 */}
      <div hidden={panel !== 'capture'}><PerformanceCapturePanel onRecordingChange={setCaptureActive} /></div>

      {frame && running.length === 0 && <SettingsEmpty icon={<ActivityIcon />} title={t('settings.performanceTab.noPlugins')} />}
      {running.length > 0 && (
        <>
          <div className="perf-plugin-columns" aria-hidden="true">
            <span>{t('settings.performanceTab.plugin')}</span>
            <span>{scale}</span>
            <span>{t('settings.performanceTab.memory')}</span>
            <span>{t('settings.performanceTab.cpu')}</span>
            <span>{t('settings.performanceTab.count')}</span>
          </div>
          <ul className="perf-plugin-list" data-sort={sort} ref={listRef}>
            {sorted.map(usage => {
              const { row, cpu, memory: total, partial } = usage
              const plugin = plugins.find(item => item.id === row.pluginId)
              const share = maximum > 0 ? (usage[sort] ?? 0) / maximum : 0
              const memoryText = (partial && total !== null ? '≥ ' : '') + memory(total)
              const isClosing = closing.has(row.pluginId) || row.status === 'closing'
              const isExpanded = expanded.has(row.pluginId)
              const last = isExpanded && previous?.plugins.find(item => item.pluginId === row.pluginId && item.status !== 'idle')
              const before = last && previous ? pluginUsage(last, previous.detail.logicalCpuCount) : null
              const cpuChange = before?.cpu != null && cpu !== null ? (cpu - before.cpu) * 100 : null
              return (
                <li key={row.pluginId} className={`perf-plugin-item${flashPluginId === row.pluginId ? ' is-flash' : ''}`} data-plugin-id={row.pluginId} data-alert={row.alert === 'normal' ? undefined : row.alert}>
                  <div className="perf-plugin-row">
                    {row.pluginId === DEFAULT_THEME_IDENTITY.source
                      ? <HouseIcon className="perf-plugin-icon" size={20} />
                      : <PluginIcon className="perf-plugin-icon" size={20} src={plugin?.icon ?? undefined} glyph={plugin?.glyph ?? row.name.slice(0, 1)} style={{ background: plugin?.color ?? 'var(--accent)' }} />}
                    <div className="perf-plugin-name">
                      <span title={row.pluginId}>{row.name}</span>
                      {row.alert !== 'normal' && <span className="plugin-memory-badge" data-alert={row.alert}>{t(`settings.pluginMemory.alert${row.alert === 'critical' ? 'Critical' : row.alert === 'warning' ? 'Warning' : 'Unavailable'}`)}</span>}
                    </div>
                    <div className="perf-plugin-bar" aria-hidden="true" title={scale}>
                      <span style={{ width: `${share * 100}%` }} />
                    </div>
                    <div className="perf-plugin-metrics">
                      <span className="perf-plugin-metric perf-plugin-memory">
                        <span className="perf-plugin-label">{t('settings.performanceTab.memory')}</span>{memoryText}
                      </span>
                      <span className="perf-plugin-metric perf-plugin-cpu">
                        <span className="perf-plugin-label">{t('settings.performanceTab.cpu')}</span>{format.percent(cpu)}
                      </span>
                      <span className="perf-plugin-metric perf-plugin-count">
                        <span className="perf-plugin-label">{t('settings.performanceTab.count')}</span>{row.processCount}
                      </span>
                    </div>
                    <IconButton
                      label={t(isExpanded ? 'settings.performanceTab.collapseRow' : 'settings.performanceTab.expandRow')}
                      icon={<ChevronUpIcon />}
                      className="perf-plugin-expand"
                      aria-expanded={isExpanded}
                      data-expanded={isExpanded || undefined}
                      onClick={() => toggleExpanded(row)}
                    />
                    <IconButton
                      label={t(isClosing ? 'settings.pluginMemory.closing' : 'settings.pluginMemory.closePlugin')}
                      className="perf-plugin-close"
                      icon={<XIcon />}
                      disabled={isClosing || !row.canClose}
                      aria-busy={isClosing}
                      onClick={() => { void closePlugin(row) }}
                    />
                  </div>
                  {isExpanded && <div className="perf-plugin-detail">
                    <dl className="perf-plugin-figures">
                      <div><dt>{t('settings.pluginMemory.exclusive')}</dt><dd>{memory(row.memoryBytes)}</dd></div>
                      <div><dt>{t('settings.pluginMemory.shared')}</dt><dd>{memory(row.sharedMemoryBytes)}</dd></div>
                      <div><dt>{t('settings.pluginMemory.peak')}</dt><dd>{memory(row.peakMemoryBytes > 0 ? row.peakMemoryBytes : null)}</dd></div>
                      <div><dt>{t('settings.performanceTab.memoryShare')}</dt><dd>{format.percent(!partial && total !== null && appMemoryBytes ? total / appMemoryBytes : null)}</dd></div>
                    </dl>
                    {before && previous && <dl className="perf-plugin-figures">
                      <div><dt>{t('settings.performanceTab.previousSample')}</dt><dd>{format.time(previous.sampledAt, locale)}</dd></div>
                      <div><dt>{t('settings.performanceTab.memoryChange')}</dt><dd>{partial || before.partial ? '—' : format.byteChange(total, before.memory, locale)}</dd></div>
                      <div><dt>{t('settings.performanceTab.cpuChange')}</dt><dd>{cpuChange === null ? '—' : t('settings.performanceTab.percentagePoints', {
                        value: cpuChange.toLocaleString(locale, { signDisplay: 'exceptZero', maximumFractionDigits: 2 }),
                      })}</dd></div>
                    </dl>}
                    {(processes[row.pluginId]?.length ?? 0) > 0 && <dl className="perf-plugin-processes">
                      <dt>{t('settings.performanceTab.processes')}</dt>
                      <dd><ul>{processes[row.pluginId].map(process => (
                        <li key={process.pid}>
                          PID {process.pid} · {kindLabel[process.kind]} · {memory(process.memoryBytes)}
                          <span className="perf-plugin-process-meta"> · {metricLabel[process.metric]} · {t(process.shared ? 'settings.pluginMemory.sharedProcess' : 'settings.pluginMemory.exclusiveProcess')}</span>
                        </li>
                      ))}</ul></dd>
                    </dl>}
                    {row.unmeasuredProcessCount > 0 && <p className="plugin-memory-partial">{t('settings.pluginMemory.unmeasured', { count: String(row.unmeasuredProcessCount) })}</p>}
                  </div>}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}

/**
 * 内存监控设置，从原「插件内存监控」卡原样搬来：三个字段作为一个整体读写，保存失败回滚并提示。
 * 放在卡片内的面板里，不再常驻占三行。
 */
function MemoryMonitorSettings({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const [monitor, setMonitor] = useState<PluginMemoryMonitorSettings | null>(null)
  const [threshold, setThreshold] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const confirmed = useRef<PluginMemoryMonitorSettings | null>(null)
  const savingRef = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  const read = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const settings = await shellApi.getSettings('general')
      if (!mounted.current) return
      const next = normalizePluginMemoryMonitor(settings.general?.pluginMemoryMonitor as Partial<PluginMemoryMonitorSettings> | undefined)
      confirmed.current = next
      setMonitor(next)
      setThreshold(formatMemoryThreshold(next.warningThresholdMiB))
    } catch (reason) {
      if (mounted.current) setError(t('settings.pluginMemory.settingsReadFailed', { error: reason instanceof Error ? reason.message : String(reason) }))
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void read()
    const off = shellApi.onEvent(payload => {
      if (payload.type !== 'settings-changed' || !payload.generalKeys.includes('pluginMemoryMonitor') || savingRef.current) return
      void read()
    })
    return off
  }, [read])

  const save = async (patch: Partial<PluginMemoryMonitorSettings>): Promise<void> => {
    const previous = confirmed.current
    if (!previous || savingRef.current || loading) return
    const next = normalizePluginMemoryMonitor({ ...previous, ...patch })
    setThreshold(formatMemoryThreshold(next.warningThresholdMiB))
    if (next.enabled === previous.enabled && next.alertsEnabled === previous.alertsEnabled && next.warningThresholdMiB === previous.warningThresholdMiB) return
    savingRef.current = true
    setSaving(true); setError(null); setMonitor(next)
    try {
      // 这个嵌套设置永远作为一个完整的三字段值整体保存
      await shellApi.setSettings({ general: { pluginMemoryMonitor: next } })
      confirmed.current = next
    } catch (reason) {
      if (mounted.current) {
        setMonitor(previous)
        setThreshold(formatMemoryThreshold(previous.warningThresholdMiB))
        const message = t('settings.pluginMemory.saveFailed', { error: reason instanceof Error ? reason.message : String(reason) })
        setError(message)
        notify.error(message)
      }
    } finally {
      savingRef.current = false
      if (mounted.current) setSaving(false)
    }
  }
  const commitThreshold = (): void => {
    if (!confirmed.current || savingRef.current) return
    // 支持「512」「512M」「1G」等写法，统一换成 MiB 后保存；无法识别就恢复原值。
    const parsed = parseMemoryThreshold(threshold)
    if (parsed.mib === null) {
      setThreshold(formatMemoryThreshold(confirmed.current.warningThresholdMiB))
      notify.warn(t('settings.pluginMemory.invalidThreshold'))
      return
    }
    void save({ warningThresholdMiB: parsed.mib })
  }

  return <div className="perf-monitor-settings" role="region" aria-label={t('settings.performanceTab.monitorSettings')}>
    <div className="perf-monitor-settings-head">
      <h3>{t('settings.performanceTab.monitorSettings')} {monitor && (loading || saving) && <span className="enest-runner" aria-hidden="true" />}</h3>
      <IconButton label={t('settings.performanceTab.closePanel')} icon={<XIcon />} onClick={onClose} />
    </div>
    {monitor ? (
      <div aria-busy={loading || saving}>
        <div className="field">
          <div>
            <div className="label" id="perf-memory-enabled-label">{t('settings.pluginMemory.enabled')}</div>
            <p className="desc">{t('settings.pluginMemory.enabledDesc')}</p>
          </div>
          <Switch checked={monitor.enabled} disabled={loading || saving} aria-labelledby="perf-memory-enabled-label" onCheckedChange={enabled => { void save({ enabled }) }} />
        </div>
        <div className="field">
          <div>
            <div className="label" id="perf-memory-alerts-label">{t('settings.pluginMemory.alerts')}</div>
            <p className="desc">{t('settings.pluginMemory.alertsDesc')}</p>
          </div>
          <Switch checked={monitor.alertsEnabled} disabled={loading || saving || !monitor.enabled} aria-labelledby="perf-memory-alerts-label" onCheckedChange={alertsEnabled => { void save({ alertsEnabled }) }} />
        </div>
        <div className="field">
          <div>
            <label className="label" htmlFor="perf-memory-threshold">{t('settings.pluginMemory.threshold')}</label>
            <p className="desc" id="perf-memory-threshold-desc">{t('settings.pluginMemory.thresholdDesc')}</p>
          </div>
          <div className="plugin-memory-threshold">
            <Input
              id="perf-memory-threshold"
              aria-describedby="perf-memory-threshold-desc"
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder="512M"
              value={threshold}
              disabled={loading || saving || !monitor.enabled}
              onChange={event => setThreshold(event.target.value)}
              onBlur={commitThreshold}
              onKeyDown={event => {
                // 回车直接提交，不绕道失焦：失焦依赖输入框此刻真有焦点，直接调更可靠
                if (event.key === 'Enter') { event.preventDefault(); commitThreshold() }
                if (event.key === 'Escape') { event.preventDefault(); setThreshold(formatMemoryThreshold(confirmed.current?.warningThresholdMiB ?? 512)) }
              }}
            />
          </div>
        </div>
      </div>
    ) : loading ? <div className="pk-loading-state" role="status">{t('common.loading')}</div> : null}
    {error && (
      <div className="plugin-memory-error" role="alert">
        <span>{error}</span>
        <IconButton label={t('settings.pluginMemory.retry')} icon={<RotateCwIcon />} onClick={() => { void read() }} disabled={loading} />
      </div>
    )}
  </div>
}
