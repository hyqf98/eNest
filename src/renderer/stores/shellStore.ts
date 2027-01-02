// 壳 store 持有视图和标签的本地投影，安置与可见性由原生回执确认；按 revision 丢弃过期标签事件。
import type { DevPluginLoadOptions } from '@shared/types/plugin/development'
/**
 * shellStore — 壳子全局状态（zustand）
 * 管理视图切换、插件列表、Tab 生命周期、搜索/筛选条件、插件就绪/错误与开发者日志。
 * 异步动作通过 shellApi 与 main/preload 交互；Toast 经 toastStore 推送。
 * Tab 会话由主进程统一持久化，启动时 hydrateSessionTabs 恢复
 * （惰性：仅上次 active 插件真正孵化，其余 Tab 以占位条目进入列表，点击时再 openPlugin）。
 * 崩溃态：plugin-error 事件标记 tab.crashed，Tab 按钮显示重试样式，点击重新 openPlugin。
 * 依赖：shellApi、toastStore。
 */
import { create } from 'zustand'
import type { OrbRailProjection } from '@shared/types/ipc/orbRail'
import type { PluginTabStatus } from '@shared/types/ipc/shellEvents'
import type { PluginSummary } from '@shared/types/plugin/market'
import type { PluginTab, ShellView } from '@shared/types/plugin/tabs'
import type { TabStyle } from '@shared/types/appearanceRegistration'
import { PLUGIN_CATEGORY_COLOR_DEFAULT } from '@shared/plugin/marketPresentation'
import { pluginErrorMessage } from '@shared/plugin/pluginErrorMessage'
import { t } from '@renderer/i18n'
import { shellApi } from '@renderer/services/shellApi'
import { toastStore } from '@renderer/features/notification/useToast'

/** 仅用于设置页内的隔离主题标签，与宿主的「主题」配置页分开。 */
export const THEME_SETTINGS_TAB = 'theme-page'

let nativeChromeSyncEnabled = false

/** 将当前 Tab 状态推送到主进程，供左侧悬浮窗渲染 */
function pushOrbState(state: OrbRailProjection, force = false, selectionOnly = false): void {
  if (!nativeChromeSyncEnabled && !force) return
  void shellApi.syncOrbState?.({
    view: state.view,
    tabStyle: state.tabStyle,
    chromeVisible: nativeChromeSyncEnabled,
    activeTabId: state.activeTabId,
    ...(selectionOnly ? {} : { tabs: state.tabs })
  }).catch(() => {
    if (selectionOnly) pushOrbState(useShellStore.getState())
  })
}

const closingTabs = new Set<string>()
let lastTabRevision = -1
let sessionRestore: Promise<void> | null = null
let pluginListRevision = 0
let pluginListRequest: Promise<void> | undefined
/** 市场分段：浏览全部 vs 已安装 */
export type Seg = 'browse' | 'installed'

/**
 * 壳子内 Tab 的扩展态（PluginTab 字段归 @shared/types/plugin/tabs，此处仅扩展）：
 * - lazy：惰性会话恢复的占位 Tab，渲染进程未孵化，点击时才 openPlugin
 * - crashed：插件渲染进程崩溃（且主进程不再自动重启），Tab 显示重试样式，点击重新 openPlugin
 */
export type ShellTab = PluginTab & { lazy?: boolean; crashed?: boolean; status?: PluginTabStatus }

/** 历史标签只恢复了位置，休眠和崩溃的插件都可以重新启动。 */
export function isDebugRunning(status: PluginTabStatus | undefined): boolean {
  return status === 'queued' || status === 'loading' || status === 'ready'
}

/** 交接等待含取帧、绘制确认及动画；正常由原生显示回执结束，仅异常时走超时。 */
export const SETTINGS_EXIT_HOLD_MS = 1800
let settingsExitTimer: ReturnType<typeof setTimeout> | undefined

