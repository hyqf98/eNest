/** 管理 Workspace 原生视图的预热、路由确认、原子交接与故障恢复；主题页面不持有宿主窗口权限。 */
import { isDeepStrictEqual } from 'node:util'
import { WebContentsView } from 'electron'
import { IpcChannels } from '@shared/types/ipc'
import type { ResolvedAppearance } from '@shared/types/appearance'
import { DEFAULT_THEME_IDENTITY } from '@shared/theme/defaultTheme/package'
import { compositeThemeColor, parseThemeColor } from '@shared/theme/colors'
import type { HomeFailureStage, HomeRetryTarget, HomeSurfaceState } from '@shared/types/homeSurface'
import type { HomeReadyPayload, HomeTabsSnapshot } from '@shared/types/home'
import type { WorkspaceNavigationAck, WorkspacePage, WorkspaceRoute } from '@shared/types/workspace'
import { appearanceService, getAppearance } from '@main/theme/appearanceService'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { invalidatePluginFileCache } from '@main/plugin/pluginProtocol'
import { registerTrustedSurface, revokeTrustedSurface } from '@main/ipc/ipcSecurity'
import type { ShellEventPayload } from '@shared/types/ipc/shellEvents'
import { getMainWindow, getShellBounds, resolvePreload, sendShellEvent, setHomeEventSink, setShellPrepaint } from '@main/window/createShellWindow'
import { raiseOrbRailViews, buildHomeTabsSnapshot } from '@main/window/orbRailViews'
import { raiseTransientViews } from '@main/window/transientViews'
import { logInfo, logWarn } from '@main/logs/logService'
import { markStartupPhase } from '@main/logs/startupTiming'
import { parseHomeReference } from './homeSecurity'
import { isHomeBuildCurrent, resolveHomePage, type ResolvedHomePage } from './homeRegistry'
import { getHomeAppearanceSnapshot, invalidateHomeSearchHandles, suspendHomeSearch } from './homeDataService'
import { BUILT_IN_HOME_SOURCE } from './homeContract'
import { createHomeSession, disposeHomeSession, homeEntryUrl } from './homeSessionPolicy'
import { normalizeWorkspaceRoute } from './workspaceRoute'
import { HomeTransition, type FrameRequest } from './homeTransition'
import { homeFailureMessage, homeFailureStages, loadHomeDocument } from './homeLoading'

export { normalizeWorkspaceRoute } from './workspaceRoute'

export interface HomeTransaction {
  commit(): void
  rollback(): void
}

interface Runtime {
  generation: number
  buildRevision: string
  themeBuild: string
  reference: { source: string; id: string; variant: string }
  appearance: ResolvedAppearance
  sentAppearanceKey: string
  sentTabs?: HomeTabsSnapshot
  sentTabsRevision: number
  key: string
  view: WebContentsView
  readonly webContentsId: number
  ready: boolean
  failure?: Error
  reloadTimer?: ReturnType<typeof setTimeout>
  unresponsiveTimer?: ReturnType<typeof setTimeout>
  visible: boolean
  activityRevision: number
  readyWaiters: Array<() => void>
  readyRejecters: Array<(error: Error) => void>
  retired: boolean
  workspaceRoutes: Set<WorkspacePage> | null
  route: WorkspaceRoute | null
  navigation: Navigation | null
}

interface Navigation {
  requestId: string
  route: WorkspaceRoute
  promise: Promise<void>
  resolve(): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
  resend?: ReturnType<typeof setTimeout>
}

class NavigationSupersededError extends Error {}
/** 首页对一次导航明确应答「拒绝」：目标页面打不开，但首页本身仍在已确认的页面上正常工作。 */
class RouteRejectedError extends Error {}

type ContentsListener = (contents: Electron.WebContents) => void

const LOAD_TIMEOUT_MS = 8000
// Dev 首次加载需等 Vite 按需变换整个首页模块图（load 与 ready 冷缓存下都常超 8s）；打包产物本地直读不受影响。
const LOAD_TIMEOUT = process.env.ELECTRON_RENDERER_URL ? 60000 : LOAD_TIMEOUT_MS
const WORKSPACE_PAGES = new Set<WorkspacePage>(['catalog', 'detail'])

function routeKey(route: WorkspaceRoute | null): string {
  return route ? JSON.stringify(route) : ''
}

function homeInstallCommand(payload: ShellEventPayload): import('@shared/types/home').HomeEventData['command'] | null {
  const publicIdentity = (value: string | undefined): string | undefined => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,256}$/.test(value) ? value : undefined
  const publicName = (value: string): string => typeof value === 'string' && value.length <= 256 && !/[\\/\u0000-\u001f\u007f]/.test(value) ? value : '插件'
  // 首页只显示当前阶段文字；逐行日志留在宿主安装浮层，不经首页桥下发。
  const publicStep = (value: string | undefined): string | undefined => typeof value === 'string' && value.length <= 120 && !/[\u0000-\u001f\u007f]/.test(value) ? value : undefined
  if (payload.type === 'install-queue' && payload.addedJobId) {
    const job = payload.waiting.find(item => item.id === payload.addedJobId)
    if (job?.pluginId) return {
      type: 'install', status: 'queued', jobId: publicIdentity(job.id),
      pluginId: publicIdentity(job.pluginId), name: publicName(job.name)
    }
  }
  if (payload.type === 'install-progress') {
    return {
      type: 'install', jobId: publicIdentity(payload.jobId), name: publicName(payload.name), status: 'progress',
      pluginId: publicIdentity(payload.pluginId),
      progress: Number.isFinite(payload.progress) ? Math.max(0, Math.min(100, payload.progress)) : 0,
      step: publicStep(payload.step),
      error: '正在安装'
    }
  }
  if (payload.type === 'install-result') {
    if (!payload.ok && payload.error) logWarn('home', `installation failed: ${payload.error}`)
    // 下载任务已将技术诊断留在宿主安装日志，首页显示同一条处理建议。
    const detail = payload.ok ? undefined : ((payload.error ?? '').trim().slice(0, 500) || '安装失败')
    return {
      type: 'install',
      jobId: publicIdentity(payload.jobId),
      pluginId: publicIdentity(payload.pluginId),
      name: publicName(payload.name),
      status: payload.ok ? 'done' : 'error',
      error: detail
    }
  }
  if (payload.type === 'market-changed' || payload.type === 'market-settled'
    || payload.type === 'plugins-changed' || payload.type === 'uninstall-result') {
    return { type: 'refresh', reason: 'boot', revision: Date.now() % 2147483647 }
  }
  // General directory changes reach each current/preparing view via bindHomeContents.
  if (payload.type === 'plugin-launch-changed') return { type: 'searchDirectoryChanged' }
  // 窗口位置和会话标签由宿主独立保存。退出时这些写入也会广播，不能让即将撤销的首页再读配置。
  if (payload.type === 'settings-sections' || payload.type === 'settings-changed'
    && payload.generalKeys.some(key => key !== 'mainWindowState' && key !== 'sessionTabs' && key !== 'sessionActivePluginId')) {
    return { type: 'settingsChanged' }
  }
  return null
}

