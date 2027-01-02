// 默认主题的首页与市场共享同一个工作区和搜索输入。两屏只切本地位置，详情经宿主路由打开。
import { Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import gsap from 'gsap'
import type { HomeCatalogItem, HomeDetail } from '@shared/types/home'
import { useI18n } from '@renderer/hooks/useI18n'
import { useReducedMotion } from '@renderer/hooks/useReducedMotion'
import { UnplugIcon, XIcon } from '@renderer/components/icons'
import { IconButton } from '@renderer/components/ui/IconButton'
import { WindowControls } from '@renderer/components/WindowControls'
import { playSearchResultsIn, playWorkspaceEntrance, prepareWorkspaceEntrance, whenVisibleFrame } from '@renderer/themes/default/motion/workspaceMotion'
import { DefaultThemeBackground } from '@renderer/themes/default/DefaultThemeBackground'
import { DesktopPageDots } from './DesktopPageDots'
import { DefaultWorkspaceSearch } from './DefaultWorkspaceSearch'
import { PluginDetailView } from './PluginDetailView'
import { desktopLayout } from './desktopLayouts'
import { desktopPlugins, type DesktopPlugin } from './desktop'
import { DesktopStatus, useDesktopActions } from './DesktopControls'
import { useDesktopPages } from './useDesktopPages'
import { useInstalledDesktop } from './useInstalledDesktop'
import { usePluginDetailMotion } from './usePluginDetailMotion'
import type { PluginPresentation } from './pluginPresentation'
import type { DefaultWorkspaceController, DefaultWorkspaceState } from './WorkspaceController'
import './defaultWorkspace.css'
import './desktop.css'

/** 从目录契约挑选允许展示的字段，不展开宿主插件记录。 */
export function workspacePluginPresentation(item: HomeCatalogItem | HomeDetail): PluginPresentation {
  const name = item.name.trim() || item.pluginId
  return {
    id: item.pluginId, name, description: item.description?.trim() || '', version: item.version?.trim() || '',
    author: item.author?.trim() || '', category: item.category?.trim() || '其它', installs: String(item.installs ?? ''),
    color: item.color ?? '', glyph: item.glyph?.trim() || Array.from(name)[0] || '', icon: item.icon || undefined,
    installed: Boolean(item.installed), enabled: item.enabled !== false, tags: item.tags?.filter(tag => tag.trim()),
    inMarket: 'inMarket' in item ? item.inMarket : undefined,
    latestVersion: item.latestVersion, packageSize: item.packageSize, screenshots: item.screenshots,
    featured: 'featured' in item ? item.featured : undefined,
    readmeUrl: 'readmeUrl' in item ? item.readmeUrl : undefined,
    readmeImages: 'readmeImages' in item ? item.readmeImages : undefined,
    // 目录项带插件声明的首页卡片；详情没有这个字段，保持 undefined。
    homeCards: 'homeCards' in item ? item.homeCards : undefined,
  }
}

function DefaultWorkspaceDetail({ state, controller, origin }: {
  state: DefaultWorkspaceState; controller: DefaultWorkspaceController; origin: HTMLElement | null
}) {
  const detail = state.detail!
  const plugin = useMemo(() => workspacePluginPresentation(detail), [detail])
  const rootRef = useRef<HTMLDivElement>(null)
  // 关详情只返回宿主目录路由；市场/已安装是主题本地筛选，返回时保持原列表。
  const close = useCallback(() => { void controller.navigate({ page: 'catalog' }) }, [controller])
  const requestClose = usePluginDetailMotion(rootRef, plugin.id, origin, close, state.appearance?.appearance.layout.detailTransition ?? 'none')
  const { t, locale } = useI18n()
  const english = locale === 'en-US'
  const [actionError, setActionError] = useState<string>()
  const [operation, setOperation] = useState<string>()
  const busy = state.busy.has(plugin.id) || Boolean(operation)
  const disabled = plugin.installed && plugin.enabled === false
  const launching = plugin.installed && !disabled && !busy && state.launching.has(plugin.id)
  const perform = async (type: 'installPlugin' | 'updatePlugin' | 'uninstallPlugin' | 'setPluginEnabled') => {
    if (busy) return
    setOperation(type)
    setActionError(undefined)
    try {
      await controller.manage(type === 'setPluginEnabled'
        ? { type, pluginId: plugin.id, enabled: disabled }
        : { type, pluginId: plugin.id }, plugin.id)
      if (type !== 'setPluginEnabled') requestClose()
    } catch (error) {
      if (error instanceof Error && error.message === 'cancelled') return
      setActionError(error instanceof Error ? error.message : english ? 'Action failed. Please retry.' : '操作失败，请重试。')
    }
    finally { setOperation(undefined) }
  }
  const primary = async () => {
    if (!plugin.installed) { await perform('installPlugin'); return }
    setActionError(undefined)
    try { await controller.action({ type: 'openPlugin', pluginId: plugin.id }) }
    catch (error) {
      if (error instanceof Error && error.message === 'cancelled') return
      setActionError(error instanceof Error ? error.message : english ? 'Unable to open this plugin.' : '暂时无法打开插件。')
    }
  }
  return <PluginDetailView plugin={plugin} rootRef={rootRef} requestClose={requestClose}
    status={state.detailReadme?.status ?? 'loading'} readme={state.detailReadme?.text ?? ''}
    busy={busy} launching={launching} disabled={disabled} actionError={actionError}
    installing={operation === 'installPlugin' || operation === 'updatePlugin'}
    uninstalling={operation === 'uninstallPlugin'} toggling={operation === 'setPluginEnabled'}
    actionLabel={operation === 'installPlugin' ? t('plugin.installing') : plugin.installed ? t('plugin.open') : t('plugin.install')}
    handlePrimary={primary} handleUpdate={() => perform('updatePlugin')}
    handleToggleEnabled={() => perform('setPluginEnabled')} handleUninstall={() => perform('uninstallPlugin')}
    disableReadmeLinks launchControls={plugin.installed && <section className="detail-launch" aria-label={english ? 'Quick launch' : '快捷启动'}>
      <div className="detail-launch-head"><h3>{english ? 'Quick launch' : '快捷启动'}</h3><span className="detail-launch-hint">{english ? 'Shortcut bindings and launch preferences are managed by eNest.' : '快捷键绑定与启动偏好由 eNest 宿主设置面板管理。'}</span></div>
      <div className="detail-launch-row"><button type="button" className="btn btn-ghost" onClick={() => void controller.action({ type: 'openSettings' }).catch(controller.reportError)}>{english ? 'Open settings' : '前往系统设置'}</button></div>
    </section>} />
}

// 首屏布局和样式到位后再通知宿主。切换布局时背景和搜索栏仍在同一棵组件树中。
function WorkspaceCommit({ state, onCommit }: { state: DefaultWorkspaceState; onCommit: (state: DefaultWorkspaceState) => void }) {
  useLayoutEffect(() => onCommit(state), [onCommit, state])
  return null
}

export function DefaultWorkspace({ controller, onCommit }: {
  controller: DefaultWorkspaceController
  onCommit: (state: DefaultWorkspaceState) => void
}) {
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState)
  const appearance = state.appearance?.appearance
  const { t, locale } = useI18n()
  const english = locale === 'en-US'
  const scrollRef = useRef<HTMLDivElement>(null)
  const originRef = useRef<{ pluginId: string; element: HTMLElement } | null>(null)
  const catalog = useMemo(() => (state.catalog?.items ?? []).map(workspacePluginPresentation), [state.catalog])
  const plugins = useMemo(() => desktopPlugins(catalog, state.tabs, state.busy, english, state.launching),
    [catalog, state.tabs, state.busy, english, state.launching])
  const searching = state.scope === 'files' || Boolean(state.query.trim() || state.input.length)
  const detailOpen = state.route.page === 'detail'
  const detail = detailOpen ? state.detail : undefined
  const handleDetailOrigin = useCallback((pluginId: string | undefined, element?: HTMLElement | null) => {
    originRef.current = pluginId && element ? { pluginId, element } : null
  }, [])
  const handleDetail = useCallback(({ id: pluginId }: DesktopPlugin, origin?: HTMLElement | null) => {
    handleDetailOrigin(pluginId, origin)
    void controller.navigate({ page: 'detail', pluginId })
  }, [controller, handleDetailOrigin])
  useLayoutEffect(() => { if (!detailOpen) originRef.current = null }, [detailOpen])
  const mounted = Boolean(state.appearance)
  const frameRequest = state.frameRequest ?? 0
  const preparingHome = mounted && !state.visible && (frameRequest > 0 || (state.tabs?.view ?? 'home') === 'home')
  const [expiredFrame, setExpiredFrame] = useState<number>()
  useLayoutEffect(() => {
    if (!preparingHome) { setExpiredFrame(undefined); return }
    const expiry = window.setTimeout(() => setExpiredFrame(frameRequest), 4000)
    return () => window.clearTimeout(expiry)
  }, [preparingHome, frameRequest])
  const prepaint = preparingHome && expiredFrame !== frameRequest
  const reducedMotion = useReducedMotion()
  const animateEntrance = !reducedMotion && state.appearance?.appearance.animation.continuous === true
  const layout = desktopLayout(appearance?.layout.variant)
  const { Market } = layout
  const market = state.basePage === 'catalog'
  const active = state.visible && !detailOpen && !searching
  const { go, bookRef, visitMarket, marketInView } = useDesktopPages(controller, state.basePage, active, animateEntrance, layout.id)
  const { actions, menu } = useDesktopActions(controller, plugins, english, handleDetail, active && !market)
  const installed = useInstalledDesktop(plugins, layout, { ...actions, active: active && !market, animate: animateEntrance }, controller)
  const { title: homeTitle, hasInstalled } = installed
  const marketTitle = english ? 'Marketplace' : '插件市场'
  const skin = { 'data-view': layout.id, 'data-dark': appearance?.mode === 'dark' ? '1' : '0' }
  const hasMarket = useMemo(() => plugins.some(plugin => plugin.inMarket), [plugins])
  const catalogReady = mounted && !state.loading && (hasInstalled || hasMarket || !state.marketLoading)
  // 已验证的市场快照在后台刷新时仍能浏览。仅在没有条目时用加载或离线提示占位。
  const workspaceLoading = <div className="pk-loading-state" role="status">{english ? 'Loading workspace' : '正在加载首页'}</div>
  const marketLoading = <div className="pk-loading-state" role="status">{t('market.loading')}</div>
  const emptyMarket = hasMarket ? null : state.marketError
    ? <DesktopStatus icon={UnplugIcon} message={t('market.offlineTitle')} hint={t('market.offlineHint')} />
    : state.loading || state.marketLoading ? marketLoading : <DesktopStatus message={t('market.empty')} />
  const networkStatus = state.marketError
    ? t(hasMarket ? 'market.showingCache' : 'market.loadFailed')
    : state.marketLoading ? t('market.loading') : undefined
  const pluginReturn = useRef(false)
  useLayoutEffect(() => {
    if (!mounted || (state.visible && animateEntrance)) return
    if (!animateEntrance || state.tabs?.view === 'settings') pluginReturn.current = false
    else if (state.tabs?.view === 'plugin') pluginReturn.current = true
    if (pluginReturn.current) prepareWorkspaceEntrance(scrollRef.current)
    else if (scrollRef.current?.style.transform) gsap.set(scrollRef.current, { clearProps: 'transform' })
  }, [mounted, state.visible, state.tabs?.view, animateEntrance])
  useLayoutEffect(() => {
    if (!animateEntrance || !state.visible || !pluginReturn.current) return
    pluginReturn.current = false
    let context: gsap.Context | undefined
    const cancel = whenVisibleFrame(() => {
      if (!scrollRef.current) return
      context = gsap.context(() => { playWorkspaceEntrance(scrollRef.current) }, scrollRef)
    })
    return () => { cancel(); context?.revert() }
  }, [animateEntrance, state.visible])

  const loadingInView = useRef(false)
  useLayoutEffect(() => {
    const shouldPlay = loadingInView.current && catalogReady && state.visible
    loadingInView.current = !catalogReady && state.visible
    if (!animateEntrance || !shouldPlay) return
    let context: gsap.Context | undefined
    const cancel = whenVisibleFrame(() => {
      if (!scrollRef.current) return
      context = gsap.context(() => { playWorkspaceEntrance(scrollRef.current, { cardsOnly: true }) }, scrollRef)
    })
    return () => { cancel(); context?.revert() }
  }, [catalogReady, state.visible, animateEntrance])

  // 搜索态与目录态是同一块原生视图里的两种内容。从目录切进结果时若不做编排，
  // 结果列表会整块硬切出来；这里让范围条先落、结果行再按序跟上。
  const previousSearch = useRef(searching)
  useLayoutEffect(() => {
    const entered = searching && !previousSearch.current
    previousSearch.current = searching
    if (!animateEntrance || !state.visible || !entered) return
    const context = gsap.context(() => { playSearchResultsIn(scrollRef.current) }, scrollRef)
    return () => context.revert()
  }, [searching, state.visible, animateEntrance])

  if (!state.appearance) {
    if (state.loading) return workspaceLoading
    return <div className="default-workspace-boot"><strong>{english ? 'Workspace is unavailable' : '工作区暂时无法启动'}</strong><p role="alert">{state.message}</p></div>
  }
  return <div className={`default-workspace${state.appearance.appearance.layout.tabStyle === 'orb' ? ' tab-orb' : ''}`} data-workspace-route={state.route.page}>
    <DefaultThemeBackground appearance={state.appearance.appearance} paused={!state.visible && !prepaint} prepaint={prepaint} />
    <WindowControls onControl={controller.windowControl} />
    <section className="page page-home" aria-label={english ? 'Workspace' : '工作区'}>
      <div className="home-scroll" ref={scrollRef} {...skin} data-still={!animateEntrance || undefined}
        data-editing={installed.editing && !market} data-searching={searching || undefined}
        onKeyDown={event => {
          if (!active || event.defaultPrevented || event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return
          if (event.key === 'Escape' && installed.editing && !market) installed.finish()
          if (event.key === 'PageUp' || event.key === 'PageDown') {
            event.preventDefault()
            go(event.key === 'PageDown')
          }
        }}>
        <DefaultWorkspaceSearch state={state} controller={controller} onDetailOrigin={handleDetailOrigin} />
        {active && <DesktopPageDots market={market} homeTitle={homeTitle} marketTitle={marketTitle} go={go} />}
        {state.message && <div className="desk-notice" role="alert"><span>{state.message}</span>
          <IconButton label={english ? 'Dismiss' : '关闭提示'} icon={<XIcon size={15} />} onClick={controller.dismissMessage} />
        </div>}
        <div className="desktop-book" ref={bookRef}>
          <section className="desktop-leaf" {...skin} aria-label={homeTitle} data-editing={installed.editing}>
            <Suspense fallback={workspaceLoading}>
              {hasInstalled || hasMarket ? installed.content : emptyMarket}
              <WorkspaceCommit state={state} onCommit={onCommit} />
            </Suspense>
            {(hasInstalled || hasMarket) && !searching && networkStatus && <div className="desk-network" role="status">
              {state.marketLoading ? <span className="pk-loading-state is-compact">{networkStatus}</span> : networkStatus}
            </div>}
          </section>
          <section className="desktop-leaf" {...skin} aria-label={marketTitle}>
            {visitMarket && <Suspense fallback={marketLoading}>
              <Market {...actions} plugins={plugins} active={active && marketInView} columns={appearance?.layout.columns}
                empty={emptyMarket} animate={animateEntrance} />
            </Suspense>}
            {state.marketError && hasMarket && !searching && <div className="desk-network" role="status">{networkStatus}</div>}
          </section>
        </div>
        {menu}
      </div>
      {detail && <DefaultWorkspaceDetail key={detail.pluginId} state={state} controller={controller} origin={originRef.current?.pluginId === detail.pluginId ? originRef.current.element : null} />}
    </section>
  </div>
}