/** 离开设置页时进入退场态，与 view 的变化合并成同一次状态更新；返回是否处于退场。 */
function settingsExitTo(next: ShellView): boolean {
  const current = useShellStore.getState()
  if (current.homeFailure) return false
  if (next === 'home' && current.view === 'home' && current.settingsLeaving) return true
  clearTimeout(settingsExitTimer)
  settingsExitTimer = undefined
  const fromSettings = current.view === 'settings'
  // 只为「设置 → 首页」做退场：切到插件由原生视图接管，没有可交接的下方画面。
  if (next !== 'home' || !fromSettings) return false
  settingsExitTimer = setTimeout(() => {
    const store = useShellStore.getState()
    if (store.settingsLeaving && store.view === 'home') store.applyView('settings')
  }, SETTINGS_EXIT_HOLD_MS)
  return true
}

interface ShellState {
  view: ShellView
  /** 仅本次运行的故障信息。首页失效后由可信壳提供已安装插件入口。 */
  homeFailure?: { message: string; reloadShell: boolean }
  tabs: ShellTab[]
  debugStatuses: ReadonlyMap<string, PluginTabStatus>
  debugStarts: ReadonlySet<string>
  debugBatch: { done: number; total: number } | null
  activeTabId: string | null
  plugins: PluginSummary[]
  query: string
  category: string
  seg: Seg
  settingsTab: string
  shortcutPluginFilter: string | null
  pluginReady: boolean
  pluginError: string | null
  /** Tab 呈现方式：classic 顶栏 / orb 左侧悬浮圆轨 */
  tabStyle: TabStyle
  /** classic 顶栏是否自动隐藏（指针移入标题栏才展开） */
  tabAutoHide: boolean
  /** 设置页退场过渡进行中：view 已离开设置，但设置页仍挂载到过渡结束 */
  settingsLeaving: boolean
  devLogs: { level: 'info' | 'dim' | 'warn'; text: string }[]

  setView: (view: ShellView) => void
  applyView: (view: ShellView) => void
  finishSettingsExit: () => void
  setQuery: (q: string) => void
  setCategory: (c: string) => void
  setSeg: (s: Seg) => void
  setSettingsTab: (t: string) => void
  setShortcutPluginFilter: (pluginId: string | null) => void
  setPluginError: (msg: string | null) => void
  applyTabStyle: (style: TabStyle, tabAutoHide?: boolean) => void
  setNativeChromeSyncEnabled: (enabled: boolean) => void
  /** 启动时恢复 Tab 与独立窗外壳，用户主动打开后才加载插件。 */
  hydrateSessionTabs: (savedPluginIds?: string[]) => Promise<void>
  appendLog: (level: 'info' | 'dim' | 'warn', text: string) => void

  refreshPlugins: () => Promise<void>
  openPlugin: (id: string, enter?: { code?: string; payload?: unknown }) => Promise<void>
  closeTab: (tabId: string) => Promise<void>
  activateTab: (tabId: string) => Promise<void>
  goHome: () => void
  removeTabLocal: (tabId: string) => void
  loadDevPlugin: (dirPath: string, options?: DevPluginLoadOptions) => Promise<void>
  startDebugPlugins: (pluginIds: string[], mode?: 'single' | 'batch') => Promise<void>
  stopDebugPlugin: (pluginId: string) => Promise<void>
  removeDevPlugin: (pluginId: string) => Promise<void>
  reloadActivePlugin: () => Promise<void>
  openDevToolsActive: () => Promise<void>
}

/** 关闭 Tab 后优先选右侧邻居，否则左侧；非激活 Tab 关闭时保持原 active */
function pickNextTab(tabs: ShellTab[], closedId: string, activeTabId: string | null): string | null {
  if (activeTabId !== closedId) return activeTabId
  const i = tabs.findIndex((t) => t.id === closedId)
  const next = tabs[i + 1] ?? tabs[i - 1] ?? null
  return next?.id ?? null
}