export class HomeSurfaceManager {
  private current: Runtime | null = null
  private preparing: Runtime | null = null
  private nextGeneration = 1
  private nextNavigation = 1
  private tabsRevision = 0
  private readonly devRevisions = new Map<string, number>()
  private readonly providerReloads = new Map<string, Promise<void>>()
  private desiredVisible = false
  private desiredRoute: WorkspaceRoute = { page: 'catalog' }
  private recoverySuspended = false
  private recoveryRevision = 0
  private retryFlight: Promise<void> | null = null
  private startupRegistration?: Promise<boolean>
  private readonly transition = new HomeTransition()
  private windowVisible = true
  private readonly contentsListeners = new Set<ContentsListener>()
  private readonly faultListeners = new Set<(message: string) => void>()
  private readonly presentationWaiters = new Set<() => void>()
  private state: HomeSurfaceState = { status: 'idle', generation: 0 }

  constructor(private readonly loadTimeout = LOAD_TIMEOUT) {}

  /** 内置首页可以提前加载本地模块。目录尚未完成登记时，握手超时不计入这段等待。 */
  deferStartup(registered: Promise<boolean>): void {
    this.startupRegistration = registered
    void registered.then(() => { if (this.startupRegistration === registered) this.startupRegistration = undefined })
  }

  /**
   * 首页视图的内存归属。内置默认主题和第三方主题首页都要算进来：
   * 只收第三方会让内置首页的内存落进 hostMemoryBytes 兜底，用户在设置里看不到
   * 「首页占了多少」，也就无从判断是不是首页吃掉了内存。
   *
   * 内置首页用 `BUILT_IN_HOME_SOURCE`（即 `enest.builtin`）当归属标识，与主题 source 同构，
   * 内存监控会把它当成一个不能单独关闭、只能靠切主题释放的宿主表面。
   */
  getMemoryOwners(): Array<{ pluginId: string; generation: number; wcId: number }> {
    return [this.current, this.preparing].flatMap(runtime => runtime && !runtime.view.webContents.isDestroyed()
      ? [{ pluginId: runtime.reference.source, generation: runtime.generation, wcId: runtime.view.webContents.id }] : [])
  }

  async prepare(candidate: ResolvedAppearance, mayStart: () => boolean = () => true): Promise<HomeTransaction> {
    if (!candidate || candidate.version !== 2) throw new Error('Invalid appearance candidate')
    const reference = parseHomeReference(candidate.home)
    if (!reference) throw new Error('Invalid home reference')
    const themeSource = candidate.theme.source
    const themeBuild = themeSource === BUILT_IN_HOME_SOURCE ? 'builtin' : pluginRegistry.getBuildRevision(themeSource)
    const page = await resolveHomePage(reference.source, reference.id, reference.variant)
    if (!page || !mayStart() || !isHomeBuildCurrent(themeSource, themeBuild)) throw new Error('Home page is unavailable')
    const trustedUrl = this.entryUrl(page)
    const runtimeKey = this.runtimeKey(page)
    if (
      this.current &&
      this.current.key === runtimeKey &&
      !this.current.view.webContents.isDestroyed()
    ) {
      const current = this.current
      await this.ensureDesiredRoute(current)
      let settled = false
      return {
        commit: () => {
          if (settled || this.current !== current || current.retired) return
          settled = true
          current.appearance = candidate
          current.themeBuild = themeBuild
          current.reference = reference
          this.sendAppearance(current, candidate)
          this.setRuntimeVisible(this.desiredVisible)
          this.publishRuntimeState(current)
        },
        rollback: () => { settled = true }
      }
    }

    this.closePreparing()
    const generation = this.nextGeneration++
    // 自动预热后备主题期间，恢复页仍须保留原故障原因与退出入口。
    if (!this.hasCurrent && !this.recoverySuspended) this.publishState({ status: 'loading', generation, route: { ...this.desiredRoute } })
    const view = new WebContentsView({
      webPreferences: {
        preload: resolvePreload('homePreload.js'),
        additionalArguments: page.contribution.source === BUILT_IN_HOME_SOURCE ? ['--enest-builtin-workspace'] : [],
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        /*
         * 显式声明而不是吃默认值：首页切走后只是一块隐藏视图，必须让 Chromium 把它的
         * 计时器和动画帧节流掉，否则后台会白烧 CPU 和内存。
         * 代价是隐藏期间的 requestAnimationFrame 几乎不跑，所以入场编排不能用「墙上时钟」
         * 的补间——渲染层在真正出帧后才创建补间（见 themes/default/motion/workspaceMotion.ts
         * 的 whenVisibleFrame）。两处必须一起改，单改一边会退化成「动画被吞」或「后台空转」。
         */
        backgroundThrottling: true,
        session: createHomeSession(page, generation)
      }
    })
    this.setViewBackground(view, candidate)
    const homeSession = view.webContents.session
    const runtime: Runtime = {
      generation,
      buildRevision: page.buildRevision,
      themeBuild,
      reference,
      appearance: candidate,
      sentAppearanceKey: '',
      sentTabsRevision: -1,
      key: runtimeKey,
      view,
      webContentsId: view.webContents.id,
      ready: false,
      visible: false,
      activityRevision: 0,
      retired: false,
      readyWaiters: [],
      readyRejecters: [],
      workspaceRoutes: null,
      route: null,
      navigation: null
    }
    this.preparing = runtime
    registerTrustedSurface(view.webContents, 'home', trustedUrl)
    for (const listener of [...this.contentsListeners]) {
      try { listener(view.webContents) } catch { /* Subscriber cleanup must not break surface creation. */ }
    }
    // 文档重载（Ctrl+R、开发热更新整页刷新）换了新文档，旧文档的 ready 与路由确认随之作废。
    // 不复位的话新文档的 ready 会被旧的 true 挡掉，主进程也不再补发可见性，页面停在「不可见」：
    // 首页因此停掉背景动效，屏幕上只剩窗口底色（表现为刷新后白屏，进一次设置才恢复）。
    view.webContents.on('did-start-navigation', details => {
      if (details.isSameDocument || !details.isMainFrame || runtime.retired) return
      this.resetHandshake(runtime)
    })
    view.webContents.once('render-process-gone', () => this.failRuntime(runtime, new Error('Home renderer exited')))
    view.webContents.once('preload-error', () => this.failRuntime(runtime, new Error('Home preload failed')))
    view.webContents.on('unresponsive', () => {
      if (runtime.retired || runtime.unresponsiveTimer) return
      runtime.unresponsiveTimer = setTimeout(() => this.failRuntime(runtime, new Error('Home renderer unresponsive')), 3000)
      runtime.unresponsiveTimer.unref?.()
    })
    view.webContents.on('responsive', () => {
      clearTimeout(runtime.unresponsiveTimer)
      runtime.unresponsiveTimer = undefined
    })
    view.webContents.once('destroyed', () => {
      this.failRuntime(runtime, new Error('Home view destroyed'))
      void disposeHomeSession(homeSession)
    })
    try {
      this.attachHidden(runtime)
      this.applyRuntimePolicy(runtime, trustedUrl)
      const context = `generation=${generation} source=${reference.source}`
      markStartupPhase('home-load-start', context)
      const builtinEntry = reference.source === BUILT_IN_HOME_SOURCE && !process.env.ELECTRON_RENDERER_URL ? page.entryPath : undefined
      await loadHomeDocument(view.webContents, trustedUrl, this.loadTimeout, context, builtinEntry)
      if (this.startupRegistration && !await this.startupRegistration) throw new Error('Home preparation was retired')
      await this.waitForReady(runtime)
      await this.ensureDesiredRoute(runtime)
      if (!isHomeBuildCurrent(reference.source, runtime.buildRevision) || !isHomeBuildCurrent(themeSource, themeBuild)) throw new Error('Workspace provider changed during preparation')
      if (this.preparing !== runtime) return this.retiringTransaction(runtime)
      return {
        commit: () => {
          if (this.preparing !== runtime || runtime.retired) return
          this.preparing = null
          this.retireRuntime(this.current)
          this.current = runtime
          this.setRuntimeVisible(this.desiredVisible)
          this.sendAppearance(runtime, runtime.appearance)
          this.publishRuntimeState(runtime)
          if (routeKey(runtime.route) !== routeKey(this.desiredRoute)) void this.restoreDesiredRoute(runtime)
        },
        rollback: () => { this.retireRuntime(runtime); if (this.preparing === runtime) this.preparing = null }
      }
    } catch (error) {
      const active = this.preparing === runtime
      if (active) this.preparing = null
      this.retireRuntime(runtime)
      if (active && !this.hasCurrent) this.publishState({ status: 'error', generation, message: homeFailureMessage(error), recovery: true, route: { ...this.desiredRoute } })
      throw runtime.failure ?? error
    }
  }

