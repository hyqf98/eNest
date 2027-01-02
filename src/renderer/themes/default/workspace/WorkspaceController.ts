// 用受限工作区桥接协调路由、目录和可见性；请求与回执携带运行代次，旧结果不能覆盖新界面。
import type {
  EnestWorkspaceApi, HomeAction, HomeActionResponse, HomeAppearanceSnapshot, HomeCatalog, HomeCatalogItem, HomeCommand, HomeInstallSourceKind,
  HomeDetail, HomeRuntimeConfig, HomeSearchEntry, HomeSearchResult, HomeSearchScope, HomeTabsSnapshot
} from '@shared/types/home'
import type { QuickCommandKind, QuickImageContext } from '@shared/types/quick'
import type { WorkspaceRoute } from '@shared/types/workspace'
import type { WindowControl } from '@shared/window/frame'
import { normalizeSearchText } from '@shared/input/search'
import { toPluginId, toTabId } from '@shared/plugin/identity'
import { pluginErrorMessage } from '@shared/plugin/pluginErrorMessage'
import { buildQuickInputSelection } from '@renderer/features/quick/quickCatalog'
import { loadWorkspaceReadme } from '@renderer/themes/default/workspace/workspaceReadme'
import { asQuickNameMatch, assembleDefaultQuickResults, matchDefaultQuickMedia, quickNameRow, rankDefaultQuickHome, type DefaultQuickMatch } from '@renderer/themes/default/quick/catalogPolicy'
import { createNameSearch } from '@renderer/themes/default/quick/nameSearchClient'
import type { QuickNameRow } from '@renderer/themes/default/quick/nameSearchTypes'
import { matchDefaultQuickContent } from '@renderer/themes/default/quick/patternMatching'
import { defaultQuickPreferredKey, emptyDefaultQuickUsage, projectDefaultQuickUsage } from '@renderer/themes/default/quick/usagePolicy'
import { createDefaultQuickUsageSession } from '@renderer/themes/default/quick/usageState'

type WorkspaceCommand = HomeSearchEntry & { id: string; kind: QuickCommandKind; lastUsedTs?: number; useCount?: number }
export type WorkspaceSearchScope = HomeSearchScope | 'files'

export interface DefaultWorkspaceState {
  appearance?: HomeAppearanceSnapshot
  config?: HomeRuntimeConfig
  catalog?: HomeCatalog
  detail?: HomeDetail | null
  detailReadme?: { status: 'loading' | 'ok' | 'empty' | 'error'; text?: string }
  runtimeGeneration: number
  route: WorkspaceRoute
  basePage: 'catalog' | 'installed'
  query: string
  scope: WorkspaceSearchScope
  results?: HomeSearchResult
  searching: boolean
  searchError?: string
  input: QuickImageContext[]
  inputBusy: boolean
  loading: boolean
  marketLoading: boolean
  marketError: boolean
  refreshing: boolean
  busy: ReadonlySet<string>
  /** 启动中的插件和触发它的搜索结果句柄。其他入口没有句柄。 */
  launching: ReadonlyMap<string, string | null>
  message?: string
  visible: boolean
  frameRequest?: number
  /** 已打开的插件和当前视图由宿主同步，供卡片和返回首页的动效使用。 */
  tabs?: HomeTabsSnapshot
}

interface Callbacks {
  searchFiles?: import('@shared/types/fileSearch').SearchFiles
  applyAppearance?: (snapshot: HomeAppearanceSnapshot) => void | Promise<void>
  applyConfig?: (config: HomeRuntimeConfig) => void
  afterCommit?: (state: DefaultWorkspaceState) => Promise<void>
}

function pluginStateChanged(item: HomeCatalogItem, detail: HomeDetail | null) {
  return !detail || item.installed !== detail.installed || item.enabled !== detail.enabled ||
    item.version !== detail.version || item.latestVersion !== detail.latestVersion
}

function paintBarrier(): Promise<void> {
  const hasRaf = typeof requestAnimationFrame === 'function'
  return new Promise<void>(resolve => {
    let raf = 0
    const done = (): void => { clearTimeout(timer); if (hasRaf) cancelAnimationFrame(raf); resolve() }
    if (hasRaf) {
      const tick = (): void => { raf = requestAnimationFrame(done) }
      raf = requestAnimationFrame(tick)
    }
    const timer = setTimeout(done, 60)
  })
}