/** 壳子全局 store：视图、Tab、插件市场筛选与插件宿主就绪状态 */
export const useShellStore = create<ShellState>((set, get) => ({
  view: 'home',
  tabs: [],
  debugStatuses: new Map(),
  debugStarts: new Set(),
  debugBatch: null,
  activeTabId: null,
  plugins: [],
  query: '',
  category: '全部',
  seg: 'browse',
  settingsTab: 'general',
  shortcutPluginFilter: null,
  pluginReady: false,
  pluginError: null,
  tabStyle: 'classic',
  tabAutoHide: false,
  settingsLeaving: false,
  devLogs: [
    { level: 'dim', text: '[enest] shell ready' },
    { level: 'info', text: '[host] renderer boot' },
  ],

  setView: (view) => {
    // 设置由原生壳渲染层独占：隐藏 Workspace 表面与插件，不再导航 Workspace 设置路由。
    if (view === 'plugin') void shellApi.setHomeVisible?.(false).catch(() => undefined)
    if (view === 'settings' || (view === 'home' && get().homeFailure)) void shellApi.hidePlugins?.().catch(() => undefined)
    if (view === 'home' && !get().homeFailure) void shellApi.navigateWorkspace?.({ page: 'catalog' }).catch(() => undefined)
    set({ view, settingsLeaving: settingsExitTo(view) })
    pushOrbState(get())
  },
  // Main already controls native visibility/navigation; replaying the request would loop.
  applyView: (view) => { set({ view, settingsLeaving: settingsExitTo(view) }); pushOrbState(get()) },
  finishSettingsExit: () => {
    clearTimeout(settingsExitTimer)
    settingsExitTimer = undefined
    set({ settingsLeaving: false })
  },
  setQuery: (query) => set({ query }),
  setCategory: (category) => set({ category }),
  setSeg: (seg) => set({ seg }),
  setSettingsTab: (settingsTab) => set({ settingsTab }),
  setShortcutPluginFilter: (shortcutPluginFilter) => set({ shortcutPluginFilter }),
  setPluginError: (msg) => set({ pluginError: msg }),

  applyTabStyle: (style, tabAutoHide) => {
    set({ tabStyle: style, ...(tabAutoHide === undefined ? {} : { tabAutoHide }) })
    document.documentElement.dataset.tabStyle = style
    // overlay 模式：插件全宽 inset=0；悬浮窗由主进程显示/隐藏
    void shellApi.setPluginInset?.(0).catch(() => undefined)
    pushOrbState(get())
  },

  // Hiding must reach main as well: native rail views sit above any DOM launch screen.
  setNativeChromeSyncEnabled: (enabled) => {
    nativeChromeSyncEnabled = enabled
    pushOrbState(get(), true)
  },

  /**
   * 主进程按会话历史恢复逻辑 Tab 和独立窗外壳。包括上次激活的插件，
   * 全部等待用户主动打开才创建内容 WebContents，避免多插件启动风暴。
   * 复用启动时已读取的会话配置，与首页预热及 Splash 并行。
   */
  hydrateSessionTabs: (savedPluginIds) => {
    if (sessionRestore) return sessionRestore
    sessionRestore = (async () => {
      try {
        const ids = savedPluginIds ?? (await shellApi.getSettings()).general?.sessionTabs?.map(tab => tab.pluginId).filter(Boolean) ?? []
        if (get().plugins.length === 0) await get().refreshPlugins()
        // 主进程验证窗口归属；恢复仅创建必要的轻量标题栏，不加载插件。
        await shellApi.restoreTabs(ids)
      } catch (error) {
        get().appendLog('warn', `[host] session restore failed: ${String(error)}`)
      }
    })()
    return sessionRestore
  },

  // 内存里的 200 条保留给现有调用方；同时上报到统一日志，否则界面层自己的记录（打开/关闭插件、
  // 加载失败等）在旧卡片去掉后就无处可看。旧级别的 dim 在统一日志里对应 debug。
  appendLog: (level, text) => {
    set((s) => ({ devLogs: [...s.devLogs, { level, text }].slice(-200) }))
    try { shellApi.writeShellLog?.(level === 'dim' ? 'debug' : level, text) } catch { /* 上报失败不影响界面 */ }
  },

  refreshPlugins: () => {
    // 合并同一批通知。请求期间若登记、端口或目录有变化，丢弃旧回包并读取最新状态。
    pluginListRevision++
    pluginListRequest ??= Promise.resolve().then(async () => {
      try {
        let revision: number
        do {
          revision = pluginListRevision
          const plugins = await shellApi.getPlugins()
          if (revision === pluginListRevision) set({ plugins })
        } while (revision !== pluginListRevision)
      } finally { pluginListRequest = undefined }
    })
    return pluginListRequest
  },

  openPlugin: async (id, enter) => {
    const plugin = get().plugins.find((item) => item.id === id)
    if (!plugin) return
    try {
      await shellApi.openPlugin(id, enter)
      if (!plugin.installed) {
        await get().refreshPlugins()
        toastStore.getState().push(`已安装「${plugin.name}」`)
      }
      // Tab、active 和 ready 均由宿主快照推进，IPC 返回不代表页面加载完成。
      get().appendLog('info', `[host] open ${id}`)
    } catch (error) {
      toastStore.getState().push(`「${plugin.name}」启动失败：${pluginErrorMessage(error, '请重新打开插件。')}`, 'error')
    }
  },

  closeTab: async (tabId) => {
    const gone = get().tabs.find((tab) => tab.id === tabId)
    if (!gone || closingTabs.has(tabId)) return
    closingTabs.add(tabId)
    // 由宿主先摘除并发布快照；IPC 拒绝时保留原 Tab，迟到的回包也不覆盖新实例。
    try {
      await shellApi.closePlugin(tabId)
      get().appendLog('info', `[host] close ${gone.pluginId}`)
    } catch (error) {
      toastStore.getState().push(pluginErrorMessage(error, '关闭插件失败，请稍后重试。'), 'error')
    } finally {
      closingTabs.delete(tabId)
    }
  },

  activateTab: async (tabId) => {
    if (!get().tabs.some((tab) => tab.id === tabId) || closingTabs.has(tabId)) return
    try {
      // 宿主负责 lazy/crashed/hibernated 的唤醒，所有入口共用同一流程。
      await shellApi.activatePlugin(tabId)
    } catch (error) {
      toastStore.getState().push(pluginErrorMessage(error, '切换插件失败，请重新打开插件。'), 'error')
    }
  },

  goHome: () => {
    set({ pluginReady: false, pluginError: null })
    get().setView('home')
  },

  removeTabLocal: (tabId) => {
    const { tabs, activeTabId, view, debugStatuses } = get()
    const removed = tabs.find(tab => tab.id === tabId)
    if (!removed) return
    const remaining = tabs.filter((t) => t.id !== tabId)
    const nextId = pickNextTab(tabs, tabId, activeTabId)
    const statuses = new Map(debugStatuses)
    statuses.delete(removed.pluginId)
    set({
      tabs: remaining,
      debugStatuses: statuses,
      activeTabId: nextId,
      view: view === 'plugin' ? (nextId ? 'plugin' : 'home') : view,
      pluginReady: remaining.find((tab) => tab.id === nextId)?.status === 'ready',
      pluginError: nextId === activeTabId ? get().pluginError : null,
    })
    pushOrbState(get())
    // 卸载 / 主进程关 Tab 也会走到这里，保证 sessionTabs 同步移除
  },

  loadDevPlugin: async (dirPath, options) => {
    try {
      // 空路径打开系统目录选择器。加载只做登记，不替用户打开插件：
      // 留在开发者页由用户自己点「启动调试」，避免刚选完目录就被拉走。
      const plugin = await shellApi.loadDevPlugin(dirPath.trim(), options)
      // 加载成功不弹提示：插件会立刻出现在开发者列表里，列表本身就是回执。
      get().appendLog('info', `[dev] loaded ${plugin.id} from ${plugin.rootPath ?? dirPath}`)
      await get().refreshPlugins()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg === 'cancelled') {
        get().appendLog('info', '[dev] load cancelled')
        return
      }
      get().appendLog('warn', `[dev] load failed: ${msg}`)
      toastStore.getState().push(pluginErrorMessage(e, '加载本地插件失败，请查看开发日志。'), 'error')
    }
  },

  /** 先登记整批请求，重复点击和切换设置页不会重复启动。实际轮到时再核对源码和运行状态。 */
  startDebugPlugins: async (pluginIds, mode = 'single') => {
    const { plugins, debugStatuses, debugStarts, debugBatch } = get()
    const batch = mode === 'batch'
    if (batch && debugBatch) return
    const requested = new Set(pluginIds)
    const targets = plugins.filter(p => requested.has(p.id) && p.dev && p.enabled !== false
      && !debugStarts.has(p.id) && !isDebugRunning(debugStatuses.get(p.id)))
    const total = targets.length
    if (!total) return
    const queued = new Set(debugStarts)
    for (const plugin of targets) queued.add(plugin.id)
    let done = 0
    set({ debugStarts: queued, debugBatch: batch ? { done, total } : debugBatch })

    let started = 0
    const failures: string[] = []
    await Promise.all(targets.map(async ({ id, name }) => {
      try {
        // 由主进程统一排队，优先级随原生标签点击变化。停止或移除只结束等待，不计为成功。
        const result = await shellApi.openPlugin(id, undefined, 'debug')
        if (result === 'cancelled' || (result === undefined && get().debugStatuses.get(id) !== 'ready')) return
        started++
        get().appendLog('info', `[dev] debug start ${id}`)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        get().appendLog('warn', `[dev] ${name} (${id}) debug start failed: ${message}`)
        failures.push(total === 1 ? pluginErrorMessage(error, '请查看开发日志。') : name)
      } finally {
        const remaining = new Set(get().debugStarts)
        remaining.delete(id)
        const update: Partial<ShellState> = { debugStarts: remaining }
        if (batch) {
          done++
          update.debugBatch = done === total ? null : { done, total }
        }
        set(update)
      }
    }))
    if (failures.length) {
      const message = total === 1 ? t('devConsole.startFailed', { message: failures[0] })
        : t('devConsole.batchFailed', { started, failed: failures.length, names: failures.join('、') })
      toastStore.getState().push(message, 'error')
    } else if (started) {
      toastStore.getState().push(t('devConsole.started', { count: started }), 'success')
    }
  },

  /** 开发调试：停止（关闭插件 View） */
  stopDebugPlugin: async (pluginId) => {
    try {
      const tabId = `t-${pluginId}`
      await shellApi.closePlugin(tabId)
      get().appendLog('info', `[dev] debug stop ${pluginId}`)
      toastStore.getState().push('调试已停止')
    } catch (e) {
      toastStore.getState().push(pluginErrorMessage(e, '停止调试失败，请重试。'), 'error')
    }
  },

  /** 开发态卸载：主进程释放视图/开发服务/监听/后台/定时/路由并移出注册表（不删源码与插件数据） */
  removeDevPlugin: async (pluginId) => {
    try {
      await shellApi.forgetDevPlugin(pluginId)
      await get().refreshPlugins()
      get().appendLog('info', `[dev] removed ${pluginId}`)
      toastStore.getState().push('已从开发列表移除', 'success')
    } catch (e) {
      toastStore.getState().push(pluginErrorMessage(e, '移除开发插件失败，请重试。'), 'error')
    }
  },

  reloadActivePlugin: async () => {
    const { activeTabId, tabs } = get()
    const tab = tabs.find((t) => t.id === activeTabId)
    if (!tab) {
      toastStore.getState().push('没有打开的插件可重载')
      return
    }
    await shellApi.reloadPlugin(tab.pluginId)
    get().appendLog('info', `[host] reload ${tab.pluginId}`)
    toastStore.getState().push('已请求重载插件')
  },

  openDevToolsActive: async () => {
    const { activeTabId, tabs } = get()
    const tab = tabs.find((t) => t.id === activeTabId)
    const id = tab?.pluginId
    if (!id) {
      toastStore.getState().push('请先打开一个插件')
      return
    }
    await shellApi.openDevTools(id)
    toastStore.getState().push('已打开 DevTools')
  },
}))