  private entryUrl(page: ResolvedHomePage): string {
    const dev = process.env.ELECTRON_RENDERER_URL
    return page.contribution.source === BUILT_IN_HOME_SOURCE && dev
      ? `${dev.replace(/\/$/, '')}/home.html`
      : homeEntryUrl(page)
  }

  private applyRuntimePolicy(runtime: Runtime, entry: string): void {
    const wc = runtime.view.webContents
    wc.on('will-navigate', (event, url) => {
      if (url !== entry) event.preventDefault()
    })
    wc.on('will-attach-webview', event => event.preventDefault())
  }

  private failRuntime(runtime: Runtime, error: Error): void {
    if (runtime.retired) return
    const active = runtime === this.current
    if (active) this.current = null
    if (runtime === this.preparing) this.preparing = null
    runtime.failure = error
    this.retireRuntime(runtime)
    const message = homeFailureMessage(error)
    logWarn('home', `generation=${runtime.generation} ${message}`)
    if (active) {
      this.recoverySuspended = true
      this.recoveryRevision++
    }
    if (!this.hasCurrent) this.publishState({ status: 'error', generation: runtime.generation, message, recovery: true, route: { ...this.desiredRoute } })
    if (active) for (const listener of this.faultListeners) listener(message)
  }

  reportBuiltinFailure(wcId: number, stage: HomeFailureStage): void {
    const runtime = [this.current, this.preparing].find(item => item?.webContentsId === wcId)
    if (runtime?.reference.source === BUILT_IN_HOME_SOURCE) this.failRuntime(runtime, new Error(homeFailureStages[stage]))
  }

  private runtimeKey(page: ResolvedHomePage): string {
    return JSON.stringify({
      entryPath: page.entryPath,
      rootPath: page.rootPath,
      contribution: page.contribution,
      buildRevision: page.buildRevision,
      devRevision: this.devRevisions.get(page.contribution.source) ?? 0,
    })
  }

  /** Source edits replace only this provider, with the existing ready/route transaction. */
  reloadDevSource(pluginId: string): Promise<void> {
    const plugin = pluginRegistry.get(pluginId)
    if (!plugin?.dev) return Promise.resolve()
    if (plugin.rootPath) invalidatePluginFileCache(plugin.rootPath)
    this.devRevisions.set(pluginId, (this.devRevisions.get(pluginId) ?? 0) + 1)
    return this.refreshProvider(pluginId)
  }

  refreshInstalledSource(): void {
    const current = this.current
    if (!current || this.recoverySuspended || this.preparing) return
    const source = current.appearance.theme.source
    if (source === BUILT_IN_HOME_SOURCE) return
    if (pluginRegistry.getInstalledPackage(source) && !pluginRegistry.get(source)?.dev && pluginRegistry.isEnabled(source)
      && current.themeBuild !== pluginRegistry.getBuildRevision(source)) void this.refreshProvider(source)
  }

  private refreshProvider(pluginId: string): Promise<void> {
    const running = this.providerReloads.get(pluginId)
    if (running) return running
    const revision = () => JSON.stringify([pluginRegistry.getBuildRevision(pluginId), this.devRevisions.get(pluginId) ?? 0])
    const operation = (async () => {
      let observed: string
      do {
        observed = revision()
        await pluginRegistry.waitForThemeContributions(pluginId)
        if (revision() !== observed) continue
        const current = this.current
        if (!current || current.retired || current.appearance.theme.source !== pluginId || this.recoverySuspended || this.preparing) return
        const recoveryRevision = this.recoveryRevision
        const appearance = getAppearance()
        if (appearance.theme.source !== pluginId) return
        let transaction: HomeTransaction | null = null
        try {
          transaction = await this.prepare(appearance, () => this.current === current && !this.preparing && !this.recoverySuspended
            && recoveryRevision === this.recoveryRevision && observed === revision())
          if (this.current !== current || current.retired || recoveryRevision !== this.recoveryRevision || this.recoverySuspended) {
            transaction.rollback()
            return
          }
          if (observed !== revision()) {
            transaction.rollback()
            continue
          }
          const latest = getAppearance()
          if (latest.theme.source !== appearance.theme.source || latest.theme.id !== appearance.theme.id
            || latest.home.source !== appearance.home.source || latest.home.id !== appearance.home.id
            || latest.home.variant !== appearance.home.variant) {
            transaction.rollback()
            return
          }
          transaction.commit()
          this.updateAppearance(latest)
          this.setRuntimeVisible(this.desiredVisible)
          logInfo('home', `workspace refreshed: ${pluginId}`)
        } catch (error) {
          transaction?.rollback()
          if (observed !== revision()) continue
          logWarn('home', `workspace refresh ${pluginId}: ${String(error)}`)
          if (!pluginRegistry.get(pluginId)?.dev && this.current === current && !this.preparing && !this.recoverySuspended && recoveryRevision === this.recoveryRevision) {
            this.current = null
            this.retireRuntime(current)
            this.publishState({ status: 'error', generation: current.generation, message: '更新后的工作区未能完成加载', recovery: true, route: { ...this.desiredRoute } })
            for (const listener of this.faultListeners) listener('更新后的工作区未能完成加载')
          }
        }
      } while (observed !== revision())
    })().finally(() => {
      if (this.providerReloads.get(pluginId) === operation) this.providerReloads.delete(pluginId)
    })
    this.providerReloads.set(pluginId, operation)
    return operation
  }

