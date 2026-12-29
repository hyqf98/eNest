/**
 * 「运行日志」卡片：实时查看宿主与插件的统一日志，按类别、级别、关键词筛选，
 * 可打开日志文件夹、清空、导出诊断包。数据来自主进程的内存缓冲（最近 500 条）。
 * 新日志经订阅推送；卡片卸载即退订，不在后台空跑。
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { LOG_VISIBLE_LINES_MAX, LOG_VISIBLE_LINES_OPTIONS, type LogExportPreview, type LogKind, type LogLevel, type LogRecord } from '@shared/types/logging'
import { useI18n } from '@renderer/hooks/useI18n'
import { notify } from '@renderer/features/notification/notifyService'
import { confirmAction } from '@renderer/features/modal/confirmAction'
import { isMockShell, shellApi } from '@renderer/services/shellApi'
import { CopyIcon, FolderOpenIcon, TerminalIcon, Trash2Icon, DownloadIcon, XIcon } from '@renderer/components/icons'
import { SettingsEmpty } from './SettingsFields'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Select } from '@renderer/components/ui/Select'
import { Input } from '@renderer/components/ui/Input'
import { useAnchoredPopover } from '@renderer/components/useAnchoredPopover'
import './runtimeLog.css'

/** 行数还没读到时按默认档显示；真实值来自设置里的 logging.visibleLines。 */
const FALLBACK_LINES = 500
/** 距底部不超过这个距离时视为「停在底部」，新日志到达才自动跟随。 */
const FOLLOW_THRESHOLD_PX = 24
const LOG_BATCH_MS = 100
const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }
const KINDS: LogKind[] = ['runtime', 'plugin', 'performance', 'crash']
const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error']