/** 增量只应用在相邻版本的完整列表上。壳重载或漏收消息后用空恢复请求重取当前列表。 */
let refreshingTabs = false
const unsubscribeTabEvents = shellApi.onEvent((payload) => {
  if (payload.type === 'dev-runtime-changed') {
    pluginListRevision++
    const { pluginId, sourcePath, devUrl, devKind, devCommand } = payload
    const plugins = useShellStore.getState().plugins
    const index = plugins.findIndex(item => item.dev && item.id === pluginId && item.sourcePath === sourcePath)
    if (index < 0) return
    const updated = plugins.slice()
    updated[index] = { ...plugins[index], devUrl, devKind, devCommand }
    useShellStore.setState({ plugins: updated })
    return
  }
  if (payload.type === 'plugin-active') {
    if (payload.revision === undefined || payload.revision <= lastTabRevision) return
    const store = useShellStore.getState()
    const active = store.tabs.find(tab => tab.id === payload.tabId)
    if (payload.revision !== lastTabRevision + 1 || active?.status !== 'ready') {
      if (!refreshingTabs) {
        refreshingTabs = true
        void shellApi.restoreTabs([]).catch(() => undefined).finally(() => { refreshingTabs = false })
      }
      return
    }
    lastTabRevision = payload.revision
    useShellStore.setState({ activeTabId: active.id, view: 'plugin', pluginReady: true, pluginError: null,
      settingsLeaving: settingsExitTo('plugin') })
    pushOrbState(useShellStore.getState(), false, true)
    return
  }
  if (payload.type !== 'plugin-tabs' || payload.revision <= lastTabRevision) return
  lastTabRevision = payload.revision
  const store = useShellStore.getState()
  const pluginsById = new Map(store.plugins.map(plugin => [plugin.id, plugin]))
  const previousTabs = new Map(store.tabs.map(tab => [tab.id, tab]))
  // 同一份快照覆盖所有窗口，调试队列和列表按插件查询，切换窗口时不会经过空状态。
  const debugStatuses = new Map<string, PluginTabStatus>()
  for (const plugin of payload.otherDevPlugins ?? []) debugStatuses.set(plugin.pluginId, plugin.status)
  // 新一代实例可能在旧 close IPC 回包之前出现；完整快照始终胜过本地关闭占位。
  const tabs: ShellTab[] = payload.tabs.map((tab) => {
    const pluginId = tab.id.startsWith('t-') ? tab.id.slice(2) : tab.id
    debugStatuses.set(pluginId, tab.status)
    const plugin = pluginsById.get(pluginId)
    const previous = previousTabs.get(tab.id)
    const next: ShellTab = { ...tab, pluginId, color: tab.color ?? plugin?.color ?? previous?.color ?? PLUGIN_CATEGORY_COLOR_DEFAULT,
      icon: tab.icon === null ? null : tab.icon ?? plugin?.icon ?? previous?.icon,
      glyph: tab.glyph ?? plugin?.glyph ?? previous?.glyph ?? '⌥',
      lazy: tab.status === 'hibernated', crashed: tab.status === 'error' }
    if (previous && previous.title === next.title && previous.icon === next.icon && previous.glyph === next.glyph
      && previous.color === next.color && previous.badge === next.badge && previous.status === next.status) return previous
    return next
  })
  const active = tabs.find((tab) => tab.id === payload.activeTabId)
  const view = active ? 'plugin' : store.view === 'plugin' ? 'home' : store.view
  useShellStore.setState({
    tabs: tabs.length === store.tabs.length && tabs.every((tab, index) => tab === store.tabs[index]) ? store.tabs : tabs,
    debugStatuses,
    activeTabId: active?.id ?? null,
    view,
    settingsLeaving: view === store.view ? store.settingsLeaving : settingsExitTo(view),
    pluginReady: active?.status === 'ready',
    pluginError: active?.status === 'error' ? store.pluginError ?? '插件启动失败，请重试。' : null,
  })
  pushOrbState(useShellStore.getState())
})
if (import.meta.hot) import.meta.hot.dispose(unsubscribeTabEvents)