  /** 文档重载时保留等待方，作废旧文档的确认。预热中的视图由 prepare 继续驱动。 */
  private resetHandshake(runtime: Runtime): void {
    if (this.current !== runtime && (this.preparing !== runtime || !runtime.ready)) return
    // 路由结论随旧文档作废；未确认的导航按「被取代」收尾，等待方会在 ready 后重新发起。
    this.cancelNavigation(runtime, new NavigationSupersededError('Workspace document was reloaded'))
    invalidateHomeSearchHandles(runtime.webContentsId)
    runtime.ready = false
    runtime.route = null
    runtime.workspaceRoutes = null
    runtime.sentAppearanceKey = ''
    runtime.sentTabs = undefined
    runtime.sentTabsRevision = -1
    if (this.current !== runtime) return
    this.setRuntimeVisible(this.desiredVisible)
    clearTimeout(runtime.reloadTimer)
    runtime.reloadTimer = setTimeout(() => {
      if (this.current === runtime && !runtime.ready) this.failRuntime(runtime, new Error('Home ready handshake timed out'))
    }, this.loadTimeout)
    runtime.reloadTimer.unref?.()
  }

  handleReady(wcId: number, payload: HomeReadyPayload): void {
    const runtime = this.current?.view.webContents.id === wcId ? this.current : this.preparing?.view.webContents.id === wcId ? this.preparing : null
    if (!runtime || runtime.view.webContents.id !== wcId) return
    if (runtime.retired || payload?.revision !== runtime.appearance.revision) {
      logWarn('home', `ready revision mismatch for generation=${runtime.generation}`)
      return
    }
    if (runtime.ready) return
    if (payload.workspaceVersion !== undefined) {
      if (payload.workspaceVersion !== 1 || !Array.isArray(payload.routes) || payload.routes.length === 0 || payload.routes.length > WORKSPACE_PAGES.size || new Set(payload.routes).size !== payload.routes.length || !payload.routes.every(page => WORKSPACE_PAGES.has(page))) return
      runtime.workspaceRoutes = new Set(payload.routes)
    } else {
      // Older Home providers can still display their catalog, never host settings.
      runtime.route = { page: 'catalog' }
    }
    runtime.ready = true
    markStartupPhase('home-ready', `generation=${runtime.generation} source=${runtime.reference.source}`)
    // 首页就绪时补推最新会话，覆盖订阅生效前发生的变化。
    this.sendTabs(runtime)
    for (const resolve of runtime.readyWaiters.splice(0)) resolve()
    runtime.readyRejecters.splice(0)
    if (runtime === this.current) {
      clearTimeout(runtime.reloadTimer)
      this.setRuntimeVisible(this.desiredVisible)
      void this.restoreDesiredRoute(runtime)
    }
  }

  isContentsActive(wcId: number): boolean {
    const runtime = this.current
    return Boolean(runtime && runtime.view.webContents.id === wcId && !runtime.retired && runtime.visible
      && isHomeBuildCurrent(runtime.reference.source, runtime.buildRevision) && !runtime.navigation && routeKey(runtime.route) === routeKey(this.desiredRoute))
  }

  getContentsGeneration(wcId: number): number | null {
    const runtime = [this.current, this.preparing].find(item => item?.view.webContents.id === wcId)
    return runtime && !runtime.retired && !runtime.view.webContents.isDestroyed() && isHomeBuildCurrent(runtime.reference.source, runtime.buildRevision) ? runtime.generation : null
  }

  getContentsActivityRevision(wcId: number): number | null {
    const runtime = [this.current, this.preparing].find(item => item?.view.webContents.id === wcId)
    return runtime && !runtime.retired ? runtime.activityRevision : null
  }

  onContents(listener: ContentsListener): () => void {
    this.contentsListeners.add(listener)
    return () => { this.contentsListeners.delete(listener) }
  }

  onFault(listener: (message: string) => void): () => void {
    this.faultListeners.add(listener)
    return () => { this.faultListeners.delete(listener) }
  }

  oncePresented(listener: () => void): void {
    this.presentationWaiters.add(listener)
  }

  getState(): HomeSurfaceState { return { ...this.state, ...(this.state.route ? { route: { ...this.state.route } } : {}) } }

  private publishState(state: HomeSurfaceState): void {
    this.state = state
    sendShellEvent({ type: 'home-status', state: this.getState() })
  }

  private publishRuntimeState(runtime: Runtime): void {
    this.publishState({
      status: this.recoverySuspended ? 'error' : routeKey(runtime.route) === routeKey(this.desiredRoute) ? 'ready' : 'loading',
      generation: runtime.generation,
      recovery: this.recoverySuspended,
      message: this.recoverySuspended ? this.state.message : undefined,
      route: { ...this.desiredRoute }
    })
  }

  async navigate(input: WorkspaceRoute): Promise<void> {
    const route = normalizeWorkspaceRoute(input)
    const changedRoute = routeKey(this.desiredRoute) !== routeKey(route)
    this.desiredRoute = route
    this.recoverySuspended = false
    if (changedRoute && this.current) this.current.activityRevision++
    const runtime = this.current ?? this.preparing
    if (!runtime) {
      try { await this.retry() }
      catch (error) { this.suspendForRecovery(error); throw error }
      return
    }
    const preparingFlight = runtime === this.preparing ? this.retryFlight : null
    this.setRuntimeVisible(this.desiredVisible)
    if (runtime === this.current) this.publishRuntimeState(runtime)
    try {
      if (!runtime.ready) await this.waitForReady(runtime)
      await this.ensureDesiredRoute(runtime)
      // Startup owns the commit; appearance transactions must remain caller-owned.
      if (preparingFlight) await preparingFlight
      if (runtime === this.current) {
        this.setRuntimeVisible(this.desiredVisible)
        this.publishRuntimeState(runtime)
      }
    } catch (error) {
      if (error instanceof RouteRejectedError && runtime === this.current && !runtime.retired && runtime.route) {
        // 首页拒绝了目标页面，但它仍停在原来的已确认页面上，并且已经自己回退到那里。
        // 目标改回该页面：不进恢复态（那会把一个完好的首页整个藏起来），门禁照常打开。
        // 期间若有更新的导航改了目标，这里不动它的目标。
        if (routeKey(this.desiredRoute) === routeKey(route)) this.desiredRoute = { ...runtime.route }
        this.setRuntimeVisible(this.desiredVisible)
        this.publishRuntimeState(runtime)
      } else if (runtime === this.current && !runtime.retired) this.suspendForRecovery(error)
      throw error
    }
  }