function formatBytes(bytes: number): string {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MiB` : `${Math.max(1, Math.round(bytes / 1024))} KiB`
}

// 追加新记录或改变选中状态时，旧行的时间与正文无需再次格式化。
const clockFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium', hour12: false })
const LogContents = memo(function LogContents({ record, kind }: { record: LogRecord; kind: string }) {
  return <>
    <span className="runtime-log-time">{clockFormat.format(record.time)}</span>
    <span className="runtime-log-level">{record.level.toUpperCase()}</span>
    <span className="runtime-log-kind">{kind}</span>
    <span className="runtime-log-source">{record.pluginId ? `${record.pluginId} · ` : ''}{record.source}</span>
    <span className="runtime-log-message">{record.message}</span>
  </>
})

/**
 * 复制到剪贴板的一行：带上完整日期和秒，和界面上只显示时间不同。
 * 贴到问题里时没有日期就分不清是哪天的日志。
 */
function formatForClipboard(record: LogRecord): string {
  const d = new Date(record.time)
  const pad = (n: number) => String(n).padStart(2, '0')
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  const owner = record.pluginId ? `${record.pluginId} · ${record.source}` : record.source
  return `${day} ${clock} ${record.level.toUpperCase()} ${record.kind} ${owner} ${record.message}`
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

/** 推送可能早于首次读取的回包，按主进程序号跳过快照已经包含的记录。 */
function appendRecords(current: LogRecord[], incoming: LogRecord[], limit: number): LogRecord[] {
  const last = current.at(-1)?.seq ?? -1
  const fresh = incoming.filter(record => record.seq > last)
  return fresh.length ? current.concat(fresh).slice(-limit) : current
}

export const RuntimeLogCard = memo(function RuntimeLogCard() {
  const { t } = useI18n()
  const [records, setRecords] = useState<LogRecord[]>([])
  const [initialRead, setInitialRead] = useState(true)
  const [kind, setKind] = useState<LogKind | ''>('')
  const [minLevel, setMinLevel] = useState<LogLevel | ''>('')
  const [search, setSearch] = useState('')
  const [follow, setFollow] = useState(true)
  const [busy, setBusy] = useState<'preview' | 'export' | 'clear' | null>(null)
  const [preview, setPreview] = useState<LogExportPreview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [logsDir, setLogsDir] = useState<string | null>(null)
  const [visible, setVisible] = useState(false)
  /**
   * 多选复制：点一行选中，Shift 点选范围，⌘/Ctrl 点加减单条。
   * 用 seq 而不是数组下标当键，新日志追加时已选中的行不会错位。
   */
  const [selected, setSelected] = useState<Set<number>>(() => new Set())
  /** 上一次点选的行，Shift 范围从这里算起。 */
  const anchorRef = useRef<number | null>(null)
  /** 当前显示行数；初始取设置里的值，改了下拉立即保存并裁掉多余记录。 */
  const [lines, setLines] = useState(FALLBACK_LINES)
  /** 手填行数的草稿；失焦或 Enter 时才提交，输入过程中不触发清理。 */
  const [linesDraft, setLinesDraft] = useState(String(FALLBACK_LINES))
  /** 保留天数：logging 是整体替换而不是深合并，改行数时必须连它一起提交，否则会被重置。 */
  const retentionRef = useRef<number | null>(null)
  const [savingLines, setSavingLines] = useState(false)
  /** 行数常用档位菜单是否展开；点箭头才出现，选完即关。 */
  const [linesOpen, setLinesOpen] = useState(false)
  const linesWrapRef = useRef<HTMLDivElement>(null)
  const linesMenuRef = useRef<HTMLDivElement>(null)
  const linesMenuStyle = useAnchoredPopover(linesOpen, linesWrapRef, linesMenuRef, 132, 220)
  const cardRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  /** 右键点中的那条日志，以及菜单在视口里的位置；为 null 表示菜单没打开。 */
  const [menu, setMenu] = useState<{ record: LogRecord; x: number; y: number } | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const followRef = useRef(follow)
  followRef.current = follow
  const refreshRecords = useRef<(() => void) | null>(null)

  // 滚进视口且页面未被隐藏才算可见；滚出去或切到后台时停止订阅，不在后台空跑。
  useEffect(() => {
    let inView = typeof IntersectionObserver === 'undefined'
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
    let current = true
    // 日志目录随数据根变化，每次进入卡片时重新取，打开文件夹才不会开到旧位置。
    void shellApi.getPaths?.().then(paths => { if (current) setLogsDir(paths.logs) }).catch(() => {})
    // 行数上限每次进入时从设置读一次：用户可能在通用页改过，或另一处已改。
    void shellApi.getSettings?.('general').then(settings => {
      const logging = settings?.general?.logging
      if (!current || !logging) return
      if (typeof logging.retentionDays === 'number') retentionRef.current = logging.retentionDays
      if (typeof logging.visibleLines === 'number' && logging.visibleLines > 0) {
        setLines(logging.visibleLines)
        setLinesDraft(String(logging.visibleLines))
      }
    }).catch(() => {})
    return () => { current = false }
  }, [visible])

  // 先订阅再读取。隐藏、换行数或清空时废弃旧回包与计时器，重新从宿主快照接续。
  useEffect(() => {
    setRecords(current => current.length > lines ? current.slice(-lines) : current)
    if (!visible) return
    let revision = 0
    let reading = true
    let pending: LogRecord[] = []
    let timer: number | undefined
    const commit = () => {
      timer = undefined
      const batch = pending
      pending = []
      if (batch.length) setRecords(current => appendRecords(current, batch, lines))
    }
    const off = shellApi.onLogRecord?.(record => {
      pending.push(record)
      if (pending.length >= lines * 2) pending = pending.slice(-lines)
      if (!reading && timer === undefined) timer = window.setTimeout(commit, LOG_BATCH_MS)
    })
    const refresh = () => {
      const request = ++revision
      window.clearTimeout(timer)
      timer = undefined
      pending = []
      reading = true
      void shellApi.readLogs({ limit: lines }).then(snapshot => {
        if (request === revision) setRecords(snapshot.slice(-lines))
      }).catch(() => {}).finally(() => {
        if (request !== revision) return
        reading = false
        setInitialRead(false)
        commit()
      })
    }
    refreshRecords.current = refresh
    refresh()
    return () => {
      revision++
      window.clearTimeout(timer)
      pending = []
      refreshRecords.current = null
      off?.()
    }
  }, [lines, visible])

  // 行数菜单：点菜单外部或按 Esc 关闭，避免浮层留在屏幕上。
  useEffect(() => {
    if (!linesOpen) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && (linesWrapRef.current?.contains(target) || linesMenuRef.current?.contains(target))) return
      setLinesOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setLinesOpen(false) }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [linesOpen])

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

  // 选中项随筛选和裁剪失效：行已经不显示时计数不能还挂着它。
  useEffect(() => {
    setSelected(previous => {
      if (!previous.size) return previous
      const alive = new Set(rows.map(record => record.seq))
      const next = new Set([...previous].filter(seq => alive.has(seq)))
      return next.size === previous.size ? previous : next
    })
  }, [rows])

  const summary = useMemo(() => {
    const counts = { runtime: 0, plugin: 0, performance: 0, crash: 0 } as Record<LogKind, number>
    for (const record of records) counts[record.kind]++
    return counts
  }, [records])

  /** 写剪贴板。复制是用户显式点的动作，失败要说清是权限问题，不能静默。 */
  const copyText = async (text: string): Promise<boolean> => {
    try { await navigator.clipboard.writeText(text); return true }
    catch { notify.error(t('devConsole.log.copyFailed')); return false }
  }

  /** 复制当前筛选后可见的全部日志，一条一行。 */
  const copyAll = async () => {
    if (!rows.length) { notify.info(t('devConsole.log.copyEmpty')); return }
    if (await copyText(rows.map(formatForClipboard).join('\n'))) {
      notify.success(t('devConsole.log.copiedAll', { count: String(rows.length) }))
    }
  }

  /** 右键菜单里的「复制这条」：只复制点中的那一行。 */
  const copyOne = async (record: LogRecord) => {
    if (await copyText(formatForClipboard(record))) notify.success(t('devConsole.log.copiedOne'))
  }

  /** 复制选中的若干条，按界面上的先后顺序拼成多行。 */
  const copySelected = async () => {
    const picked = rows.filter(record => selected.has(record.seq))
    if (!picked.length) { notify.info(t('devConsole.log.copyEmpty')); return }
    if (await copyText(picked.map(formatForClipboard).join('\n'))) {
      notify.success(t('devConsole.log.copiedSelected', { count: String(picked.length) }))
    }
  }

  /**
   * 点一行切换选中：普通点击只选这一行（再点取消），
   * Shift 选中从锚点到这一行的整段，⌘/Ctrl 在已有选择上加减单条。
   */
  const selectRow = (record: LogRecord, modifiers: { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean }) => {
    const seq = record.seq
    const anchor = anchorRef.current
    const additive = Boolean(modifiers.metaKey || modifiers.ctrlKey)
    if (modifiers.shiftKey && anchor !== null) {
      const from = rows.findIndex(item => item.seq === anchor)
      const to = rows.findIndex(item => item.seq === seq)
      if (from >= 0 && to >= 0) {
        const [start, end] = from <= to ? [from, to] : [to, from]
        const range = rows.slice(start, end + 1).map(item => item.seq)
        setSelected(previous => {
          const next = additive ? new Set(previous) : new Set<number>()
          for (const id of range) next.add(id)
          return next
        })
        return
      }
    }
    setSelected(previous => {
      const next = new Set(previous)
      if (additive) {
        if (next.has(seq)) next.delete(seq)
        else next.add(seq)
      } else if (next.size === 1 && next.has(seq)) {
        next.clear()
      } else {
        next.clear()
        next.add(seq)
      }
      return next
    })
    anchorRef.current = seq
  }

  /**
   * 按住拖动跨行选择：从按下的那一行起，鼠标划过哪行就选到哪行。
   * 用容器上的指针事件而不是每行的 onMouseEnter，这样拖出窗口再回来也能连续选中。
   */
  const dragging = useRef<{ startSeq: number; moved: boolean } | null>(null)
  /** 拖选结束后浏览器还会派发一次 click，用它跳过那次点击的单选收窄。 */
  const suppressClick = useRef(false)

  const seqAtPoint = (x: number, y: number): number | null => {
    const element = document.elementFromPoint(x, y) as HTMLElement | null
    const row = element?.closest<HTMLElement>('.runtime-log-row')
    if (!row) return null
    const seq = Number(row.dataset.seq)
    return Number.isFinite(seq) ? seq : null
  }

  const extendTo = (seq: number) => {
    const start = dragging.current?.startSeq
    if (start === undefined) return
    const from = rows.findIndex(item => item.seq === start)
    const to = rows.findIndex(item => item.seq === seq)
    if (from < 0 || to < 0) return
    const [begin, finish] = from <= to ? [from, to] : [to, from]
    const range = rows.slice(begin, finish + 1).map(item => item.seq)
    if (dragging.current) dragging.current.moved = true
    setSelected(new Set(range))
    anchorRef.current = start
  }

  /**
   * 按下即开始拖选：鼠标划过哪行就选到哪行，从按下的那一行起算连续区间。
   * 单击的加减/范围语义留给 click 处理，拖选只走「连续区间」。
   */
  const beginDrag = (event: ReactMouseEvent, record: LogRecord) => {
    if (event.button !== 0) return
    // 按住 ⌘/Ctrl 或 Shift 时沿用点选语义（加减/范围），不做拖选。
    if (event.metaKey || event.ctrlKey || event.shiftKey) { dragging.current = null; return }
    dragging.current = { startSeq: record.seq, moved: false }
  }

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (!dragging.current) return
      const seq = seqAtPoint(event.clientX, event.clientY)
      if (seq !== null) extendTo(seq)
    }
    const onUp = () => {
      if (dragging.current?.moved) {
        suppressClick.current = true
        // click 在同一轮事件循环末尾派发，下一帧再解除即可。
        setTimeout(() => { suppressClick.current = false }, 0)
      }
      dragging.current = null
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [rows])

  /** 右键落在日志行上才开菜单；点在行外（空白、滚动条）不弹，避免遮住列表。 */
  const openRowMenu = (event: ReactMouseEvent, record: LogRecord) => {
    event.preventDefault()
    // 菜单按点击位置固定定位，靠近窗口右下角时向左上翻，不出可视区。
    const width = 168, height = 52, margin = 8
    setMenu({
      record,
      x: Math.max(margin, Math.min(event.clientX, window.innerWidth - width - margin)),
      y: Math.max(margin, Math.min(event.clientY, window.innerHeight - height - margin)),
    })
  }

  // 菜单打开期间：点别处、滚轮、Esc 都关掉；菜单自己在点击时不关，否则点不到菜单项。
  useLayoutEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); close() } }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', close)
    // 滚动会让菜单与那一行错位，直接关掉比跟着飘更省事。
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [menu])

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
      refreshRecords.current?.()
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
      notify.success(t('devConsole.log.exported', { path: result.archivePath ?? '' }))
    } catch (error) { notify.error(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(null) }
  }

  return <div ref={cardRef} className="s-card dev-card runtime-log" data-testid="runtime-log">
    <div className="dev-card-head">
      <h2>{t('devConsole.log.title')}</h2>
      <div className="dev-card-head-actions">
        {isMockShell && <span className="tag">预览</span>}
        {/* 有选中时把「复制全部」换成「复制选中 N 条」，避免两个复制按钮同时占位。 */}
        {selected.size > 0 ? (
          <>
            <span className="runtime-log-selection-count" aria-live="polite">
              {t('devConsole.log.selectedCount', { count: String(selected.size) })}
            </span>
            <IconButton label={t('devConsole.log.copySelected', { count: String(selected.size) })} icon={<CopyIcon />} onClick={() => void copySelected()} />
            <IconButton label={t('devConsole.log.clearSelection')} icon={<XIcon />} onClick={() => { setSelected(new Set()); anchorRef.current = null }} />
          </>
        ) : (
          <IconButton label={t('devConsole.log.copyAll')} icon={<CopyIcon />} disabled={!rows.length} onClick={() => void copyAll()} />
        )}
        <IconButton label={t('devConsole.log.openFolder')} icon={<FolderOpenIcon />} disabled={!logsDir} onClick={() => void openFolder()} />
        <IconButton label={t(busy === 'preview' ? 'devConsole.log.loading' : 'devConsole.log.export')} icon={<DownloadIcon />} disabled={busy !== null} aria-busy={busy === 'preview'} onClick={() => void startExport()} />
        <IconButton tone="danger" label={t('devConsole.log.clear')} icon={<Trash2Icon />} disabled={busy !== null} aria-busy={busy === 'clear'} onClick={() => void clear()} />
      </div>
    </div>

    <p className="hint">{t('devConsole.log.hint')}</p>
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
      {/* 搜索：常驻输入框，不用图标展开。这一行横向空间够，图标反而多一次点击。 */}
      <Input
        type="search"
        className="runtime-log-search-input"
        aria-label={t('devConsole.log.search')}
        placeholder={t('devConsole.log.search')}
        value={search}
        onChange={event => setSearch(event.target.value)}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setSearch('') } }}
      />
      {/* 行数：一个控件既能打字也能选常用档位。输入框占主体，箭头点开常用值。
          改小会立即清理更早的记录。 */}
      <div className="runtime-log-lines" ref={linesWrapRef}>
        <Input
          type="text"
          inputMode="numeric"
          className="runtime-log-lines-input"
          aria-label={t('devConsole.log.linesLabel')}
          title={t('devConsole.log.linesHint')}
          value={linesDraft}
          disabled={savingLines}
          onChange={event => setLinesDraft(event.target.value.replace(/[^\d]/g, '').slice(0, 4))}
          onBlur={() => void commitLinesDraft()}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }}
        />
        <button
          type="button"
          className="runtime-log-lines-toggle"
          aria-label={t('devConsole.log.linesPreset')}
          aria-expanded={linesOpen}
          disabled={savingLines}
          onClick={() => setLinesOpen(open => !open)}
        >
          {/* 与其他下拉的箭头一致：V 形 chevron，不用带竖线的下箭头。
              展开时翻转，和 Radix Select 触发器的表现对齐。 */}
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {linesOpen && createPortal(
          <div className="runtime-log-lines-menu" ref={linesMenuRef} role="listbox" aria-label={t('devConsole.log.linesPreset')} style={linesMenuStyle}>
            {LOG_VISIBLE_LINES_OPTIONS.map(option => (
              <button
                type="button"
                key={option}
                role="option"
                aria-selected={option === lines}
                onClick={() => { setLinesOpen(false); void changeLines(option) }}
              >
                {option} {t('devConsole.log.linesUnit')}
              </button>
            ))}
          </div>,
          document.body
        )}
      </div>
      {!follow && <button type="button" className="runtime-log-follow" onClick={() => setFollow(true)}>{t('devConsole.log.follow')}</button>}
    </div>

    <div className="runtime-log-view" ref={scrollRef} onScroll={onScroll} role="log" aria-live="polite" aria-relevant="additions" tabIndex={0}>
      {rows.length === 0
        ? initialRead
          ? <div className="pk-loading-state" role="status">{t('common.loading')}</div>
          : <SettingsEmpty icon={<TerminalIcon />} title={t('devConsole.log.empty')} />
        : rows.map(record => {
            const isSelected = selected.has(record.seq)
            return <div key={record.seq} className={`runtime-log-row${isSelected ? ' is-selected' : ''}`} data-level={record.level} data-kind={record.kind}
              data-selected={isSelected || undefined} data-seq={record.seq} tabIndex={0}
              onPointerDown={event => beginDrag(event, record)}
              onClick={event => { if (suppressClick.current) { event.preventDefault(); return } selectRow(record, event) }}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectRow(record, event) } }}
              onContextMenu={event => {
                // 右键先落在未选中的行上：把选择切到这一行，菜单里的「复制选中」才符合直觉。
                if (!isSelected) setSelected(new Set([record.seq]))
                openRowMenu(event, record)
              }}>
              <LogContents record={record} kind={t(`devConsole.log.kind.${record.kind}`)} />
            </div>
          })}
    </div>

    {menu && createPortal(
      <div
        ref={menuRef}
        className="runtime-log-menu"
        role="menu"
        aria-label={t('devConsole.log.copyLine')}
        style={{ top: menu.y, left: menu.x }}
      >
        <button type="button" role="menuitem" onClick={() => { setMenu(null); void copyOne(menu.record) }}>
          <CopyIcon />{t('devConsole.log.copyLine')}
        </button>
        {selected.size > 0 ? (
          <button type="button" role="menuitem" onClick={() => { setMenu(null); void copySelected() }}>
            <CopyIcon />{t('devConsole.log.copySelected', { count: String(selected.size) })}
          </button>
        ) : (
          <button type="button" role="menuitem" onClick={() => { setMenu(null); void copyAll() }}>
            <CopyIcon />{t('devConsole.log.copyAll')}
          </button>
        )}
      </div>,
      document.body
    )}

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
          {busy === 'export' && <span className="enest-runner" aria-hidden="true" />}
          {t('devConsole.log.previewConfirm')}
        </button>
      </div>
    </div>}
  </div>
})
