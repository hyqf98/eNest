/** Quick 宿主管理可见性、来源目录、插件输入和启动授权；主题自行检索、排序、布局和绘制。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { QuickCommand, QuickCommandKind, QuickOpenRequest, QuickPluginModeInfo } from '@shared/types/quick'
import type { QuickThemeAction, QuickThemeActionResult, QuickThemeConfig, QuickThemeItem, QuickThemeOpenedReceipt, QuickThemeSnapshot } from '@shared/types/quickTheme'
import { QUICK_BAR_AREA_H } from '@shared/quick/geometry'
import { DEFAULT_THEME_IDENTITY } from '@shared/theme/builtinThemes'
import { isPublishedIconDataUrl } from '@shared/plugin/iconSource'
import { useAppearanceStore } from '@renderer/hooks/useAppearance'
import { shellApi } from '@renderer/services/shellApi'
import { bindPluginDragSource, bindPluginDropTarget } from '@renderer/features/plugin-window/pluginWindowDrag'
import type { DefaultQuickSurfaceHandle } from '@renderer/themes/default/quick/DefaultQuickSurface'
import type { QuickThemeSurfaceHandle } from './QuickThemeSurface'
import { QuickLauncherView } from './QuickLauncherView'
import { QuickPluginInputSession, type QuickPluginInputUpdate } from './quickPluginInputSession'
import { QuickSourceCache } from './quickSourceCache'
import { useQuickAttachmentContext } from './useQuickAttachmentContext'
import { useQuickFiles } from './useQuickFiles'
import { createDefaultQuickStateClient, providerState } from './quickProviderState'
import { buildQuickInputSelection, projectQuickThemeResults, quickCatalogIndex, quickRequestFromRecord, safeQuickIcon, updateQuickCatalog, type QuickCatalogRecord } from './quickCatalog'
import '@renderer/features/plugin-window/plugin-window-drag.css'
import './quickHost.css'

type ThemeKey = Extract<QuickThemeAction, { type: 'key' }>
interface DirectoryState { revision: number; records: QuickCatalogRecord[] }
interface NativeCatalog { commands: QuickCommand[]; directoryRevision?: string }
const quickBounds = () => ({ width: innerWidth, height: innerHeight, inputHeight: QUICK_BAR_AREA_H, pluginGripSize: window.enestWindows ? 28 : undefined })
const catalogIconCache = new Map<string, string>()
const iconKey = (record: QuickCatalogRecord) => record.command.icon ?? record.command.id
const cachedRecords = (records: QuickCatalogRecord[]) => records.map(record => ({ ...record,
  icon: record.icon ?? (safeQuickIcon(record.command.icon) ? record.command.icon : catalogIconCache.get(iconKey(record))) }))
const sameItems = (left: QuickThemeItem[], right: QuickThemeItem[]) => left.length === right.length && left.every((item, index) => {
  const next = right[index]
  return item.id === next.id && item.title === next.title && item.subtitle === next.subtitle && item.kind === next.kind
    && item.group === next.group && item.icon === next.icon && item.action === next.action
})

export function QuickLauncherApp() {
  const appearance = useAppearanceStore(state => state.appearance)
  const appearanceHydrated = useAppearanceStore(state => state.hydrated)
  const [themeCache] = useState(() => new QuickSourceCache<QuickThemeConfig>())
  const [catalogCache] = useState(() => new QuickSourceCache<NativeCatalog>())
  const [themeConfig, setThemeConfig] = useState<QuickThemeConfig | null>(null)
  const [themeReady, setThemeReady] = useState(false)
  const themeReadyRef = useRef(false)
  const [customSearch, setCustomSearch] = useState(false)
  const customSearchRef = useRef(false)
  const remoteView = useRef<QuickThemeSurfaceHandle>(null)
  const defaultView = useRef<DefaultQuickSurfaceHandle>(null)
  const [providerOpened, setProviderOpened] = useState<{ owner: string; receipt: QuickThemeOpenedReceipt } | null>(null)
  const openedSequence = useRef(0)
  const themeKey = useRef(themeConfig?.key)
  const root = useRef<HTMLDivElement>(null)
  const nativeBar = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<QuickCommandKind | null>(null)
  const [composing, setComposing] = useState(false)
  const composingRef = useRef(false)
  const [directory, setDirectory] = useState<DirectoryState>({ revision: 0, records: [] })
  const [items, setItems] = useState<QuickThemeItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const explicitSelection = useRef<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [hiddenCount, setHiddenCount] = useState(0)
  const [emptyMarket, setEmptyMarket] = useState(false)
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [providersLoading, setProvidersLoading] = useState(false)
  const [opening, setOpening] = useState<{ itemId?: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [themeRefresh, setThemeRefresh] = useState(0)
  const [shown, setShown] = useState(0)
  const [visible, setVisible] = useState(() => !document.hidden)
  const visibleRef = useRef(visible)
  const nativeVisibility = useRef(false)
  const { filesEnabled, fileInput, setFileInput, fileSurface, fileSurfaceRef, setFileMode } = useQuickFiles(shown, visible)
  const [availableUpdateVersion, setAvailableUpdateVersion] = useState<string | null>(null)
  const [pluginMode, setPluginMode] = useState<QuickPluginModeInfo | null>(null)
  const modeRef = useRef(pluginMode)
  const catalogVisible = visible && !pluginMode
  const loading = catalogVisible && (catalogLoading || providersLoading)
  const [inputSession] = useState(() => new QuickPluginInputSession())
  const [pluginInput, setPluginInput] = useState(() => inputSession.snapshot)
  const queryRevision = useRef(0)
  const searchSequence = useRef(0)
  const nativeCatalog = useRef<NativeCatalog | null>(null)
  const catalogNonce = useRef('')
  const iconRequests = useRef(new Set<string>())
  /** 每个条目已经补过几轮图标：本轮没拿到就再试一次，之后等下次呼出，不在原地打转。 */
  const iconAttempts = useRef(new Map<string, number>())
  const iconRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [iconRevision, setIconRevision] = useState(0)
  const iconController = useRef<AbortController | null>(null)
  const openingRef = useRef<QuickOpenRequest['kind'] | null>(null)
  const refreshAfterOpen = useRef(false)
  const escaping = useRef<Promise<boolean> | null>(null)
  const snapshotRevision = useRef(0)
  const [bounds, setBounds] = useState(quickBounds)
  const current = useRef({ directory, items, selectedId })
  current.current = { directory, items, selectedId }
  const defaultPrivateState = useMemo(createDefaultQuickStateClient, [])

  const focus = useCallback((selectAll = false) => {
    if (!visibleRef.current || fileSurfaceRef.current !== null) return
    ;(themeReadyRef.current ? remoteView : defaultView).current?.focus(selectAll)
  }, [])

  const retireProviders = useCallback(() => {
    const previous = current.current
    const retired = quickCatalogIndex(previous.directory.records).providers
    if (!retired.size) return
    const directory = { revision: previous.directory.revision + 1, records: previous.directory.records.filter(record => !retired.has(record.id)) }
    const items = previous.items.filter(item => !retired.has(item.id))
    const selectedId = previous.selectedId && retired.has(previous.selectedId) ? items[0]?.id ?? null : previous.selectedId
    if (explicitSelection.current && retired.has(explicitSelection.current)) explicitSelection.current = null
    current.current = { directory, items, selectedId }
    setDirectory(directory); setItems(items); setSelectedId(selectedId)
  }, [])

  const selectItem = useCallback((id: string) => {
    if (!current.current.items.some(item => item.id === id)) return false
    explicitSelection.current = id
    if (current.current.selectedId !== id) {
      current.current = { ...current.current, selectedId: id }
      setSelectedId(id)
    }
    return true
  }, [])

  /**
   * keepItems：呼出时刷新数据但保留上一帧可见结果，避免「先显示旧内容 → 空白 →
   * 再显示新内容」的二次出现感。查询变更仍走默认清空路径。
   */
  const invalidate = useCallback((options?: { keepItems?: boolean }) => {
    explicitSelection.current = null
    queryRevision.current++
    searchSequence.current++
    if (visibleRef.current) void shellApi.quickSearch?.('', 0, undefined, 'cancel').catch(() => undefined)
    retireProviders()
    // 先同步撤销旧结果的操作权限，再更新画面，避免排队的主题动作继续使用旧目录。
    if (!options?.keepItems) {
      current.current = { ...current.current, items: [], selectedId: null }
      setItems([]); setSelectedId(null)
    }
    setExpanded(false); setHiddenCount(0); setEmptyMarket(false)
    setCatalogLoading(!nativeCatalog.current); setProvidersLoading(false); setError(null)
  }, [retireProviders])

  const refreshSources = useCallback((dropCatalog = false) => {
    catalogCache.invalidate()
    iconController.current?.abort()
    iconRequests.current.clear()
    if (dropCatalog) {
      nativeCatalog.current = null
      catalogIconCache.clear()
    }
    invalidate(); setRefresh(value => value + 1)
  }, [catalogCache, invalidate])

  const refreshTheme = useCallback(() => {
    themeCache.invalidate()
    setThemeRefresh(value => value + 1)
  }, [themeCache])

  const applyThemeConfig = useCallback((config: QuickThemeConfig | null) => {
    if (themeKey.current !== config?.key) {
      setFileInput(null)
      themeKey.current = config?.key
      themeReadyRef.current = false; setThemeReady(false)
      customSearchRef.current = false; setCustomSearch(false)
      composingRef.current = false; setComposing(false)
      setProviderOpened(null)
      invalidate()
    }
    setThemeConfig(config)
  }, [invalidate])

  const onContextChange = useCallback(() => {
    explicitSelection.current = null
    // 附件变更只让现有目录重排；这里未请求宿主重建目录，清空会导致输入下一次变化前一直空白。
    queryRevision.current++
    current.current = { ...current.current, items: [], selectedId: null }
    setItems([]); setSelectedId(null); setExpanded(false); setHiddenCount(0); setEmptyMarket(false)
    setError(null)
  }, [])
  const { inputContext, contextRef, applyContext, captureContext, retireContext, resetContext, refreshContext, mutateContext } =
    useQuickAttachmentContext(onContextChange, setError)

  const suspend = useCallback(() => {
    if (!visibleRef.current) return
    visibleRef.current = false
    iconController.current?.abort()
    setVisible(false)
    setOpening(current => current?.itemId ? {} : current)
    composingRef.current = false; setComposing(false)
    setQuery(inputSession.snapshot.value); setFilter(null)
    setFileInput(null); setFileMode(null, false); invalidate(); resetContext()
  }, [inputSession, invalidate, resetContext, setFileMode])

  useEffect(() => {
    const sync = () => {
      if (nativeVisibility.current) return
      if (document.hidden) suspend()
      else { visibleRef.current = true; setVisible(true) }
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [suspend])

  useEffect(() => {
    if (!appearanceHydrated) {
      void useAppearanceStore.getState().hydrate().catch(() => undefined)
      return
    }
    const usesDefaultSurface = appearance.theme.source === DEFAULT_THEME_IDENTITY.source && appearance.theme.id === DEFAULT_THEME_IDENTITY.id
    if (usesDefaultSurface || !appearance.quick) {
      // 内置主题虽然也声明 Quick 能力，但实现随壳编译，不打开隔离页面。
      themeCache.invalidate()
      applyThemeConfig(null)
      return
    }
    let disposed = false
    const revision = appearance.revision
    const read = themeCache.read(revision, async () => {
      const config = await shellApi.quickGetTheme?.()
      // 开发重建期间主题表面可能暂时不可用：本次回退，下次呼出仍允许重试。
      if (!config) throw new Error('Quick theme is unavailable')
      return config
    })
    const isCurrent = () => !disposed && read.isCurrent() && revision === useAppearanceStore.getState().appearance.revision
    void read.promise.then(config => {
      if (!isCurrent()) return
      applyThemeConfig(config)
    }).catch(() => { if (isCurrent()) applyThemeConfig(null) })
    return () => { disposed = true }
  }, [appearance.revision, appearance.quick, appearance.theme.source, appearance.theme.id, appearanceHydrated, themeRefresh, shown, applyThemeConfig, themeCache])

  useEffect(() => {
    const resize = () => setBounds(quickBounds())
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])

  useEffect(() => {
    const container = root.current, bar = nativeBar.current
    if (!container || !bar) return
    const source = bindPluginDragSource(container, target => {
      const element = target.closest<HTMLElement>('[data-quick-native-drag]'), pluginId = modeRef.current?.pluginId
      return element && pluginId ? { element, pluginId } : null
    })
    // 拖放命中区域在宿主层维护，不让隔离主题决定插件能否停入 Quick。
    const target = bindPluginDropTarget(bar, { kind: 'quick' })
    return () => { source(); target.dispose() }
  }, [])

  // 直接唤起插件时先呈现插件，回到搜索时再读取目录和图标。
  useEffect(() => {
    if (!catalogVisible || !visibleRef.current || modeRef.current) return
    let disposed = false
    setCatalogLoading(!nativeCatalog.current)
    const read = catalogCache.read(refresh, async () => {
      const previous = nativeCatalog.current
      const result = await shellApi.quickSearch?.('', 65_536, undefined, 'catalog', undefined, previous?.directoryRevision)
      if (!result || !Array.isArray(result.items)) throw new Error('Quick catalog is unavailable')
      if (previous?.directoryRevision && result.directoryRevision === previous.directoryRevision) return previous
      if (result.unchanged) throw new Error('Quick catalog revision is unavailable')
      const commands = result.items.filter(command => command.group !== 'provider').map<QuickCommand>(command => {
        const titleOnlyIndex = command.entryId && !command.aliases?.length
        const implicitTitle = command.aliases === undefined && command.textInput?.trigger === 'prefix'
        if (!titleOnlyIndex && !implicitTitle) return command
        return { ...command, aliases: [command.title],
          ...(command.textInput?.trigger === 'prefix' ? { textInput: { type: 'text', trigger: 'none' } } : {}) }
      })
      return { commands, directoryRevision: result.directoryRevision }
    })
    const isCurrent = () => !disposed && visibleRef.current && read.isCurrent()
    void read.promise.then(snapshot => {
      if (!isCurrent() || nativeCatalog.current === snapshot) return
      nativeCatalog.current = snapshot
      catalogIconCache.clear()
      const providers = current.current.directory.records.filter(record => record.command.group === 'provider').map(record => record.command)
      if (!catalogNonce.current) catalogNonce.current = crypto.randomUUID()
      const next = { revision: current.current.directory.revision + 1,
        records: cachedRecords(updateQuickCatalog([...snapshot.commands, ...providers], catalogNonce.current, current.current.directory.records)) }
      current.current = { directory: next, items: [], selectedId: null }
      setDirectory(next); setItems([]); setSelectedId(null)
    }).catch(() => {
      if (isCurrent()) setError('部分搜索来源暂时不可用，请重试。')
    }).finally(() => { if (isCurrent()) setCatalogLoading(false) })
    return () => { disposed = true }
  }, [refresh, shown, catalogVisible, catalogCache])

  useEffect(() => {
    const sequence = ++searchSequence.current
    retireProviders()
    if (!visible || fileSurface !== null || pluginMode || composing || !query.trim() || filter && filter !== 'plugin') { setProvidersLoading(false); return }
    setProvidersLoading(true)
    const timer = setTimeout(async () => {
      if (!visibleRef.current || sequence !== searchSequence.current) return
      try {
        const providers = await shellApi.quickSearch?.(query, 100, filter ?? undefined, 'providers')
        if (sequence !== searchSequence.current || !providers?.items.length) return
        const previous = current.current.directory
        const next = { revision: previous.revision + 1,
          records: cachedRecords(updateQuickCatalog([...previous.records.map(record => record.command), ...providers.items], catalogNonce.current, previous.records)) }
        current.current = { ...current.current, directory: next }
        setDirectory(next)
      } catch {
        if (sequence === searchSequence.current) setError('部分搜索来源暂时不可用，请重试。')
      } finally { if (sequence === searchSequence.current) setProvidersLoading(false) }
    }, 80)
    return () => {
      clearTimeout(timer); searchSequence.current++
      if (visibleRef.current) void shellApi.quickSearch?.('', 0, undefined, 'cancel').catch(() => undefined)
    }
  }, [query, filter, fileSurface, filesEnabled, pluginMode, composing, refresh, shown, themeConfig?.key, visible, retireProviders])

  const execute = useCallback(async (request: QuickOpenRequest, itemId?: string): Promise<boolean> => {
    if (openingRef.current) return false
    const isContextCurrent = captureContext()
    const owner = themeReadyRef.current ? themeKey.current : undefined
    const defaultPolicy = !themeReadyRef.current || !customSearchRef.current
    openingRef.current = request.kind; setOpening({ itemId }); setError(null)
    let failure: string | undefined
    try {
      const result = await shellApi.quickOpen?.(request)
      if (!result?.ok) {
        // 后端的 error 是唯一能定位失败原因的信息（启动目标失效、布局未适配、
        // 插件未启用…），之前一律吞掉只留一句"请稍后重试"，用户和日志都无从下手。
        // 只有 cancelled（用户中途关掉了 Quick）才用泛化文案——那不是故障。
        const detail = typeof result?.error === 'string' && result.error && !/cancelled/i.test(result.error) ? result.error : ''
        failure = detail ? `无法打开：${detail}` : '无法打开，请稍后重试。'
        return false
      }
      if (request.kind === 'plugin' && request.input && isContextCurrent()) {
        resetContext()
      }
      if (result.opened) {
        const receipt = { ...result.opened, sequence: ++openedSequence.current, query: 'query' in request ? request.query ?? '' : '' }
        if (defaultPolicy) defaultView.current?.recordOpened(receipt)
        if (owner && owner === themeKey.current && themeReadyRef.current) setProviderOpened({ owner, receipt })
      }
      if (request.kind === 'action' && request.action === 'refresh-apps') refreshSources()
      return true
    } catch (error) {
      const detail = error instanceof Error ? error.message : ''
      failure = detail ? `无法打开：${detail}` : '无法打开，请稍后重试。'
      return false
    } finally {
      openingRef.current = null
      setOpening(null)
      if (refreshAfterOpen.current) {
        refreshAfterOpen.current = false
        refreshSources()
      }
      if (failure) setError(failure)
    }
  }, [captureContext, refreshSources, resetContext])

  const escapePlugin = useCallback((): Promise<boolean> => {
    if (escaping.current) return escaping.current
    const mode = modeRef.current
    if (!mode) return Promise.resolve(true)
    escaping.current = (async () => {
      try {
        const result = await shellApi.quickOpen?.({ kind: 'plugin-escape', pluginId: mode.pluginId })
        if (!result?.ok) throw new Error('escape failed')
        return true
      } catch { setError('无法返回搜索，请重试。'); return false }
      finally { escaping.current = null }
    })()
    return escaping.current
  }, [])

  const applyPluginInput = useCallback((update: QuickPluginInputUpdate) => {
    if (!update.accepted) return
    const snapshot = inputSession.snapshot
    setPluginInput(snapshot); setQuery(snapshot.value)
    if (update.message) void shellApi.quickInput?.(update.message).catch(() => undefined)
  }, [inputSession])

  const restorePluginInput = useCallback((pluginId: string | null) => {
    const revision = inputSession.restore(pluginId)
    applyPluginInput({ accepted: true })
    if (!pluginId) return
    void Promise.resolve(shellApi.quickInput?.()).then(state => {
      if (state !== null && (typeof state !== 'object' || !state)) throw new Error('Invalid Quick input snapshot')
      applyPluginInput(inputSession.receive(state, revision))
    }).catch(() => {
      if (!inputSession.fail(revision)) return
      applyPluginInput({ accepted: true }); setError('无法恢复插件输入，请重试。')
    })
  }, [applyPluginInput, inputSession])

  const changeQuery = useCallback((value: string): boolean => {
    const result = inputSession.change(value)
    if (result.target === 'ignored') return false
    if (result.target === 'plugin') applyPluginInput({ accepted: true, message: result.message })
    else { invalidate(); setQuery(value) }
    return true
  }, [applyPluginInput, inputSession, invalidate])

  useEffect(() => {
    let acceptInitialUpdate = true
    const offEvent = shellApi.onEvent?.(event => {
      if (event.type === 'quick-hidden') {
        nativeVisibility.current = true
        suspend()
      } else if (event.type === 'quick-update-version') {
        acceptInitialUpdate = false
        setAvailableUpdateVersion(event.version)
      } else if (event.type === 'quick-plugin-mode') {
        setFileInput(null); setFileMode(null)
        // 已经在列表态又收到 null 时，宿主只是重复通知（无插件可恢复也会发）。
        // 跳过这次重置，避免与随后的 QuickShown 刷新叠加。
        if (event.mode === null && modeRef.current === null) return
        modeRef.current = event.mode; setPluginMode(event.mode)
        restorePluginInput(event.mode?.pluginId ?? null)
        setFilter(null); invalidate(); setOpening(null)
        requestAnimationFrame(() => focus())
      } else if (event.type === 'quick-plugin-presentation') {
        const { title, glyph, icon, packageIcon } = event.presentation
        setPluginMode(mode => mode?.pluginId === event.pluginId ? { ...mode, title, glyph, icon, packageIcon } : mode)
      } else if (event.type === 'quick-input') {
        applyPluginInput(inputSession.receive(event.state))
      } else if (event.type === 'plugin-ready' && modeRef.current?.pluginId === event.pluginId) {
        setPluginMode(mode => mode ? { ...mode, loading: false } : mode)
      } else if (event.type === 'plugin-error' && modeRef.current?.pluginId === event.pluginId) {
        setPluginMode(mode => mode ? { ...mode, loading: false } : mode); setError('插件暂时无法启动，请重试。')
      } else if (event.type === 'quick-focus-search') focus(true)
      else if (event.type === 'quick-file-search' && !modeRef.current && !contextRef.current.length && !composingRef.current) setFileMode('')
      else if (event.type === 'plugins-changed' || event.type === 'plugin-launch-changed' || event.type === 'launch-directory-changed') {
        // 开发入口切换到构建目录也会发通知。自动刷新会取消当前请求，应在宿主复核并返回后合并刷新。
        // 输入、退场和切换数据目录仍然立即撤销请求。
        if (openingRef.current === 'plugin' && event.type !== 'plugin-launch-changed') refreshAfterOpen.current = true
        else refreshSources()
        if (event.type === 'plugins-changed') refreshTheme()
      } else if (event.type === 'appearance-changed' || event.type === 'theme-changed' || event.type === 'theme-packs-changed') {
        refreshTheme()
      } else if (event.type === 'settings-changed') {
        if (event.generalKeys.some(key => key === 'customFonts' || key === 'dataRoot')) refreshTheme()
        if (event.generalKeys.includes('dataRoot')) refreshSources(true)
      }
    })
    void shellApi.quickGetUpdateVersion?.().then(version => {
      if (acceptInitialUpdate) setAvailableUpdateVersion(version)
    }).catch(() => undefined)
    const offShown = shellApi.onQuickShown?.(() => {
      nativeVisibility.current = true
      visibleRef.current = true; setVisible(true)
      setFileInput(null); setFileMode(null)
      // 保留上一帧结果直到新数据回来：清空 items 会让窗口在呼出瞬间闪成空白态。
      setQuery(inputSession.snapshot.value); setFilter(null); invalidate({ keepItems: true }); setShown(value => value + 1)
      // 主进程在隐藏时清空上下文，呼出后镜像必须与宿主对齐。
      resetContext()
      void refreshContext().catch(() => undefined)
      requestAnimationFrame(() => focus())
    })
    return () => { acceptInitialUpdate = false; inputSession.restore(null); retireContext(); offEvent?.(); offShown?.() }
  }, [applyPluginInput, focus, inputSession, invalidate, refreshContext, refreshSources, refreshTheme, resetContext, restorePluginInput, retireContext, setFileMode, suspend])

  const index = quickCatalogIndex(directory.records)
  const catalog = index.catalog
  useEffect(() => {
    if (!catalogVisible) return
    const controller = new AbortController()
    iconController.current = controller
    iconRequests.current.clear()
    iconAttempts.current.clear()
    return () => {
      controller.abort()
      if (iconRetryTimer.current) { clearTimeout(iconRetryTimer.current); iconRetryTimer.current = null }
      if (iconController.current === controller) iconController.current = null
    }
  }, [shown, refresh, catalogVisible])
  useEffect(() => {
    if (!catalogVisible || !visibleRef.current || modeRef.current) return
    const records = items.map(item => index.byId.get(item.id))
      .filter((record): record is QuickCatalogRecord => Boolean(record && !record.icon && !iconRequests.current.has(iconKey(record))))
      .slice(0, Math.max(0, 256 - iconRequests.current.size))
    if (!records.length) return
    for (const record of records) iconRequests.current.add(iconKey(record))
    const signal = iconController.current?.signal
    if (!signal || signal.aborted) return
    void (async () => {
      const native = [...new Set(records.flatMap(record => {
        const command = record.command.group === 'provider'
          ? index.owners.get(record.command.pluginId ?? '')
          : record.command
        return command && (command.kind === 'app' || command.kind === 'plugin') ? [command.id] : []
      }))]
      const enriched = native.length ? await shellApi.quickSearch?.('', 100, undefined, 'enriched', native) : undefined
      if (signal.aborted) return
      const identity = (command: QuickCommand) => command.kind === 'plugin' ? `plugin:${command.pluginId}` : command.id
      const icons = new Map(enriched?.items.map(command => [identity(command), command.icon]))
      const published = records.map(record => {
        const icon = icons.get(identity(record.command)) ?? record.command.icon
        return [record, safeQuickIcon(icon) ? icon : undefined] as const
      })
      if (signal.aborted) return
      const byId = new Map(published.map(([record, icon]) => [iconKey(record), icon]))
      for (const [id, icon] of byId) {
        if (!icon) continue
        if (catalogIconCache.size >= 256) catalogIconCache.delete(catalogIconCache.keys().next().value!)
        catalogIconCache.set(id, icon)
      }
      if (byId.size && published.some(([, icon]) => icon)) {
        setDirectory(previous => ({ ...previous, records: previous.records.map(record => byId.get(iconKey(record)) ? { ...record, icon: byId.get(iconKey(record)) } : record) }))
        setItems(previous => {
          const latest = quickCatalogIndex(current.current.directory.records)
          return previous.map(item => {
            const record = latest.byId.get(item.id), icon = record && byId.get(iconKey(record))
            return icon ? { ...item, icon } : item
          })
        })
      }
      // 整轮都没拿到图标（宿主那轮还在批量提图，或在等 osascript 冷启动）：
      // 释放占位并补一次，否则这批条目在本次呼出里就只能停留在名称首字。
      let retry = false
      for (const [record] of published) {
        const key = iconKey(record)
        if (byId.get(key)) { iconRequests.current.delete(key); iconAttempts.current.delete(key); continue }
        iconRequests.current.delete(key)
        const attempts = iconAttempts.current.get(key) ?? 0
        if (attempts >= 1) continue
        iconAttempts.current.set(key, attempts + 1)
        retry = true
      }
      if (!retry || signal.aborted || iconRetryTimer.current) return
      iconRetryTimer.current = setTimeout(() => {
        iconRetryTimer.current = null
        if (!signal.aborted) setIconRevision(value => value + 1)
      }, 600)
    })().catch(() => undefined)
  }, [items, index, iconRevision, shown, refresh, catalogVisible])

  const authorized = useCallback(async (trusted: boolean) => trusted || Boolean(themeConfig && await shellApi.quickAuthorizeTheme?.(themeConfig.key)), [themeConfig])
  const pasteFromClipboard = useCallback(() => mutateContext({ operation: 'read-clipboard' }), [mutateContext])
  const openHandle = useCallback(async (id: string, container?: 'quick' | 'shell') => {
    if (!current.current.items.some(item => item.id === id)) return false
    const record = quickCatalogIndex(current.current.directory.records).byId.get(id)
    if (!record) return false
    const request = quickRequestFromRecord(record, query, container)
    if (!request) return false
    if (request.kind === 'plugin') {
      const selection = buildQuickInputSelection(contextRef.current, record.command, query)
      if (selection) return execute({ ...request, input: selection }, id)
    }
    return execute(request, id)
  }, [execute, query])

  const keyAction = useCallback(async (input: ThemeKey, trusted: boolean): Promise<QuickThemeActionResult> => {
    if (composingRef.current) return { ok: false }
    const epoch = queryRevision.current, inputEpoch = inputSession.revision, provider = themeKey.current, modeBefore = modeRef.current?.pluginId
    const authorizeCurrent = async () => await authorized(trusted) && epoch === queryRevision.current
      && inputEpoch === inputSession.revision && provider === themeKey.current && modeBefore === modeRef.current?.pluginId
    if (input.key === 'Escape') {
      if (!trusted) return { ok: false }
      if (modeRef.current) return { ok: await escapePlugin() }
      if (query) changeQuery('')
      else if (filter) { invalidate(); setFilter(null) }
      else if (contextRef.current.length) {
        resetContext()
        return mutateContext({ operation: 'clear' })
      }
      else shellApi.quickHide?.()
      return { ok: true }
    }
    if ((input.meta || input.ctrl) && input.key.toLowerCase() === 'k') { focus(true); return { ok: true } }
    const mode = modeRef.current
    if (mode) {
      // 插件输入框已清空时再按退格等同 Esc：退回全局搜索，不再吞掉按键。
      if (input.key === 'Backspace' && !query && !input.meta && !input.ctrl && !input.alt && !input.shift) {
        if (!trusted) return { ok: false }
        return { ok: await escapePlugin() }
      }
      if (input.key === 'Enter' && (input.meta || input.ctrl)) {
        if (!await authorizeCurrent()) return { ok: false }
        return { ok: await execute({ kind: 'plugin-pin', pluginId: mode.pluginId }) }
      }
      const plugin = inputSession.activeInput
      if (plugin && ['ArrowDown', 'ArrowUp', 'Enter'].includes(input.key)) {
        if (input.key === 'Enter' && !await authorizeCurrent()) return { ok: false }
        await shellApi.quickInput?.({ pluginId: plugin.pluginId, generation: plugin.generation, type: 'action',
          action: input.key === 'ArrowDown' ? 'next' : input.key === 'ArrowUp' ? 'previous' : 'submit' })
        return { ok: true }
      }
      /*
       * 插件挂载时 Tab 由插件自己消费（如剪贴板在分类间循环），宿主不再把 Tab 解释成
       * 「把插件分离成独立窗口」——那是拖出抓取标签的动作，和键盘 Tab 不是一回事，
       * 按一下 Tab 就跳出小窗会让用户以为按键坏了。插件没有 action 回调时 Tab 保持无操作。
       */
      if (input.key === 'Tab') {
        const plugin = inputSession.activeInput
        if (plugin) await shellApi.quickInput?.({ pluginId: plugin.pluginId, generation: plugin.generation, type: 'action',
          action: input.shift ? 'tab-previous' : 'tab-next' })
        return { ok: true }
      }
      return { ok: false }
    }
    if (!customSearchRef.current && !input.meta && !input.ctrl && !input.alt) {
      const id = defaultView.current?.navigate(input.key, input.shift)
      if (id && selectItem(id)) return { ok: true }
    }
    if (input.key !== 'Enter' || input.alt || input.shift || !await authorizeCurrent()) return { ok: false }
    if (current.current.selectedId) return { ok: await openHandle(current.current.selectedId, input.meta || input.ctrl ? 'shell' : undefined) }
    return emptyMarket ? { ok: await execute({ kind: 'action', action: 'open-market', query }) } : { ok: false }
  }, [authorized, changeQuery, emptyMarket, escapePlugin, execute, filter, focus, inputSession, invalidate, mutateContext, openHandle, query, resetContext, selectItem])
  useEffect(() => shellApi.onQuickThemeKey?.(input => { if (themeReadyRef.current && fileSurfaceRef.current === null) void keyAction({ type: 'key', ...input }, true) }), [keyAction])

  const detachPlugin = useCallback(async (): Promise<QuickThemeActionResult> => {
    const mode = modeRef.current
    if (!mode) return { ok: false }
    const result = await window.enestWindows?.command({ action: 'detach', pluginId: mode.pluginId }).catch(() => undefined)
    if (!result?.ok) setError('无法创建独立窗口，请重试。')
    return { ok: result?.ok === true }
  }, [])

  const action = useCallback(async (request: QuickThemeAction, trusted = false): Promise<QuickThemeActionResult> => {
    if (fileSurfaceRef.current !== null) return { ok: false }
    const privateStateAction = request.type === 'state-read' || request.type === 'state-write'
    if (!visibleRef.current && !privateStateAction) return { ok: false }
    if (trusted ? !privateStateAction && themeReadyRef.current && (request.type !== 'results' || customSearchRef.current)
      : !themeReadyRef.current || !themeConfig || themeConfig.key !== themeKey.current) return { ok: false }
    if (privateStateAction) {
      const providerKey = trusted ? null : themeConfig!.key
      try {
        const result = await providerState({ providerKey,
          ...(request.type === 'state-read' ? { operation: 'read' as const } : { operation: 'write' as const, expectedRevision: request.expectedRevision, value: request.value }) })
        if ('keys' in result || !trusted && (providerKey !== themeKey.current || !themeReadyRef.current)) return { ok: false }
        return { ok: true, state: { revision: result.revision, value: result.value } }
      } catch { return { ok: false, error: '无法读写主题的私有状态，请重试。' } }
    }
    if (request.type === 'query') {
      setFileInput(trusted && !modeRef.current ? request.query : null)
      return { ok: request.query === query || changeQuery(request.query.slice(0, 4_096)) }
    }
    if (request.type === 'composition') {
      if (composingRef.current !== request.active) {
        searchSequence.current++
        if (request.active) retireProviders()
      }
      composingRef.current = request.active; setComposing(request.active); return { ok: true }
    }
    if (request.type === 'filter') { if (request.kind !== filter) { invalidate(); setFilter(request.kind) }; return { ok: true } }
    if (request.type === 'layout') {
      if (!trusted && !customSearchRef.current) defaultView.current?.layout(request.columns)
      if (!modeRef.current) shellApi.quickResize?.(Math.max(QUICK_BAR_AREA_H + 1, Math.min(545, Math.round(request.height))))
      return { ok: true }
    }
    if (request.type === 'results') {
      const directory = current.current.directory
      if (request.catalogRevision !== directory.revision || request.queryRevision !== queryRevision.current) return { ok: false }
      const visible = projectQuickThemeResults(quickCatalogIndex(directory.records).descriptors, request, { queryRevision: queryRevision.current, catalogRevision: directory.revision })
      if (!visible) return { ok: false }
      if (!trusted) { customSearchRef.current = true; setCustomSearch(true) }
      const previous = current.current, keep = trusted ? explicitSelection.current : previous.selectedId
      const selectedId = request.selectedId !== undefined ? request.selectedId
        : keep && visible.some(item => item.id === keep) ? keep : visible[0]?.id ?? null
      if (explicitSelection.current !== selectedId) explicitSelection.current = null
      const items = sameItems(previous.items, visible) ? previous.items : visible
      current.current = { ...previous, items, selectedId }
      setItems(items); setSelectedId(selectedId)
      setHiddenCount(request.hiddenCount ?? 0); setEmptyMarket(request.emptyMarket === true)
      if (request.expanded !== undefined) setExpanded(request.expanded)
      return { ok: true }
    }
    if (request.type === 'select') return { ok: selectItem(request.id) }
    if (request.type === 'expand') { setExpanded(request.expanded); return { ok: true } }
    if (request.type === 'input-clear') {
      if (!request.id) resetContext()
      return mutateContext({ operation: 'clear', ...(request.id ? { id: request.id } : {}) })
    }
    if (request.type === 'key') return keyAction(request, trusted)
    if (request.type === 'retry') {
      if (modeRef.current) restorePluginInput(modeRef.current.pluginId)
      refreshSources(); refreshTheme(); return { ok: true }
    }
    const before = queryRevision.current, modeBefore = modeRef.current?.pluginId, providerBefore = themeKey.current
    if (!await authorized(trusted)) return { ok: false, error: '请通过点击或按键执行此操作。' }
    if (queryRevision.current !== before || modeRef.current?.pluginId !== modeBefore || themeKey.current !== providerBefore) return { ok: false }
    if (request.type === 'open-files') {
      if (!filesEnabled || modeBefore || contextRef.current.length || composingRef.current) return { ok: false }
      setFileMode(trusted && fileInput === query ? query : ''); return { ok: true }
    }
    if (request.type === 'open') return { ok: await openHandle(request.id, request.container) }
    if (request.type === 'open-update') return { ok: await execute({ kind: 'open-update' }) }
    if (request.type === 'paste') return pasteFromClipboard()
    if (request.type === 'open-market' || request.type === 'open-settings' || request.type === 'refresh-apps') {
      return { ok: await execute({ kind: 'action', action: request.type, query }) }
    }
    if (request.type === 'hide') { shellApi.quickHide?.(); return { ok: true } }
    const mode = modeRef.current
    if (!mode) return { ok: false }
    if (request.type === 'plugin-back') return { ok: await escapePlugin() }
    if (request.type === 'plugin-pin') return { ok: await execute({ kind: 'plugin-pin', pluginId: mode.pluginId }) }
    if (request.type === 'plugin-focus') { await shellApi.quickOpen?.({ kind: 'plugin-tab', pluginId: mode.pluginId }); return { ok: true } }
    if (request.type === 'plugin-detach') return detachPlugin()
    return { ok: false }
  }, [authorized, changeQuery, detachPlugin, escapePlugin, execute, fileInput, filesEnabled, filter, invalidate, keyAction, mutateContext, openHandle, pasteFromClipboard, query, refreshSources, refreshTheme, resetContext, restorePluginInput, retireProviders, selectItem, setFileMode, themeConfig])

  const icon = pluginMode?.icon
  const pluginIcon = useMemo(() => isPublishedIconDataUrl(icon) ? icon : undefined, [icon])
  const packageIcon = pluginMode?.packageIcon
  const gripIcon = safeQuickIcon(packageIcon) ? packageIcon : undefined
  const snapshot = useMemo<QuickThemeSnapshot>(() => ({
    fileSearchEnabled: filesEnabled,
    version: 1, revision: ++snapshotRevision.current, query, filter, searching: Boolean(query.trim()), loading, busy: opening !== null, composing,
    openingItemId: !pluginMode && opening?.itemId && items.some(item => item.id === opening.itemId) ? opening.itemId : undefined,
    error, items, catalog, catalogRevision: directory.revision, queryRevision: queryRevision.current, shown,
    opened: providerOpened && providerOpened.owner === themeConfig?.key ? providerOpened.receipt : null,
    selectedId, expanded, hiddenCount, emptyMarket, availableUpdateVersion,
    plugin: pluginMode ? { title: pluginMode.title, glyph: pluginMode.glyph, icon: pluginIcon, loading: pluginMode.loading === true,
      placeholder: pluginInput.input?.placeholder?.slice(0, 256) || (pluginInput.status === 'hydrating' ? '正在恢复插件输入…'
        : pluginInput.status === 'ready' ? '输入内容…' : '按 Esc 或返回按钮回到搜索'),
      acceptsInput: pluginInput.status === 'hydrating' || pluginInput.status === 'ready' } : null,
    input: inputContext.length ? { items: inputContext, hasText: Boolean(query.trim()) } : null,
    appearance: themeConfig?.appearance ?? { mode: appearance.mode, tokens: appearance.tokens, fonts: appearance.fonts,
      components: appearance.components, animation: appearance.animation.effective, resources: { fonts: [] } }, bounds
  }), [query, filter, loading, opening, composing, error, items, catalog, directory.revision, queryRevision.current,
    shown, providerOpened, themeConfig, selectedId, expanded, hiddenCount, emptyMarket, availableUpdateVersion, pluginMode, pluginIcon, pluginInput, inputContext, appearance, bounds, filesEnabled])

  return <QuickLauncherView root={root} nativeBar={nativeBar} defaultView={defaultView} remoteView={remoteView}
    snapshot={snapshot} gripIcon={gripIcon} visible={visible} theme={themeConfig} themeReady={themeReady} customSearch={customSearch}
    catalogPending={catalogLoading} fileInput={fileInput} fileSurface={fileSurface} retryRevision={refresh} privateState={defaultPrivateState}
    action={action} onDetach={detachPlugin} onReady={ready => {
        if (!themeConfig || themeKey.current !== themeConfig.key) return
        themeReadyRef.current = ready; setThemeReady(ready); if (ready) requestAnimationFrame(() => focus())
      }}
      onFailure={() => {
        if (!themeConfig || themeKey.current !== themeConfig.key) return
        themeCache.invalidate()
        applyThemeConfig(null); requestAnimationFrame(() => focus())
      }} onBackFromFiles={() => { setFileMode(null); requestAnimationFrame(() => focus()) }} />
}