  handleNavigationAck(wcId: number, payload: WorkspaceNavigationAck): void {
    const runtime = [this.current, this.preparing].find(item => item?.view.webContents.id === wcId)
    const pending = runtime?.navigation
    if (!runtime || runtime.retired || !pending || !payload || payload.generation !== runtime.generation || payload.requestId !== pending.requestId || typeof payload.ok !== 'boolean') return
    runtime.navigation = null
    clearTimeout(pending.timer)
    clearTimeout(pending.resend)
    if (payload.ok) {
      runtime.route = { ...pending.route }
      markStartupPhase('home-route-ack', `generation=${runtime.generation} route=${pending.route.page}`)
      pending.resolve()
    } else pending.reject(new RouteRejectedError('Workspace route was rejected'))
  }

  private async ensureDesiredRoute(runtime: Runtime): Promise<void> {
    while (!runtime.retired) {
      // 已提交的文档重载后会短暂回到未 ready：等新文档重新 ready 再确认路由，而不是把未就绪当成故障。
      if (!runtime.ready) await this.waitForReady(runtime)
      try { await this.requestNavigation(runtime, this.desiredRoute) }
      catch (error) {
        if (error instanceof NavigationSupersededError && !runtime.retired) continue
        throw error
      }
      if (routeKey(runtime.route) === routeKey(this.desiredRoute)) return
    }
    throw new Error('Workspace surface is retired')
  }

  private requestNavigation(runtime: Runtime, route: WorkspaceRoute): Promise<void> {
    if (runtime.retired || !runtime.ready) return Promise.reject(new Error('Workspace surface is not ready'))
    if (routeKey(runtime.route) === routeKey(route) && !runtime.navigation) return Promise.resolve()
    if (!runtime.workspaceRoutes?.has(route.page)) return Promise.reject(new Error('Workspace route is unavailable'))
    if (runtime.navigation && routeKey(runtime.navigation.route) === routeKey(route)) return runtime.navigation.promise
    this.cancelNavigation(runtime, new NavigationSupersededError('Workspace navigation was replaced'))
    let resolve!: () => void
    let reject!: (error: Error) => void
    const promise = new Promise<void>((accept, refuse) => { resolve = accept; reject = refuse })
    const requestId = `${runtime.generation}:${this.nextNavigation++}`
    const navigation: Navigation = {
      requestId, route: { ...route }, promise, resolve, reject,
      timer: setTimeout(() => {
        if (runtime.navigation !== navigation) return
        this.cancelNavigation(runtime, new Error('Workspace navigation timed out'))
      }, this.loadTimeout)
    }
    runtime.navigation = navigation
    if (runtime === this.current) {
      runtime.activityRevision++
      this.setRuntimeVisible(this.desiredVisible)
    }
    const send = () => {
      if (runtime.navigation !== navigation || runtime.retired) return
      try {
        this.sendCommand(runtime, { type: 'navigate', route: { ...route }, requestId, generation: runtime.generation, revision: runtime.appearance.revision })
      } catch {
        this.cancelNavigation(runtime, new Error('Home command failed'))
      }
    }
    // 首次目录命令可能在文档转换期间丢失。只对内置首页补发一次相同请求，不延长确认期限。
    if (!runtime.route && route.page === 'catalog' && runtime.reference.source === BUILT_IN_HOME_SOURCE) {
      navigation.resend = setTimeout(send, 1200)
      navigation.resend.unref?.()
    }
    send()
    return promise
  }

  private cancelNavigation(runtime: Runtime, error: Error): void {
    const navigation = runtime.navigation
    if (!navigation) return
    runtime.navigation = null
    clearTimeout(navigation.timer)
    clearTimeout(navigation.resend)
    navigation.reject(error)
  }

  private async restoreDesiredRoute(runtime: Runtime): Promise<void> {
    try {
      await this.ensureDesiredRoute(runtime)
      if (runtime !== this.current) return
      this.setRuntimeVisible(this.desiredVisible)
      this.publishRuntimeState(runtime)
    } catch (error) {
      // 重载后原目标页面打不开（例如详情对应的插件已卸载）：首页已回到目录页，目标跟过去再确认一次，
      // 不把一次「目标不可用」当成工作区故障。
      if (error instanceof RouteRejectedError && runtime === this.current && !runtime.retired) {
        this.desiredRoute = { page: 'catalog' }
        try {
          await this.ensureDesiredRoute(runtime)
          if (runtime !== this.current) return
          this.setRuntimeVisible(this.desiredVisible)
          this.publishRuntimeState(runtime)
          return
        } catch { /* 回到目录页仍被拒绝，按下面的工作区故障处理 */ }
      }
      if (runtime === this.current && !runtime.retired) this.suspendForRecovery(error)
    }
  }

  suspendForRecovery(reason?: unknown): void {
    this.recoverySuspended = true
    this.recoveryRevision++
    const message = homeFailureMessage(reason)
    logWarn('home', `workspace suspended for recovery: ${message}`)
    this.closePreparing()
    if (this.current) this.cancelNavigation(this.current, new Error('Workspace is suspended for recovery'))
    this.setRuntimeVisible(false)
    this.publishState({ status: 'error', generation: this.current?.generation ?? this.state.generation, recovery: true, route: { ...this.desiredRoute }, message })
  }

  get hasCurrent(): boolean {
    return this.current !== null && !this.current.view.webContents.isDestroyed()
  }

  get isRecoverySuspended(): boolean { return this.recoverySuspended }
  get recoveryEpoch(): number { return this.recoveryRevision }
  get isPresented(): boolean { return !!this.current?.visible && this.transition.isPresented(this.current.view) }

  /** 只有当前文档和目标路由能完成交接。隐藏或最小化时保留显示意图，由恢复窗口事件兑现。 */
  async confirmPresentation(requested: () => boolean): Promise<void> {
    const runtime = this.current
    if (!runtime || this.recoverySuspended || !this.desiredVisible) throw new Error('Workspace is unavailable')
    if (!this.windowVisible) return
    if (!runtime.ready) await this.waitForReady(runtime)
    if (runtime.navigation) await runtime.navigation.promise
    if (!requested() || runtime !== this.current || runtime.retired || !this.desiredVisible || this.recoverySuspended
      || !isHomeBuildCurrent(runtime.reference.source, runtime.buildRevision)
      || !runtime.ready || runtime.navigation || routeKey(runtime.route) !== routeKey(this.desiredRoute)) {
      throw new Error('Workspace presentation was replaced')
    }
    if (!this.windowVisible) return
    if (!runtime.visible) this.setRuntimeVisible(true)
    if (!this.isPresented) {
      if (!this.recoverySuspended) this.suspendForRecovery(new Error('Home presentation failed'))
      throw new Error('Workspace presentation failed')
    }
  }

