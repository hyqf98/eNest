/**
 * 「运行日志」卡片：实时查看宿主与插件的统一日志，按类别、级别、关键词筛选，
 * 可打开日志文件夹、清空、导出诊断包。数据来自主进程的内存缓冲（最近 500 条）。
 * 新日志经订阅推送；卡片卸载即退订，不在后台空跑。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LOG_VISIBLE_LINES_MAX, LOG_VISIBLE_LINES_OPTIONS, type LogExportPreview, type LogKind, type LogLevel, type LogRecord } from '@shared/types/logging'
import { useI18n } from '@renderer/hooks/useI18n'
import { notify } from '@renderer/features/notification/notifyService'
import { confirmAction } from '@renderer/features/modal/confirmAction'
import { isMockShell, shellApi } from '@renderer/services/shellApi'
import { FolderOpenIcon, Trash2Icon, DownloadIcon } from '@renderer/components/icons'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Select } from '@renderer/components/ui/Select'
import { Input } from '@renderer/components/ui/Input'
import { ExpandSearch } from '@renderer/components/ui/ExpandSearch'
import './runtimeLog.css'

/** 行数还没读到时按默认档显示；真实值来自设置里的 logging.visibleLines。 */
const FALLBACK_LINES = 500
/** 距底部不超过这个距离时视为「停在底部」，新日志到达才自动跟随。 */
const FOLLOW_THRESHOLD_PX = 24
const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }
const KINDS: LogKind[] = ['runtime', 'plugin', 'performance', 'crash']
const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error']