/** 内置主题同样只消费受限 Workspace 桥，不直接读主壳 store。 */
export function createDefaultWorkspaceController(bridge: EnestWorkspaceApi, callbacks: Callbacks = {}) {
  let state: DefaultWorkspaceState = {
    runtimeGeneration: 0, route: { page: 'catalog' }, basePage: 'installed', query: '',
    scope: 'all', searching: false, input: [], inputBusy: false, loading: true, marketLoading: false, marketError: false,
    refreshing: false, busy: new Set(), launching: new Map(), visible: false,
  }
  const listeners = new Set<() => void>()
  let disposed = false
  let bootstrapping = true
  let searchSequence = 0
  let configSequence = 0
  let frameSequence = 0
  let detailSequence = 0
  let navigationSequence = 0
  // 上一次被宿主确认的路由：导航被拒绝时回到它，保持与主进程记录的已确认路由一致。
  let confirmedRoute: WorkspaceRoute = { page: 'catalog' }
  let refreshSequence = 0
  let latestLocalRefresh: Promise<void> | undefined
  let searchTimer: ReturnType<typeof setTimeout> | undefined
  let readmeController: AbortController | undefined
  let searchController: AbortController | undefined
  let composing = false
  let inputEpoch = 0, inputReadRevision = 0, pendingInputs = 0, openedSequence = 0
  let directoryRevision = '', directoryDirty = true, directorySequence = 0
  let directoryFlight: Promise<void> | undefined
  const opening = new Map<string, { handle: string | null; awaitingTab: boolean }>()
  const managingPlugins = new Set<string>()
  const installJobs = new Map<string, string>()
  // 命中缓存时完成消息可能先到。保留本次刷新，等入队回执到达后复用。
  const completedJobs = new Map<string, Promise<void>>()
  let enqueueing = 0
  let marketResolved = false
  let directoryItems: HomeSearchEntry[] = [], nativeItems: WorkspaceCommand[] = [], nameEntries: HomeSearchEntry[] = []
  let nativeByHandle = new Map<string, WorkspaceCommand>()
  /*
   * 应用图标的本地缓存，键是搜索结果 handle。
   *
   * handle 在目录签名不变时对同一条目保持稳定（宿主复用飞行记录），所以这张表
   * 能在多次搜索之间复用同一张位图：既省掉重复 IPC，也让 content/provider 这些
   * 后到的阶段重新发布时不会把图标冲掉。
   * 目录失效（应用列表/插件列表变化）时清空——handle 会随之换代。
   */
  const appIcons = new Map<string, string>()
  let nameRows: QuickNameRow[] = [], nameRevision = 0
  let statePositions = new Map<string, number[]>()
  let nameClient: ReturnType<typeof createNameSearch> | undefined
  let usage = emptyDefaultQuickUsage()
  const pendingCommands: HomeCommand[] = []
  let offAppearance: (() => void) | undefined
  let offCommand: (() => void) | undefined
  let offTabs: (() => void) | undefined
  const patch = (next: Partial<DefaultWorkspaceState>) => {
    if (disposed) return
    state = { ...state, ...next }
    listeners.forEach(listener => listener())
  }
  /** 把已取到的应用图标贴回结果条目；没有缓存就保持原样（渲染层回退首字母）。 */
  const withAppIcons = <T extends { handle: string; kind?: string; icon?: string | null }>(items: T[]): T[] =>
    items.some(item => item.kind === 'app' && !item.icon && appIcons.has(item.handle))
      ? items.map(item => item.kind === 'app' && !item.icon && appIcons.has(item.handle) ? { ...item, icon: appIcons.get(item.handle)! } : item)
      : items
  const message = (zh: string, en: string) => state.config?.locale === 'en-US' ? en : zh
  function actionMessage(error: unknown): string {
    const detail = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '') : ''
    if (/Home surface is not (?:active|current)|Home surface is retired|home surface retired/i.test(detail)) {
      return message('首页正在切换，请稍后重试。', 'The home page is switching. Please try again.')
    }
    if (detail.includes('Plugin activation is busy')) return message('插件正在启动，请稍候。', 'The plugin is starting. Please wait.')
    if (detail === 'cancelled') return detail
    return pluginErrorMessage(error, message('操作失败，请重试。', 'Action failed. Please retry.'))
  }
  const usageSession = createDefaultQuickUsageSession({
    read: async () => {
      const result = await bridge.action({ type: 'searchState', operation: 'read' })
      if (!result.ok || !result.state) throw new Error('Search state unavailable')
      return result.state
    },
    write: async (expectedRevision, value) => {
      const result = await bridge.action({ type: 'searchState', operation: 'write', expectedRevision, value })
      if (!result.ok || !result.state) throw new Error('Search state unavailable')
      return result.state
    },
    encodeIdentities: async () => []
  }, value => {
    usage = value
    updateUsageCatalog()
    if (!disposed && state.visible && (state.query.trim() || state.input.length)) queueSearch(state.query, state.scope, composing)
  })
  let preparedAppearance: void | Promise<void>
  const afterPaint = async () => {
    while (!disposed) {
      const pendingAppearance = preparedAppearance
      await pendingAppearance
      if (disposed) return
      if (pendingAppearance !== preparedAppearance) continue
      const rendered = state
      if (callbacks.afterCommit) {
        await callbacks.afterCommit(rendered)
        if (disposed) return
        if (rendered !== state) continue
        if (!rendered.visible) return
      }
      await paintBarrier()
      if (rendered.appearance === state.appearance) return
    }
  }
  const acceptAppearance = (snapshot: HomeAppearanceSnapshot) => {
    if (disposed || !snapshot?.appearance) return false
    const generation = snapshot.generation ?? state.runtimeGeneration
    if (!Number.isSafeInteger(generation) || generation < state.runtimeGeneration ||
      !Number.isFinite(snapshot.appearance.revision) || snapshot.appearance.revision < (state.appearance?.appearance.revision ?? -1)) return false
    const generationChanged = generation !== state.runtimeGeneration
    patch({ appearance: snapshot, runtimeGeneration: generation })
    preparedAppearance = callbacks.applyAppearance?.(snapshot)
    if (generationChanged) {
      directoryRevision = ''
      invalidateSearchDirectory()
    }
    return true
  }
  const acceptCatalog = (catalog: HomeCatalog) => {
    if (disposed || catalog.revision < (state.catalog?.revision ?? -1)) return false
    const market = catalog.marketState
    if (market && market !== 'loading') marketResolved = true
    const detail = state.detail
    const item = detail && catalog.items.find(item => item.pluginId === detail.pluginId)
    // 打开着的详情和卡片同时切到新版本。说明文件重新读取，保留同一弹层和焦点。
    const updatedDetail = item && detail && pluginStateChanged(item, detail) ? item : undefined
    patch({
      catalog,
      ...(updatedDetail ? { detail: updatedDetail, detailReadme: undefined } : {}),
      ...(market && (market !== 'loading' || !marketResolved) ? { marketLoading: market === 'loading', marketError: market === 'error' } : {}),
    })
    if (updatedDetail) void showDetail(updatedDetail.pluginId)
    return true
  }
  const cancelReadme = () => { readmeController?.abort(); readmeController = undefined }

  async function readDetailReadme(detail: HomeDetail, sequence: number, generation: number) {
    const current = () => !disposed && sequence === detailSequence && generation === state.runtimeGeneration &&
      state.route.page === 'detail' && state.route.pluginId === detail.pluginId && state.detail?.pluginId === detail.pluginId
    if (!detail.readmeUrl || !current()) return
    const controller = new AbortController()
    readmeController = controller
    const timer = setTimeout(() => controller.abort(), 12000)
    try {
      const text = await loadWorkspaceReadme(detail.pluginId, detail.readmeUrl, controller.signal)
      if (current()) patch({ detailReadme: { status: text ? 'ok' : 'empty', text } })
    } catch {
      if (current()) patch({ detailReadme: { status: 'error' } })
    } finally {
      clearTimeout(timer)
      if (readmeController === controller) readmeController = undefined
    }
  }

  async function showDetail(id: string): Promise<boolean> {
    const sequence = ++detailSequence
    const generation = state.runtimeGeneration
    const catalog = state.catalog
    cancelReadme()
    if (state.detail?.pluginId !== id) patch({ detail: null, detailReadme: undefined })
    try {
      const detail = await bridge.getDetail(id)
      if (disposed || sequence !== detailSequence || generation !== state.runtimeGeneration) return false
      // 首次进入详情尚未有弹层数据，期间收到的目录无法直接替换它。丢弃跨版本的旧回执再读一次。
      const current = state.catalog !== catalog && state.catalog?.items.find(item => item.pluginId === id)
      if (current && pluginStateChanged(current, detail)) return showDetail(id)
      patch({ detail, detailReadme: { status: detail?.readmeUrl ? 'loading' : 'empty' } })
      if (detail?.readmeUrl) void readDetailReadme(detail, sequence, generation)
      return Boolean(detail)
    } catch {
      if (!disposed && sequence === detailSequence && generation === state.runtimeGeneration) {
        patch({ message: message('详情暂时无法读取。', 'Unable to load details.'), detailReadme: { status: 'error' } })
      }
      return false
    }
  }

  function updateUsageCatalog() {
    nativeItems = projectDefaultQuickUsage(directoryItems.filter((item): item is HomeSearchEntry & { kind: QuickCommandKind } =>
      item.kind === 'app' || item.kind === 'plugin' || item.kind === 'action').map(item => ({ ...item, id: item.handle })), usage, '')
    nativeByHandle = new Map(nativeItems.map(item => [item.handle, item]))
  }

  async function loadSearchDirectory(): Promise<void> {
    if (!directoryDirty || disposed || !state.visible) return
    if (directoryFlight) return directoryFlight
    const sequence = ++directorySequence, generation = state.runtimeGeneration
    const flight = bridge.search({ query: '', phase: 'catalog', knownRevision: directoryRevision || undefined }).then(result => {
      if (disposed || !state.visible || sequence !== directorySequence || generation !== state.runtimeGeneration) return
      if (!result.unchanged) {
        // 目录换代 → handle 全部重签，旧图标对不上任何新条目。
        appIcons.clear()
        directoryItems = result.items
        updateUsageCatalog()
        nameEntries = directoryItems.filter(item => !item.content && !item.provider)
        nameRows = nameEntries.map(item => item.kind === 'market'
          ? { key: item.handle, kind: 'market', title: item.title, names: [item.title, ...(item.aliases ?? [])] }
          : quickNameRow({ ...item, id: item.handle, kind: item.kind ?? 'plugin' }))
        statePositions = new Map()
        nameEntries.forEach((item, index) => { if (item.stateKey) statePositions.set(item.stateKey, [...(statePositions.get(item.stateKey) ?? []), index]) })
        nameRevision++
      }
      directoryRevision = result.directoryRevision ?? ''
      directoryDirty = false
    }).finally(() => { if (directoryFlight === flight) directoryFlight = undefined })
    directoryFlight = flight
    return flight
  }

  function warmSearchDirectory(scope = state.scope) {
    if (scope === 'files' || !state.visible || state.route.page !== 'catalog' || !directoryDirty || directoryFlight) return
    void loadSearchDirectory().catch(() => undefined)
  }

  function invalidateSearchDirectory() {
    directoryDirty = true; directorySequence++; directoryFlight = undefined
    // Handles 换代后旧图标再也对不上新条目，留着只会撑内存。
    appIcons.clear()
    if (state.visible && (state.query.trim() || state.input.length)) queueSearch(state.query, state.scope, composing)
  }

  async function runSearch(query = state.query) {
    if (state.scope === 'files') return
    if (disposed || !state.visible || composing || !query.trim() && !state.input.length) return
    const sequence = ++searchSequence, scope = state.scope, generation = state.runtimeGeneration
    searchController?.abort()
    const controller = new AbortController()
    searchController = controller
    const current = () => !disposed && state.visible && !composing && sequence === searchSequence && generation === state.runtimeGeneration && !controller.signal.aborted
    patch({ searching: true, searchError: undefined })
    try {
      await loadSearchDirectory()
      if (!current()) return
      const catalog = nativeItems
      const filter = scope === 'installed' ? 'plugin' : scope === 'app' || scope === 'plugin' || scope === 'action' ? scope : null
      const media = matchDefaultQuickMedia(catalog, state.input)
      let named: Array<DefaultQuickMatch<WorkspaceCommand>> = [], market: HomeSearchEntry[] = [], providers: WorkspaceCommand[] = []
      let namesReady = !query.trim()
      let content = new Set<string>()
      /** 本轮首屏里还没有图标的应用 handle；图标只在首屏发布之后才去取。 */
      let iconHandles: string[] = []
      const publish = () => {
        if (!current() || !namesReady) return
        const matches = scope === 'market' ? [] : query.trim()
          ? assembleDefaultQuickResults([...catalog, ...providers], normalizeSearchText(query).length <= 32 || !media.mediaPresent ? named : named.filter(item => item.prefix), filter, 60, content, media.matches, media.mediaPresent)
          : rankDefaultQuickHome(catalog, filter, 60, media.matches)
        const represented = new Set(matches.flatMap(item => item.kind === 'plugin' && item.pluginId ? [item.pluginId] : []))
        const discovery = scope === 'market' ? market : scope === 'all' ? market.filter(item => !item.pluginId || !represented.has(item.pluginId)) : []
        const items = withAppIcons([...matches, ...discovery].slice(0, 60))
        iconHandles = items.filter(item => item.kind === 'app' && !item.icon).map(item => item.handle).slice(0, 100)
        patch({ results: { items, revision: sequence, directoryRevision }, searching: false })
      }
      /*
       * 应用图标由宿主原生抽取（macOS ICNS/NSWorkspace、Windows 快捷方式、
       * Linux Icon= 主题查找），渲染层既拿不到路径也无权读文件，所以只把
       * 首屏已列出条目的 handle 递回去换位图。目录阶段不带图标是为了不让
       * 每条目录条目都背一张 96² 位图；插件图标在目录阶段已是宿主代理 URL。
       *
       * 图标是锦上添花：失败只让该条目回退首字母，不影响搜索本身可用性。
       */
      const applyIcons = async () => {
        if (!iconHandles.length || !query.trim()) return
        const result = await bridge.search({ query, scope, phase: 'enriched', ids: iconHandles })
        if (!current() || !result.items.length) return
        let changed = false
        for (const item of result.items) {
          if (!item.icon || appIcons.get(item.handle) === item.icon) continue
          appIcons.set(item.handle, item.icon)
          changed = true
        }
        if (!changed) return
        /*
         * 只就地贴图标，不重新跑 publish()：
         * publish 会按当前 named/content/providers 重算整轮，而图标到达时这些
         * 阶段可能还没结算，重发会把已出现的行暂时收掉。图标并入只改 icon 字段。
         */
        if (state.results) patch({ results: { ...state.results, items: withAppIcons(state.results.items) } })
      }
      const contentWork = scope === 'market' ? Promise.resolve() : matchDefaultQuickContent(catalog, query, controller.signal)
        .then(matches => { content = matches; publish() })
      const providerWork = query.trim() && (scope === 'all' || filter === 'plugin')
        ? bridge.search({ query, scope, phase: 'providers', queryRevision: sequence }).then(result => {
          if (!current() || result.queryRevision !== sequence) return
          providers = result.items.filter(item => item.kind === 'plugin').map(item => ({ ...item, id: item.handle, kind: 'plugin' }))
          publish()
        }).catch(() => { if (current()) patch({ searchError: message('部分动态搜索来源暂时不可用。', 'Some dynamic search sources are unavailable.') }) })
        : Promise.resolve()
      if (query.trim() && nameRows.length) {
        if (!nameClient || nameClient.disposed) nameClient = createNameSearch()
        const preferredKey = defaultQuickPreferredKey(usage, query)
        const hits = await nameClient.search(nameRows, String(nameRevision), query, scope === 'market' ? 'market' : filter,
          preferredKey ? statePositions.get(preferredKey) ?? [] : [], controller.signal)
        if (!current()) return
        for (const hit of hits) {
          const entry = nameEntries[hit.index]
          if (!entry) continue
          if (entry.kind === 'market') market.push(entry)
          else {
            const item = nativeByHandle.get(entry.handle)
            if (item) named.push(asQuickNameMatch(item, hit.prefix))
          }
        }
      }
      namesReady = true
      publish()
      await Promise.all([contentWork, providerWork, applyIcons()])
    } catch {
      if (current()) patch({ searching: false, searchError: message('搜索失败，请重试。', 'Search failed. Please retry.') })
    }
  }

  function queueSearch(query: string, scope = state.scope, paused = false) {
    const sequence = ++searchSequence
    composing = paused
    searchController?.abort()
    clearTimeout(searchTimer)
    void bridge.action({ type: 'cancelSearch', queryRevision: sequence }).catch(() => undefined)
    const requested = scope !== 'files' && Boolean(query.trim() || state.input.length)
    patch({ query, scope, results: undefined, searching: requested && !paused && state.visible, searchError: undefined })
    if (requested && !paused && state.visible) {
      warmSearchDirectory(scope)
      searchTimer = setTimeout(() => void runSearch(query), 80)
    }
  }

  async function changeInput(operation: 'read-clipboard' | 'clear', id?: string) {
    const epoch = inputEpoch
    inputReadRevision++
    pendingInputs++; patch({ inputBusy: true })
    try {
      const action = bridge.action({ type: 'searchInput', operation, ...(id ? { id } : {}) })
      if (operation === 'read-clipboard') warmSearchDirectory('all')
      const result = await action
      if (disposed || epoch !== inputEpoch) return
      if (!result.ok) throw new Error(message('粘贴内容不可用，请重试。', 'Paste context unavailable. Please retry.'))
      const revision = ++inputReadRevision
      const latest = await bridge.action({ type: 'searchInput', operation: 'list' })
      if (disposed || epoch !== inputEpoch || revision !== inputReadRevision) return
      if (!latest.ok) throw new Error(message('粘贴内容不可用，请重试。', 'Paste context unavailable. Please retry.'))
      const input = latest.input ?? []
      patch({ input })
      queueSearch(state.query, state.scope === 'files' && input.length ? 'all' : state.scope, composing)
    } catch (error) {
      if (!disposed && epoch === inputEpoch) patch({ message: error instanceof Error ? error.message : message('无法读取剪贴板。', 'Unable to read the clipboard.') })
    } finally { if (epoch === inputEpoch) { pendingInputs--; patch({ inputBusy: pendingInputs > 0 }) } }
  }

  function isStartingTab(tab: HomeTabsSnapshot['tabs'][number] | undefined) {
    return tab?.status === 'queued' || tab?.status === 'loading'
  }

  // 点击时先给出反馈。标签进入队列后由宿主状态接管，回执不会打断动画或把旧请求重新点亮。
  function syncLaunches(tabs = state.tabs) {
    const launching = new Map<string, string | null>()
    for (const tab of tabs?.tabs ?? []) {
      if (!isStartingTab(tab)) continue
      const id = toPluginId(tab.id)
      const pending = opening.get(id)
      if (pending) pending.awaitingTab = false
      launching.set(id, pending?.handle ?? state.launching.get(id) ?? null)
    }
    for (const [id, pending] of opening) {
      if (pending.awaitingTab) launching.set(id, pending.handle)
    }
    if (tabs === state.tabs && launching.size === state.launching.size
      && [...launching].every(([id, handle]) => state.launching.get(id) === handle)) return
    patch({ tabs, launching })
  }

  async function dispatchAction(request: HomeAction, pluginId?: string) {
    if (disposed) return
    const previous = state.tabs
    const tabId = pluginId && toTabId(pluginId)
    const tab = tabId ? previous?.tabs.find(item => item.id === tabId) : undefined
    const ready = tab?.status === 'ready' && !tab.lazy && !tab.crashed
    // 已在排队的标签允许直接切到前台。普通打开、唤醒和搜索命令按插件去重。
    const id = request.type === 'tabActivate' && isStartingTab(tab) ? undefined : pluginId
    if (id) {
      if (opening.has(id)) return
      const handle = request.type === 'activateSearchResult' ? request.handle : null
      opening.set(id, { handle, awaitingTab: !ready })
      syncLaunches()
    }
    try {
      const result = await bridge.action(request)
      if (!result.ok) throw new Error(result.error || message('操作失败或已取消。', 'The action failed or was cancelled.'))
      // 回执先到时核对一次快照，读取期间的新通知优先。
      if (!disposed && id && opening.get(id)?.awaitingTab && state.tabs === previous) await refreshTabs()
      return result
    } catch (error) {
      throw new Error(actionMessage(error))
    } finally {
      if (id) {
        opening.delete(id)
        syncLaunches()
      }
    }
  }

  async function openSearchResult(item: HomeSearchEntry) {
    const query = state.query
    const contextRevision = inputReadRevision
    const input = item.kind === 'plugin' ? buildQuickInputSelection(state.input, { content: item.content, group: item.provider ? 'provider' : undefined }, query) : undefined
    const result = await dispatchAction({ type: 'activateSearchResult', handle: item.handle, query, ...(input ? { input } : {}) },
      item.kind === 'plugin' ? item.pluginId : undefined)
    if (!result || disposed) return
    if (result.opened) void usageSession.recordOpened({ ...result.opened, sequence: ++openedSequence, query }).catch(() => {
      patch({ message: message('已打开，但使用记录暂未保存。', 'Opened, but usage history could not be saved.') })
    })
    if (item.kind === 'plugin' && contextRevision === inputReadRevision) { inputEpoch++; inputReadRevision++; pendingInputs = 0; patch({ input: [], inputBusy: false }) }
  }

  async function readCatalog(reason: 'manual' | 'boot') {
    const sequence = ++refreshSequence
    const generation = state.runtimeGeneration
    const wasMarketLoading = state.marketLoading
    patch({ refreshing: true })
    try {
      const catalog = await bridge.refresh({ reason }).catch(error => {
        if (reason !== 'boot' || disposed || generation !== state.runtimeGeneration) throw error
        return bridge.getCatalog()
      })
      // 以宿主生成快照的版本为准，后发请求失败时仍能应用先到的有效更新。
      if (generation === state.runtimeGeneration && acceptCatalog(catalog)) invalidateSearchDirectory()
    } catch {
      if (!disposed && sequence === refreshSequence && generation === state.runtimeGeneration) {
        if (wasMarketLoading) marketResolved = true
        patch({
          message: message('刷新失败，本地目录仍可使用。', 'Refresh failed. Your local library is still available.'),
          ...(wasMarketLoading ? { marketLoading: false, marketError: true } : {})
        })
      }
    } finally {
      if (!disposed && sequence === refreshSequence) patch({ refreshing: false })
    }
  }

  function refreshCatalog(reason: 'manual' | 'boot' = 'manual'): Promise<void> {
    if (disposed) return Promise.resolve()
    const read = readCatalog(reason)
    if (reason === 'manual') return read
    // 安装结果和目录变更可能连续到达。先完成的读取也要等后续本地刷新结束，再解锁操作。
    const refresh: Promise<void> = read.then(() => {
      if (latestLocalRefresh !== refresh) return latestLocalRefresh
      latestLocalRefresh = undefined
    })
    latestLocalRefresh = refresh
    return refresh
  }

  async function action(request: HomeAction): Promise<void> {
    let pluginId: string | undefined
    if (request.type === 'openPlugin' || request.type === 'openHomeCard') pluginId = request.pluginId
    if (request.type === 'tabActivate') pluginId = toPluginId(request.tabId)
    await dispatchAction(request, pluginId)
  }

  /**
   * 窗口控制（Windows/Linux 自绘红绿灯）：把主题层的点击转成宿主认可的三种语义。
   * macOS 用系统原生按钮，不会调用这里。
   *
   * 失败必须报出来：静默 catch 会让用户点完毫无反馈、也无从判断原因
   * （宿主可能拒绝、可能首页视图被判非 active），所以把原因落到页面提示上。
   */
  async function windowControl(control: WindowControl): Promise<void> {
    try { await action({ type: 'window', control }) }
    catch (error) {
      patch({ message: error instanceof Error ? error.message : message('窗口操作失败。', 'Window action failed.') })
    }
  }

  async function navigate(route: WorkspaceRoute): Promise<void> {
    try { await action({ type: 'navigate', route }) }
    catch (error) { patch({ message: error instanceof Error ? error.message : message('无法打开页面。', 'Unable to open this page.') }) }
  }

  /** 在当前目录表面切换本地筛选，保留背景、标题和滚动容器，不向宿主发起重新导航。 */
  function setBasePage(page: 'catalog' | 'installed'): void {
    if (disposed || state.basePage === page) return
    patch({ basePage: page, scope: page === 'installed' ? 'all' : 'market' })
  }

  /** 确认框、入队回执和各安装任务分别占用插件，旧任务结束不能解锁另一个请求。 */
  function syncPluginBusy(pluginId: string) {
    const pending = managingPlugins.has(pluginId) || Array.from(installJobs.values()).includes(pluginId)
    if (disposed || state.busy.has(pluginId) === pending) return
    const busy = new Set(state.busy)
    if (pending) busy.add(pluginId)
    else busy.delete(pluginId)
    patch(pending ? { busy, message: undefined } : { busy })
  }

  async function manage(request: HomeAction, pluginId: string): Promise<void> {
    if (disposed || state.busy.has(pluginId)) return
    managingPlugins.add(pluginId)
    syncPluginBusy(pluginId)
    try {
      if (request.type === 'installPlugin' || request.type === 'updatePlugin') {
        enqueueing++
        try {
          const result = await bridge.action(request)
          if (!result.ok) throw new Error(result.error || message('安装失败，请重试。', 'Installation failed. Please retry.'))
          if (disposed) return
          if (result.job) {
            const refresh = completedJobs.get(result.job.id)
            if (refresh) { await refresh; return }
            installJobs.set(result.job.id, pluginId)
            return
          }
        } finally {
          if (--enqueueing === 0) completedJobs.clear()
        }
      } else await action(request)
      await refreshCatalog('boot')
    } catch (error) {
      // 其他窗口可能已安装新版，宿主拒绝过期更新时也要重读当前目录。
      if (request.type === 'updatePlugin' && !(error instanceof Error && error.message === 'cancelled')) await refreshCatalog('boot')
      throw new Error(actionMessage(error))
    } finally {
      managingPlugins.delete(pluginId)
      syncPluginBusy(pluginId)
    }
  }

  /**
   * 提交安装来源。宿主接受后任务进入安装队列，进度与日志由宿主安装浮层呈现，这里不等待安装完成。
   * 返回 undefined 表示已入队；返回 'cancelled' 表示用户关闭了宿主选择器；其余返回值是需要展示给
   * 用户修正的拒绝原因（地址格式、路径不合法、首页表面未激活等）。本方法不向调用方抛错：
   * 对话框据此把原因就地显示，而不是让提交静默失败。
   */
  async function installSource(kind: HomeInstallSourceKind, source?: string): Promise<string | undefined> {
    if (disposed) return message('工作区已关闭。', 'The workspace is closed.')
    let result: HomeActionResponse
    try {
      result = await bridge.action({ type: 'installSource', kind, ...(source ? { source } : {}) })
    } catch (error) {
      return actionMessage(error)
    }
    if (!result.ok) return actionMessage(new Error(result.error || message('操作失败或已取消。', 'The action failed or was cancelled.')))
    // 已入队：目录稍后会随宿主的 plugins-changed 刷新，这里先清掉上一条提示避免与浮层结果并排。
    patch({ message: undefined })
    return undefined
  }

  async function navigateWorkspace(command: Extract<HomeCommand, { type: 'navigate' }>) {
    // 拒绝旧代次和过期外观；连续导航中只有最后一次绘制返回当前路由的 ACK。
    if (!Number.isSafeInteger(command.generation) || !Number.isFinite(command.revision) ||
      state.runtimeGeneration && command.generation !== state.runtimeGeneration ||
      command.revision < (state.appearance?.appearance.revision ?? 0)) return
    const sequence = ++navigationSequence
    detailSequence++
    cancelReadme()
    const route = command.route
    if (route.page === 'catalog') queueSearch(state.query)
    patch({ route, runtimeGeneration: command.generation, detail: null, detailReadme: undefined })
    try {
      if (route.page === 'detail' && !await showDetail(route.pluginId)) throw new Error('Workspace detail unavailable')
      await afterPaint()
      if (disposed || sequence !== navigationSequence || command.generation !== state.runtimeGeneration) return
      confirmedRoute = route
      await bridge.ackNavigation({ requestId: command.requestId, generation: command.generation, ok: true })
    } catch {
      if (!disposed && sequence === navigationSequence && command.generation === state.runtimeGeneration) {
        await bridge.ackNavigation({ requestId: command.requestId, generation: command.generation, ok: false }).catch(() => undefined)
        // 路由在上面已经切过去，拒绝后要回到宿主仍认定为当前的页面，否则两边各说各话。
        // 期间若有更新的导航，sequence 已变，这里不动它的画面。
        if (!disposed && sequence === navigationSequence) {
          if (confirmedRoute.page === 'catalog') queueSearch(state.query)
          patch({ route: confirmedRoute, detail: null, detailReadme: undefined })
          if (confirmedRoute.page === 'detail') void showDetail(confirmedRoute.pluginId)
        }
      }
    }
  }

  function handleCommand(command: HomeCommand) {
    if (disposed) return
    if (command.type === 'prepareFrame') {
      if (!state.visible && command.generation === state.runtimeGeneration && command.revision === state.appearance?.appearance.revision) {
        patch({ frameRequest: ++frameSequence })
      }
      return
    }
    if (command.type === 'visibility') {
      patch({ visible: command.visible, frameRequest: undefined })
      if (!command.visible) {
        if (directoryFlight) { directorySequence++; directoryFlight = undefined }
        inputEpoch++; inputReadRevision++; pendingInputs = 0
        patch({ input: [], inputBusy: false })
        queueSearch(state.query, state.scope)
      } else {
        void usageSession.refresh().catch(() => undefined)
        if (state.query.trim() || state.input.length) queueSearch(state.query, state.scope)
      }
      return
    }
    if (bootstrapping) {
      // 下载进度只留同一任务的最新状态，避免连续进度挤掉完成通知，导致首页一直显示处理中。
      const previous = command.type === 'install' && command.jobId
        ? pendingCommands.findIndex(item => item.type === 'install' && item.jobId === command.jobId) : -1
      if (previous >= 0) pendingCommands[previous] = command
      else if (pendingCommands.length < 32) pendingCommands.push(command)
      return
    }
    if (command.type === 'searchDirectoryChanged') { invalidateSearchDirectory(); return }
    if (command.type === 'navigate') { void navigateWorkspace(command); return }
    if (command.type === 'openMarket') {
      if (!Number.isSafeInteger(command.generation) || !Number.isFinite(command.revision) ||
        state.runtimeGeneration && command.generation !== state.runtimeGeneration ||
        command.revision < (state.appearance?.appearance.revision ?? 0)) return
      navigationSequence++
      detailSequence++
      cancelReadme()
      queueSearch('', 'market')
      patch({ basePage: 'catalog', route: command.pluginId ? { page: 'detail', pluginId: command.pluginId } : { page: 'catalog' },
        runtimeGeneration: command.generation, detail: null, detailReadme: undefined })
      if (command.pluginId) void showDetail(command.pluginId)
    } else if (command.type === 'refresh') void refreshCatalog(command.reason)
    else if (command.type === 'settingsChanged') {
      const sequence = ++configSequence
      void bridge.getConfig().then(config => {
        if (disposed || sequence !== configSequence) return
        const filesChanged = Boolean(config.fileSearchEnabled) !== Boolean(state.config?.fileSearchEnabled)
        patch({ config }); callbacks.applyConfig?.(config)
        if (filesChanged && state.scope === 'all' && state.query.trim()) queueSearch(state.query, state.scope, composing)
      }).catch(() => undefined)
    } else if (command.type === 'install') {
      const pluginId = (command.jobId && installJobs.get(command.jobId)) || command.pluginId
      const jobId = command.jobId || pluginId
      if (pluginId && jobId && !installJobs.has(jobId)) {
        installJobs.set(jobId, pluginId)
        syncPluginBusy(pluginId)
      }
      if (command.status === 'queued' || command.status === 'progress') return
      // 目录更新前仍显示处理中，避免在已完成的旧卡片上重复安装。
      const refresh = refreshCatalog('boot')
      if (command.jobId && enqueueing) completedJobs.set(command.jobId, refresh)
      if (pluginId && jobId) void refresh.finally(() => {
        installJobs.delete(jobId)
        syncPluginBusy(pluginId)
      })
      if (command.status === 'error') patch({ message: pluginErrorMessage(command.error, message('安装失败，请重试。', 'Installation failed. Please retry.')) })
    }
  }

  async function start() {
    offAppearance = bridge.onAppearance(acceptAppearance)
    offCommand = bridge.onCommand(handleCommand)
    offTabs = bridge.onTabs(syncLaunches)
    // 主进程在 ready 时推送最新标签，随后再主动核对一次。启动无需等待首次空投影。
    const [appearance, config, catalog] = await Promise.allSettled([
      bridge.getAppearance(), bridge.getConfig(), bridge.getCatalog()
    ])
    if (disposed) return
    if (appearance.status === 'fulfilled') acceptAppearance(appearance.value)
    if (config.status === 'fulfilled') { patch({ config: config.value }); callbacks.applyConfig?.(config.value) }
    if (catalog.status === 'fulfilled') acceptCatalog(catalog.value)
    else { marketResolved = true; patch({ marketLoading: false, marketError: true }) }
    void usageSession.initialize().catch(() => undefined)
    patch({ loading: false })
    if (!state.appearance) throw new Error(message('外观服务暂时不可用，请从宿主重试。', 'Appearance is unavailable. Retry from the host.'))
    if (config.status === 'rejected') patch({ message: message('部分数据读取失败，可刷新重试。', 'Some data failed to load. Refresh to retry.') })
    bootstrapping = false
    pendingCommands.splice(0).forEach(handleCommand)
    await afterPaint()
    if (!disposed) await bridge.ready({ revision: state.appearance.appearance.revision, workspaceVersion: 1, routes: ['catalog', 'detail'] })
    // 如启动期间的标签事件尚未送达，以主进程的当前快照补齐。
    if (!disposed) void refreshTabs()
  }

  async function refreshTabs() {
    const previous = state.tabs
    const tabs = await bridge.getTabs().catch(() => undefined)
    if (!disposed && tabs && previous === state.tabs) syncLaunches(tabs)
  }

  function dispose() {
    if (disposed) return
    disposed = true
    navigationSequence++; searchSequence++; detailSequence++; refreshSequence++
    clearTimeout(searchTimer)
    searchController?.abort()
    inputEpoch++; directorySequence++
    nameClient?.dispose(); usageSession.dispose()
    // 页面销毁及重载时由主进程收回搜索句柄，旧页面不再往已撤销的通道发消息。
    cancelReadme()
    pendingCommands.length = 0
    installJobs.clear(); completedJobs.clear(); managingPlugins.clear()
    offAppearance?.(); offCommand?.(); offTabs?.(); listeners.clear()
  }

  /**
   * 请求宿主展开安装管理面板。首页只发展开意图，面板与安装历史由宿主持有；
   * 旧桥没有该入口时保持无操作，不把按钮变成报错。
   */
  function openInstallPanel(): void {
    if (disposed) return
    try { bridge.openInstallPanel?.() } catch { /* 旧桥缺少入口时静默忽略 */ }
  }

  return {
    getState: () => state,
    searchFiles: callbacks.searchFiles,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
    start, dispose, showDetail, queueSearch, runSearch, refreshCatalog, action, navigate, manage, installSource, setBasePage, openSearchResult,
    windowControl, openInstallPanel, warmSearchDirectory,
    pasteInput: () => changeInput('read-clipboard'), clearInput: (id?: string) => changeInput('clear', id),
    dismissMessage: () => patch({ message: undefined }),
    reportError: (error: unknown) => {
      // 切到插件后，上一页未完成的点击回执不应在下次返回首页时变成错误横幅。
      if (state.visible && !(error instanceof Error && error.message === 'cancelled')) patch({ message: actionMessage(error) })
    },
  }
}

export type DefaultWorkspaceController = ReturnType<typeof createDefaultWorkspaceController>