  async prepareHandoff(requested: () => boolean): Promise<void> {
    const runtime = this.current
    if (!runtime || runtime.visible || !this.windowVisible || this.recoverySuspended || runtime.reference.source !== BUILT_IN_HOME_SOURCE) return
    if (!runtime.ready || runtime.navigation || routeKey(runtime.route) !== routeKey(this.desiredRoute)) {
      await this.ensureDesiredRoute(runtime)
      if (!requested() || runtime !== this.current || runtime.retired || this.recoverySuspended) throw new Error('Workspace presentation was replaced')
    }
    const request = this.frameRequest(true, requested)
    if (!request?.prepaint || !this.windowVisible) return
    // 部分系统无法对隐藏的视图截图。只降级过渡效果，显示时仍须通过原生层级和当前路由确认。
    if (!await this.transition.ensurePainted(request).catch(() => false) && requested()) {
      this.transition.release(request.view)
      if (this.windowVisible) logWarn('home', 'prepaint unavailable, using direct presentation')
    }
    if (!requested() || this.current !== runtime || runtime.retired || this.recoverySuspended) {
      throw new Error('Workspace presentation was replaced')
    }
  }

  async getTransitionFrame(incoming = false, requested: () => boolean = () => true): Promise<ArrayBuffer | null> {
    const request = this.frameRequest(incoming, requested)
    return request ? this.transition.capture(request) : null
  }

  /** 仅主壳可取内置首页交接帧。预画时原生视图在主壳下方，仍不授予交互资格。 */
  private frameRequest(incoming: boolean, requested: () => boolean): FrameRequest | null {
    const runtime = this.current
    if (!runtime || runtime.reference.source !== BUILT_IN_HOME_SOURCE) return null
    const contents = runtime.view.webContents
    const revision = runtime.activityRevision
    const appearance = runtime.appearance.revision
    const prepaint = incoming && !runtime.visible
    return {
      view: runtime.view, revision, appearance, tabsRevision: this.tabsRevision, prepaint, navigation: incoming ? runtime.navigation?.promise : undefined,
      prepareFrame: () => {
        this.sendTabs(runtime)
        this.sendCommand(runtime, { type: 'prepareFrame', generation: runtime.generation, revision: appearance })
      },
      available: () => requested() && runtime === this.current && runtime.activityRevision === revision
        && runtime.appearance.revision === appearance && !runtime.retired && !contents.isDestroyed() && runtime.ready
        && this.windowVisible && !this.recoverySuspended && !runtime.navigation && routeKey(runtime.route) === routeKey(this.desiredRoute)
        && isHomeBuildCurrent(runtime.reference.source, runtime.buildRevision) && (prepaint || this.isContentsActive(runtime.webContentsId)),
    }
  }

  getAppearanceForContents(wcId: number): unknown {
    const runtime = [this.current, this.preparing].find(item => item?.view.webContents.id === wcId)
    return runtime && !runtime.retired
      ? { ...getHomeAppearanceSnapshot(runtime.appearance), generation: runtime.generation }
      : null
  }

  getSearchStateOwner(wcId: number): { source: string; packId: string } | undefined {
    const runtime = [this.current, this.preparing].find(item => item?.view.webContents.id === wcId)
    if (!runtime || runtime.retired) return undefined
    return { source: runtime.reference.source, packId: runtime.reference.source === BUILT_IN_HOME_SOURCE ? 'default' : `home:${runtime.reference.id}` }
  }

  private setViewBackground(view: WebContentsView, appearance: ResolvedAppearance): void {
    const fallback = parseThemeColor(appearance.mode === 'dark' ? '#17191b' : '#f6f6f4')!
    const color = compositeThemeColor(parseThemeColor(appearance.tokens['--bg'] ?? '') ?? fallback, fallback)
    view.setBackgroundColor(`#${color.slice(0, 3).map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')}`)
  }

  private sendAppearance(runtime: Runtime, appearance: ResolvedAppearance): void {
    const wc = runtime.view.webContents
    if (runtime.retired || wc.isDestroyed()) return
    const snapshot = { ...getHomeAppearanceSnapshot(appearance), generation: runtime.generation }
    // Prepared and committed payloads can share a revision but differ in public resources.
    const key = JSON.stringify(snapshot)
    if (runtime.sentAppearanceKey === key) return
    this.setViewBackground(runtime.view, appearance)
    wc.send(IpcChannels.HomeEvent, { appearance: snapshot })
    runtime.sentAppearanceKey = key
  }

  private attachHidden(runtime: Runtime): void {
    const win = getMainWindow()
    if (!win || win.isDestroyed()) throw new Error('Main window is unavailable')
    runtime.view.setVisible(false)
    runtime.view.setBounds(this.bounds())
    win.contentView.addChildView(runtime.view)
  }

  private bounds() {
    const shell = getShellBounds()
    /*
     * 首页表面铺满整个窗口（含标题栏那一条）。
     *
     * 它是原生 WebContentsView，DOM 的 z-index 管不到它。两种做法都不行：
     *   · 让主壳标题栏浮在首页之上 —— 原生视图永远盖住 DOM，浮不上去；
     *   · 让首页顶部切掉 36px 露出标题栏 —— 那条由主壳单独绘制、与首页自己的
     *     背景动效不同源，接缝处会出现一条可见分割线。
     * 所以首页照旧铺满，窗口控件由首页自己画在左上角（见 DefaultWorkspace 的
     * WindowControls），主壳那组在首页时用 CSS 隐藏，避免两套并存。
     */
    return {
      x: 0,
      y: 0,
      width: Math.max(0, shell.width),
      height: Math.max(0, shell.height)
    }
  }

  private setRuntimeVisible(visible: boolean): void {
    const current = this.current
    if (!current) return
    const acknowledged = !current.navigation && routeKey(current.route) === routeKey(this.desiredRoute)
    // Keep the last acknowledged page painted during same-provider navigation.
    // isContentsActive still denies actions until the new route is acknowledged.
    const nextVisible = visible && this.windowVisible && current.ready && !current.retired && !this.recoverySuspended
      && (acknowledged || current.visible)
    if (!nextVisible && (!acknowledged || !current.ready || this.recoverySuspended || !this.windowVisible)) {
      this.transition.release(current.view)
    }
    if (nextVisible !== current.visible) {
      if (nextVisible) this.sendTabs(current)
      if (nextVisible && !this.transition.present(current.view)) {
        this.suspendForRecovery(new Error('Home presentation failed'))
        return
      }
      current.activityRevision++
      current.visible = nextVisible
      if (!nextVisible) {
        suspendHomeSearch(current.webContentsId)
        try { current.view.setVisible(false) } catch { /* 已销毁 */ }
        setShellPrepaint(false)
      } else if (acknowledged) {
        markStartupPhase('home-visible', `generation=${current.generation} source=${current.reference.source}`)
      }
      this.sendCommand(current, { type: 'visibility', visible: nextVisible, revision: current.appearance.revision })
    }
    if (nextVisible) {
      raiseOrbRailViews()
      raiseTransientViews()
      if (this.presentationWaiters.size && this.isContentsActive(current.webContentsId) && this.isPresented) {
        markStartupPhase('home-interactive')
        for (const listener of this.presentationWaiters) listener()
        this.presentationWaiters.clear()
      }
    }
  }