function formatBytes(bytes: number): string {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MiB` : `${Math.max(1, Math.round(bytes / 1024))} KiB`
}
function formatTime(time: number): string {
  return new Date(time).toLocaleTimeString(undefined, { hour12: false })
}

/** 当前筛选是否接受这条日志。 */
function accepts(record: LogRecord, kind: LogKind | '', minLevel: LogLevel | '', search: string): boolean {
  if (kind && record.kind !== kind) return false
  if (minLevel && LEVEL_ORDER[record.level] < LEVEL_ORDER[minLevel]) return false
  if (search) {
    const haystack = `${record.source} ${record.pluginId ?? ''} ${record.message}`.toLowerCase()
    if (!haystack.includes(search)) return false
  }
  return true
}

export function RuntimeLogCard() {
  const { t } = useI18n()
  const [records, setRecords] = useState<LogRecord[]>([])
  const [kind, setKind] = useState<LogKind | ''>('')
  const [minLevel, setMinLevel] = useState<LogLevel | ''>('')
  const [search, setSearch] = useState('')
  const [follow, setFollow] = useState(true)
  const [busy, setBusy] = useState<'preview' | 'export' | 'clear' | null>(null)
  const [preview, setPreview] = useState<LogExportPreview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [logsDir, setLogsDir] = useState<string | null>(null)
  const [visible, setVisible] = useState(false)
  /** 当前显示行数；初始取设置里的值，改了下拉立即保存并裁掉多余记录。 */
  const [lines, setLines] = useState(FALLBACK_LINES)
  /** 手填行数的草稿；失焦或 Enter 时才提交，输入过程中不触发清理。 */
  const [linesDraft, setLinesDraft] = useState(String(FALLBACK_LINES))
  /** 保留天数：logging 是整体替换而不是深合并，改行数时必须连它一起提交，否则会被重置。 */
  const retentionRef = useRef<number | null>(null)
  const [savingLines, setSavingLines] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const followRef = useRef(follow)
  followRef.current = follow
  const subscribe = shellApi.onLogRecord

  // 滚进视口且页面未被隐藏才算可见；滚出去或切到后台时停止订阅，不在后台空跑。
  useEffect(() => {
    let inView = false
    const update = () => setVisible(document.visibilityState !== 'hidden' && inView)
    const element = cardRef.current
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      inView = entries.some(entry => entry.isIntersecting)
      update()
    })
    if (element) observer?.observe(element)
    document.addEventListener('visibilitychange', update)
    // 首次挂载时主动算一次：观察器要等下一帧才回调，页面若已隐藏不该先订阅上。
    update()
    return () => { observer?.disconnect(); document.removeEventListener('visibilitychange', update) }
  }, [])

  // 不可见时不订阅、不读取：设置页切走后不再接收推送。
  useEffect(() => {
    if (!visible) return
    // 日志目录随数据根变化，每次进入卡片时重新取，打开文件夹才不会开到旧位置。
    void shellApi.getPaths?.().then(paths => setLogsDir(paths.logs)).catch(() => {})
    // 行数上限每次进入时从设置读一次：用户可能在通用页改过，或另一处已改。
    void shellApi.getSettings?.().then(settings => {
      const logging = settings?.general?.logging
      if (!logging) return
      if (typeof logging.retentionDays === 'number') retentionRef.current = logging.retentionDays
      if (typeof logging.visibleLines === 'number' && logging.visibleLines > 0) {
        setLines(logging.visibleLines)
        setLinesDraft(String(logging.visibleLines))
      }
    }).catch(() => {})
    if (!subscribe) return
    // 推送来了只追加，超出上限由下面的 effect 统一裁剪。
    const off = subscribe(record => { setRecords(current => [...current, record]) })
    return off
  }, [visible, subscribe])

  // 读取与推送都按当前行数上限截断，改小后立刻生效。
  useEffect(() => {
    setRecords(current => current.length > lines ? current.slice(-lines) : current)
    if (!visible) return
    void shellApi.readLogs?.({ limit: lines }).then(next => setRecords(next.slice(-lines))).catch(() => {})
  }, [lines, visible])

  /** 改行数：保存到设置，主进程会同步裁掉多余记录，这里也立刻截断本地列表。 */
  const changeLines = async (next: number) => {
    if (savingLines || next === lines) { setLinesDraft(String(lines)); return }
    setSavingLines(true)
    const previous = lines
    setLines(next)
    setLinesDraft(String(next))
    try {
      // logging 整体替换：把已知的保留天数一起带上，避免改行数时把它重置成默认。
      await shellApi.setSettings({ general: { logging: { visibleLines: next, retentionDays: retentionRef.current ?? 7 } } })
      notify.success(t('devConsole.log.linesUpdated', { count: String(next) }))
    } catch (error) {
      setLines(previous)
      setLinesDraft(String(previous))
      notify.error(error instanceof Error ? error.message : String(error))
    } finally { setSavingLines(false) }
  }

  /** 提交手填行数：空值或非法值恢复当前值；超上限截到 5000 并说明。 */
  const commitLinesDraft = async () => {
    const raw = linesDraft.trim()
    if (!raw) { setLinesDraft(String(lines)); return }
    const value = Math.floor(Number(raw))
    if (!Number.isFinite(value) || value < 1) { setLinesDraft(String(lines)); return }
    if (value > LOG_VISIBLE_LINES_MAX) {
      notify.warn(t('devConsole.log.linesClamped', { max: String(LOG_VISIBLE_LINES_MAX) }))
      await changeLines(LOG_VISIBLE_LINES_MAX)
      return
    }
    await changeLines(value)
  }

  // 新日志到达时，用户停在底部才自动跟随；往上翻时保持位置。
  useEffect(() => {
    const element = scrollRef.current
    if (!element || !followRef.current) return
    element.scrollTop = element.scrollHeight
  }, [records])

  const onScroll = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_THRESHOLD_PX
    if (atBottom !== followRef.current) setFollow(atBottom)
  }, [])

  const keyword = search.trim().toLowerCase()
  const rows = useMemo(() => records.filter(record => accepts(record, kind, minLevel, keyword)), [records, kind, minLevel, keyword])
  const summary = useMemo(() => {
    const counts = { runtime: 0, plugin: 0, performance: 0, crash: 0 } as Record<LogKind, number>
    for (const record of records) counts[record.kind]++
    return counts
  }, [records])

  /** 打开日志文件夹；宿主不支持打开时退而复制路径。 */
  const openFolder = async () => {
    if (!logsDir) return
    if (shellApi.openPath) {
      try { await shellApi.openPath(logsDir); return } catch { /* 落到复制路径 */ }
    }
    try { await navigator.clipboard.writeText(logsDir) } catch { /* 无剪贴板权限则无提示 */ }
  }

  const clear = async () => {
    if (busy) return
    if (!await confirmAction({ title: t('devConsole.log.clear'), message: t('devConsole.log.clearConfirm'), confirmLabel: t('devConsole.log.clear'), danger: true })) return
    setBusy('clear')
    try {
      const result = await shellApi.clearLogs()
      setRecords([])
      notify.success(t('devConsole.log.cleared', { count: String(result.removedFiles) }))
    } catch (error) { notify.error(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(null) }
  }

  const startExport = async () => {
    if (busy) return
    setBusy('preview'); setPreviewError(null)
    try { setPreview(await shellApi.previewLogExport()) }
    catch (error) { setPreviewError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(null) }
  }

  const confirmExport = async () => {
    if (!preview || busy) return
    setBusy('export')
    try {
      const result = await shellApi.exportLogs(preview.token)
      if (result.cancelled) { notify.info(t('devConsole.log.exportCancelled')); return }
      setPreview(null)
      notify.success(t('devConsole.log.exported', { directory: result.directory ?? '' }))
    } catch (error) { notify.error(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(null) }
  }

  return <div ref={cardRef} className="s-card runtime-log" data-testid="runtime-log">
    <div className="dev-card-head">
      <div>
        <h2>{t('devConsole.log.title')}</h2>
        <p className="hint">{t('devConsole.log.hint')}</p>
      </div>
      <div className="dev-card-head-actions">
        {isMockShell && <span className="tag">预览</span>}
        <IconButton label={t('devConsole.log.openFolder')} icon={<FolderOpenIcon />} disabled={!logsDir} onClick={() => void openFolder()} />
        <IconButton label={t('devConsole.log.export')} icon={<DownloadIcon />} disabled={busy !== null} aria-busy={busy === 'preview'} onClick={() => void startExport()} />
        <IconButton tone="danger" label={t('devConsole.log.clear')} icon={<Trash2Icon />} disabled={busy !== null} onClick={() => void clear()} />
      </div>
    </div>

    <div className="runtime-log-filters">
      {/* 三个筛选与行数都用项目控件：原生 select 在 macOS 上高度与边框由系统决定，
          和旁边的输入框对不齐；统一走 Select / Input 后高度一致。 */}
      <Select className="runtime-log-select" ariaLabel={t('devConsole.log.allKinds')} value={kind}
        onChange={value => setKind(value as LogKind | '')}
        options={[{ value: '', label: t('devConsole.log.allKinds') },
          ...KINDS.map(item => ({ value: item, label: `${t(`devConsole.log.kind.${item}`)}（${summary[item]}）` }))]} />
      <Select className="runtime-log-select" ariaLabel={t('devConsole.log.allLevels')} value={minLevel}
        onChange={value => setMinLevel(value as LogLevel | '')}
        options={[{ value: '', label: t('devConsole.log.allLevels') },
          ...LEVELS.map(item => ({ value: item, label: `${t(`devConsole.log.level.${item}`)} +` }))]} />
      <ExpandSearch value={search} onChange={setSearch} width={180} className="runtime-log-search"
        label={t('devConsole.log.search')} clearLabel={t('common.clearSearch')} />
      {/* 行数：常用档位可选，也能手填 1–5000 之间的任意值。改小会立即清理更早的记录。 */}
      <div className="runtime-log-lines">
        <Select className="runtime-log-lines-select" ariaLabel={t('devConsole.log.linesLabel')} value=""
          placeholder={t('devConsole.log.linesPreset')}
          options={LOG_VISIBLE_LINES_OPTIONS.map(option => ({ value: String(option), label: `${option} ${t('devConsole.log.linesUnit')}` }))}
          onChange={value => { if (value) void changeLines(Number(value)) }} />
        <Input
          type="text"
          inputMode="numeric"
          className="runtime-log-lines-input"
          aria-label={t('devConsole.log.linesCustom')}
          title={t('devConsole.log.linesHint')}
          value={linesDraft}
          disabled={savingLines}
          onChange={event => setLinesDraft(event.target.value.replace(/[^\d]/g, '').slice(0, 4))}
          onBlur={() => void commitLinesDraft()}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }}
        />
        <span className="runtime-log-lines-unit">{t('devConsole.log.linesUnit')}</span>
      </div>
      {!follow && <button type="button" className="runtime-log-follow" onClick={() => setFollow(true)}>{t('devConsole.log.follow')}</button>}
    </div>

    <div className="runtime-log-view" ref={scrollRef} onScroll={onScroll} role="log" aria-live="polite" aria-relevant="additions" tabIndex={0}>
      {rows.length === 0
        ? <p className="runtime-log-empty">{t('devConsole.log.empty')}</p>
        : rows.map(record => <div key={record.seq} className="runtime-log-row" data-level={record.level} data-kind={record.kind}>
            <span className="runtime-log-time">{formatTime(record.time)}</span>
            <span className="runtime-log-level">{record.level.toUpperCase()}</span>
            <span className="runtime-log-kind">{t(`devConsole.log.kind.${record.kind}`)}</span>
            <span className="runtime-log-source">{record.pluginId ? `${record.pluginId} · ` : ''}{record.source}</span>
            <span className="runtime-log-message">{record.message}</span>
          </div>)}
    </div>

    {busy === 'preview' && <p className="desc" role="status">{t('devConsole.log.loading')}</p>}
    {previewError && <p className="plugin-memory-error" role="alert">{previewError}</p>}

    {preview && <div className="runtime-log-preview" role="region" aria-label={t('devConsole.log.previewTitle')}>
      <h3>{t('devConsole.log.previewTitle')}</h3>
      <p className="desc">{t('devConsole.log.previewIntro', { count: String(preview.files.length) })}</p>
      <p className={preview.sensitive.length ? 'runtime-log-preview-warn' : 'desc'}>
        {preview.sensitive.length
          ? t('devConsole.log.previewSensitive', { count: String(preview.sensitive.length) })
          : t('devConsole.log.previewSensitiveNone')}
        {preview.sensitive.length > 0 && <> · {t('devConsole.log.previewSensitiveShow')}</>}
      </p>
      <div className="runtime-log-preview-files" data-scrollbar="auto-hide">
        <table>
          <thead><tr><th>{t('devConsole.log.previewFile')}</th><th>{t('devConsole.log.previewLines')}</th><th>{t('devConsole.log.previewSize')}</th></tr></thead>
          <tbody>{preview.files.map(file => {
            // 主进程对每个文件最多报 50 处命中；达到上限说明该文件还有没列出来的。
            const hits = preview.sensitive.filter(hit => hit.file === file.path)
            const truncated = hits.length >= 50
            return <tr key={file.path}>
              <td><code>{file.path}</code>
                {hits.length > 0 && <span className="runtime-log-preview-hits">
                  {hits.slice(0, 5).map(hit => <span key={`${hit.line}-${hit.kind}`} className="runtime-log-hit">
                    {t(`devConsole.log.sensitiveKind.${hit.kind}`)} · {t('devConsole.log.previewHitAt', { line: String(hit.line) })}</span>)}
                  {hits.length > 5 && <span className="runtime-log-hit">+{hits.length - 5}</span>}
                  {truncated && <span className="runtime-log-hit">{t('devConsole.log.previewMore')}</span>}
                </span>}
              </td>
              <td>{file.lines}</td>
              <td>{formatBytes(file.bytes)}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <div className="runtime-log-preview-actions">
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => setPreview(null)}>{t('devConsole.log.previewCancel')}</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy !== null} aria-busy={busy === 'export'} onClick={() => void confirmExport()}>
          {t('devConsole.log.previewConfirm')}
        </button>
      </div>
    </div>}
  </div>
}