  private retireRuntime(runtime: Runtime | null): void {
    if (!runtime) return
    if (runtime.retired) return
    runtime.retired = true
    clearTimeout(runtime.reloadTimer)
    clearTimeout(runtime.unresponsiveTimer)
    this.transition.release(runtime.view)
    invalidateHomeSearchHandles(runtime.webContentsId)
    this.cancelNavigation(runtime, new Error('Workspace surface is retired'))
    this.failReadyWaiters(runtime, new Error('Home preparation was retired'))
    try { runtime.view.setVisible(false) } catch { /* already retired */ }
    try {
      const win = getMainWindow()
      if (win && !win.isDestroyed()) win.contentView.removeChildView(runtime.view)
    } catch { /* window may be closing */ }
    try {
      const wc = runtime.view.webContents
      if (wc && !wc.isDestroyed()) {
        revokeTrustedSurface(wc)
        wc.close({ waitForBeforeUnload: false })
      }
    } catch { /* teardown may race */ }
  }

  private closePreparing(): void {
    const runtime = this.preparing
    this.preparing = null
    this.retireRuntime(runtime)
  }

  private waitForReady(runtime: Runtime): Promise<void> {
    if (runtime.ready) return Promise.resolve()
    // 已提交的当前文档在重载期间同样处于未 ready：此时 preparing 为空，只认「准备中」会把每次导航都判成被取代。
    if (runtime !== this.current && this.preparing !== runtime) return Promise.reject(new Error('Home preparation was replaced'))
    return new Promise<void>((resolveReady, rejectReady) => {
      const timer = setTimeout(() => {
        runtime.readyWaiters = runtime.readyWaiters.filter(fn => fn !== resolve)
        runtime.readyRejecters = runtime.readyRejecters.filter(fn => fn !== reject)
        rejectReady(new Error('Home ready handshake timed out'))
      }, this.loadTimeout)
      const resolve = (): void => { clearTimeout(timer); resolveReady() }
      const reject = (error: Error): void => { clearTimeout(timer); rejectReady(error) }
      runtime.readyWaiters.push(resolve)
      runtime.readyRejecters.push(reject)
    })
  }

  private failReadyWaiters(runtime: Runtime | null, error: Error): void {
    if (!runtime) return
    const rejecters = runtime.readyRejecters.splice(0)
    runtime.readyWaiters.splice(0)
    for (const reject of rejecters) reject(error)
  }

  private retiringTransaction(runtime: Runtime): HomeTransaction {
    return {
      commit: () => undefined,
      rollback: () => this.retireRuntime(runtime)
    }
  }

  setVisible(visible: boolean): void {
    if (!visible && this.current) this.transition.release(this.current.view)
    this.desiredVisible = visible
    this.setRuntimeVisible(visible)
  }

  setWindowVisible(visible: boolean): void {
    this.windowVisible = visible
    this.setRuntimeVisible(this.desiredVisible)
  }

  /** Visibility/startup may prepare a missing surface, but never unlock recovery. */
  ensure(): Promise<void> {
    if (this.recoverySuspended || this.hasCurrent) return Promise.resolve()
    return this.startRetry()
  }

  retry(recover = false): Promise<void> {
    this.recoverySuspended = false
    return this.startRetry(recover)
  }

  /** 只有可信恢复页的显式操作才重建页面。失效文档的 ready 和路由不能用于本次重试。 */
  async restart(target: HomeRetryTarget): Promise<void> {
    const epoch = ++this.recoveryRevision
    this.recoverySuspended = false
    this.desiredRoute = { page: 'catalog' }
    this.closePreparing()
    this.retireRuntime(this.current)
    this.current = null
    this.retryFlight = null
    try {
      if (target === 'builtin') {
        await appearanceService.activateTheme(DEFAULT_THEME_IDENTITY, undefined, () => epoch === this.recoveryRevision)
      } else {
        await this.startRetry()
      }
      if (epoch !== this.recoveryRevision || !this.hasCurrent) throw new Error('Home preparation was replaced')
    } catch (error) {
      if (epoch === this.recoveryRevision && this.state.status !== 'error') this.suspendForRecovery(error)
      throw error
    }
  }

  private startRetry(recover = false): Promise<void> {
    if (this.retryFlight) return this.retryFlight
    const flight = this.retryRuntime(recover).finally(() => { if (flight === this.retryFlight) this.retryFlight = null })
    this.retryFlight = flight
    return flight
  }

  private async retryRuntime(recover = false): Promise<void> {
    if (recover && appearanceService.hasRecovery()) {
      await appearanceService.retryRecovery()
      return
    }
    if (!appearanceService.isActiveThemeAvailable()) {
      await appearanceService.recoverToBuiltin('当前主题已不可用')
      return
    }
    const appearance = getAppearance()
    const epoch = this.recoveryRevision
    const transaction = await this.prepare(appearance, () => epoch === this.recoveryRevision)
    if (epoch !== this.recoveryRevision) {
      transaction.rollback()
      throw new Error('Home preparation was replaced')
    }
    transaction.commit()
    this.setVisible(this.desiredVisible)
  }

  layout(): void {
    for (const runtime of [this.current, this.preparing]) {
      if (!runtime || runtime.view.webContents.isDestroyed()) continue
      try { runtime.view.setBounds(this.bounds()) } catch { /* window may be closing */ }
    }
  }

  updateAppearance(appearance: ResolvedAppearance): void {
    if (!this.current || this.current.retired || appearance.revision < this.current.appearance.revision) return
    if (appearance.home.source !== this.current.reference.source || appearance.home.id !== this.current.reference.id) return
    this.current.appearance = appearance
    this.sendAppearance(this.current, appearance)
  }

  /** 扫描结束后再确定首屏外观版本，旧的预热候选只用于设置窗口底色。 */
  refreshStartupAppearance(): void {
    const runtime = this.preparing
    if (!runtime || runtime.retired || !this.startupRegistration || runtime.reference.source !== BUILT_IN_HOME_SOURCE) return
    const appearance = getAppearance()
    if (appearance.home.source !== runtime.reference.source || appearance.home.id !== runtime.reference.id) {
      this.closePreparing()
      return
    }
    runtime.appearance = appearance
    this.setViewBackground(runtime.view, appearance)
  }

  private sendCommand(runtime: Runtime | null, command: NonNullable<import('@shared/types/home').HomeEventData['command']>): void {
    if (!runtime || runtime.view.webContents.isDestroyed()) return
    runtime.view.webContents.send(IpcChannels.HomeEvent, { command })
  }

  /** 插件加载状态等内部变化未必改变首页读到的标签，保留上次投影以免触发重复渲染。 */
  private sendTabs(runtime: Runtime): void {
    if (runtime.sentTabsRevision === this.tabsRevision || !runtime.ready || runtime.retired || runtime.view.webContents.isDestroyed()) return
    const tabs = buildHomeTabsSnapshot()
    if (!isDeepStrictEqual(runtime.sentTabs, tabs)) {
      runtime.view.webContents.send(IpcChannels.HomeEvent, { tabs })
      runtime.sentTabs = tabs
    }
    runtime.sentTabsRevision = this.tabsRevision
  }

  /**
   * 内置首页隐藏时只记版本，显示或预画前补齐。跨视图变化仍及时发送，供返回动效区分插件和设置。
   * 第三方主题始终订阅完整投影。尚未就绪的文档在 handleReady 中补发。
   */
  publishTabs(viewChanged = false): void {
    this.tabsRevision++
    for (const runtime of [this.current, this.preparing]) {
      if (!runtime?.ready || runtime.retired || runtime.view.webContents.isDestroyed()) continue
      if (!viewChanged && runtime.reference.source === BUILT_IN_HOME_SOURCE && !runtime.view.getVisible()) continue
      this.sendTabs(runtime)
    }
  }

  handleShellEvent(payload: ShellEventPayload): void {
    // 预热中的首次读取会拿到登记完成后的快照。扫描期间的变化不提前转发，也不排队重复读取。
    if (this.startupRegistration) return
    if (this.current?.visible && (
      (payload.type === 'set-view' || payload.type === 'quick-open-view') && payload.view !== 'home'
      || payload.type === 'plugin-open-settings' || payload.type === 'preview-splash'
      || payload.type === 'plugin-active' && payload.tabId
      || payload.type === 'plugin-tabs' && payload.activeTabId
    )) setShellPrepaint(true)
    const command = homeInstallCommand(payload)
    if (command) this.sendCommand(this.current, command)
    if (command?.type === 'refresh' && this.preparing !== this.current) this.sendCommand(this.preparing, command)
    // 只有带版本的激活事件独立生效。其余激活和关闭事件由紧随的完整会话统一同步。
    if (payload.type === 'plugin-tabs' || payload.type === 'plugin-active' && payload.revision !== undefined
      || payload.type === 'plugin-title' || payload.type === 'plugin-icon'
      || payload.type === 'plugin-badge') {
      this.publishTabs()
    }
    if (payload.type === 'plugins-changed' || payload.type === 'theme-packs-changed') {
      if (!appearanceService.isActiveThemeAvailable()) {
        for (const listener of this.faultListeners) listener('当前主题已不可用')
      }
      const current = this.current
      this.refreshInstalledSource()
      if (current && this.providerReloads.has(current.appearance.theme.source) && appearanceService.isActiveThemeAvailable()) return
      if (current) void resolveHomePage(current.reference.source, current.reference.id, current.reference.variant).then(page => {
        if (page || this.current !== current || current.retired) return
        this.current = null
        this.retireRuntime(current)
        this.publishState({ status: 'error', generation: current.generation, message: '配套工作区已不可用', recovery: true, route: { ...this.desiredRoute } })
        for (const listener of this.faultListeners) listener('配套首页已不可用')
      }).catch(error => logWarn('home', `provider revalidation failed: ${String(error)}`))
    }
  }

  destroy(): void {
    this.presentationWaiters.clear()
    this.recoveryRevision++
    this.retryFlight = null
    this.closePreparing()
    this.retireRuntime(this.current)
    this.current = null
    this.desiredVisible = false
    this.desiredRoute = { page: 'catalog' }
    this.recoverySuspended = false
    this.state = { status: 'idle', generation: this.nextGeneration }
  }
}

export const homeSurfaceManager = new HomeSurfaceManager()
// 与 createShellWindow 成环（经 appearanceService 等路径），微任务注册避开环内
// 模块体顺序不确定导致的 TDZ。
queueMicrotask(() => {
  setHomeEventSink(payload => homeSurfaceManager.handleShellEvent(payload))
  pluginRegistry.onInstalledChanged(() => homeSurfaceManager.refreshInstalledSource())
})
function usingBuiltinTheme(): boolean {
  const { theme } = getAppearance()
  return theme.source === DEFAULT_THEME_IDENTITY.source && theme.id === DEFAULT_THEME_IDENTITY.id && appearanceService.isActiveThemeAvailable()
}
appearanceService.subscribeAppearance(({ appearance }) => homeSurfaceManager.updateAppearance(appearance))
homeSurfaceManager.onFault(message => {
  if (usingBuiltinTheme()) return
  void appearanceService.recoverToBuiltin(message)
    .catch(error => logWarn('home', `paired fallback failed: ${String(error)}`))
})
// 退出时关闭活动标签，渲染层仍可能发来一次返回首页的请求。此时禁止再次创建视图。
let shuttingDown = false
export function isHomeSurfaceShuttingDown(): boolean { return shuttingDown }
export function setHomeSurfaceVisible(visible: boolean): Promise<void> | undefined {
  if (shuttingDown) return
  homeSurfaceManager.setVisible(visible)
  if (!visible || homeSurfaceManager.hasCurrent) return undefined
  const preparation = requestHomeSurface(true)
  void preparation.catch(error => logWarn('home', `boot prepare failed: ${(error as Error).message}`))
  return preparation
}
let homeRetry: Promise<void> | null = null
function requestHomeSurface(automatic: boolean, recover = false): Promise<void> {
  if (shuttingDown) return Promise.resolve()
  if (automatic && homeSurfaceManager.isRecoverySuspended) return Promise.resolve()
  if (!homeRetry) {
    const epoch = homeSurfaceManager.recoveryEpoch
    const flight = (automatic ? homeSurfaceManager.ensure() : homeSurfaceManager.retry(recover))
      .catch(async error => {
        // A safety panel opened during preparation also cancels automatic fallback.
        if (epoch !== homeSurfaceManager.recoveryEpoch || homeSurfaceManager.isRecoverySuspended || (automatic && usingBuiltinTheme())) throw error
        logWarn('home', `home failed; trying paired default fallback: ${(error as Error).message}`)
        await appearanceService.recoverToBuiltin('配套首页未能完成加载')
      })
      .finally(() => { if (homeRetry === flight) homeRetry = null })
    homeRetry = flight
  }
  return homeRetry
}
/** Prepare the selected Workspace without changing visibility or recovery state. */
export function prewarmHomeSurface(): Promise<void> { return requestHomeSurface(true) }
export function retryHomeSurface(recover = false): Promise<void> { return requestHomeSurface(false, recover) }
export function restartHomeSurface(target: HomeRetryTarget): Promise<void> {
  if (shuttingDown) return Promise.reject(new Error('Home preparation was retired'))
  const flight = homeSurfaceManager.restart(target).finally(() => { if (homeRetry === flight) homeRetry = null })
  homeRetry = flight
  return flight
}
export function layoutHomeSurface(): void { homeSurfaceManager.layout() }
export function destroyHomeSurface(): void {
  shuttingDown = true
  homeRetry = null
  homeSurfaceManager.destroy()
}
