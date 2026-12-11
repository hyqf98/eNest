// 首页目录、安装筛选和详情共用同一主题视图；供展示的数据明确投影，不展开宿主记录。
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import gsap from 'gsap'
import type { HomeCatalogItem, HomeDetail } from '@shared/types/home'
import type { PluginPresentation } from '@renderer/themes/default/workspace/pluginPresentation'
import { useI18n } from '@renderer/hooks/useI18n'
import { CategoryChips } from '@renderer/themes/default/workspace/CategoryChips'
import { SegmentTabs } from '@renderer/themes/default/workspace/SegmentTabs'
import { FeaturedCarousel } from '@renderer/themes/default/workspace/FeaturedCarousel'
import { MarketCategoryView } from '@renderer/themes/default/workspace/MarketCategoryView'
import { PluginCardView } from '@renderer/themes/default/workspace/PluginCardView'
import { PluginDetailView } from '@renderer/themes/default/workspace/PluginDetailView'
import { usePluginDetailMotion } from '@renderer/themes/default/workspace/usePluginDetailMotion'
import { RotateCwIcon, PackagePlusIcon, HistoryIcon } from '@renderer/components/icons'
import { playSearchResultsIn, playWorkspaceEntrance, prepareWorkspaceEntrance, whenVisibleFrame } from '@renderer/themes/default/motion/workspaceMotion'
import { DefaultThemeBackground } from '@renderer/themes/default/DefaultThemeBackground'
import { InstallSourceDialog } from '@renderer/themes/default/workspace/InstallSourceDialog'
import { HomeCardsSection, type HomeCardEntry } from '@renderer/themes/default/workspace/HomeCardsSection'
import { DefaultWorkspaceSearch } from './DefaultWorkspaceSearch'
import { HomeTabStrip } from '@renderer/themes/default/workspace/HomeTabStrip'
import type { DefaultWorkspaceController, DefaultWorkspaceState } from './WorkspaceController'
import { WindowControls } from '@renderer/components/WindowControls'
import './defaultWorkspace.css'

const CATEGORY_I18N: Record<string, string> = {
  效率: 'market.catProductivity', 开发: 'market.catDev', 设计: 'market.catDesign',
  媒体: 'market.catMedia', 其它: 'market.catOther',
}

/** 从目录契约挑选允许展示的字段，不展开宿主插件记录。 */
export function workspacePluginPresentation(item: HomeCatalogItem | HomeDetail): PluginPresentation {
  return {
    id: item.pluginId, name: item.name, description: item.description ?? '', version: item.version ?? '',
    author: item.author ?? '', category: item.category || '其它', installs: String(item.installs ?? ''),
    color: item.color ?? '', glyph: item.glyph || Array.from(item.name)[0] || '', icon: item.icon || undefined,
    installed: Boolean(item.installed), enabled: item.enabled !== false, tags: item.tags,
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
  const requestClose = usePluginDetailMotion(rootRef, plugin.id, origin, close, state.appearance?.appearance.layout.detailTransition ?? 'card')
  const { t, locale } = useI18n()
  const english = locale === 'en-US'
  const [actionError, setActionError] = useState<string>()
  const [operation, setOperation] = useState<string>()
  const busy = state.busy.has(plugin.id) || Boolean(operation)
  const disabled = plugin.installed && plugin.enabled === false
  const perform = async (type: 'installPlugin' | 'updatePlugin' | 'uninstallPlugin' | 'setPluginEnabled') => {
    if (busy) return
    setOperation(type)
    setActionError(undefined)
    try {
      await controller.manage(type === 'setPluginEnabled'
        ? { type, pluginId: plugin.id, enabled: disabled }
        : { type, pluginId: plugin.id }, plugin.id)
      if (type !== 'setPluginEnabled') requestClose()
    } catch (error) { setActionError(error instanceof Error ? error.message : english ? 'Action failed. Please retry.' : '操作失败，请重试。') }
    finally { setOperation(undefined) }
  }
  const primary = async () => {
    if (!plugin.installed) { await perform('installPlugin'); return }
    try { await controller.action({ type: 'openPlugin', pluginId: plugin.id }) }
    catch (error) { setActionError(error instanceof Error ? error.message : english ? 'Unable to open this plugin.' : '暂时无法打开插件。') }
  }
  return <PluginDetailView plugin={plugin} rootRef={rootRef} requestClose={requestClose}
    status={state.detailReadme?.status ?? 'loading'} readme={state.detailReadme?.text ?? ''}
    busy={busy} disabled={disabled} actionError={actionError}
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

const DefaultWorkspaceCatalog = memo(function DefaultWorkspaceCatalog({ plugins, categoryKeys, category, seg, loading, visible, detailOpen, continuous, gridRef, controller, onOpen, onDetail, homeCardEntries }: {
  plugins: PluginPresentation[]; categoryKeys: string[]; category: string; seg: 'browse' | 'installed'
  loading: boolean; visible: boolean; detailOpen: boolean; continuous: boolean
  gridRef: RefObject<HTMLDivElement>; controller: DefaultWorkspaceController
  onOpen: (id: string) => void; onDetail: (id: string, origin?: HTMLElement | null) => void
  homeCardEntries: HomeCardEntry[]
}) {
  const { t, locale } = useI18n()
  const english = locale === 'en-US'
  const list = useMemo(() => plugins.filter(plugin =>
    (seg !== 'installed' || plugin.installed) && (category === '全部' || plugin.category === category)), [plugins, seg, category])
  const groups = useMemo(() => categoryKeys.slice(1).map(key => ({ key, plugins: list.filter(plugin => plugin.category === key) })).filter(group => group.plugins.length), [categoryKeys, list])
  const carouselItems = useMemo(() => plugins.filter(plugin => plugin.featured).slice(0, 5), [plugins])
  const label = (key: string) => key === '全部' ? t('market.all') : CATEGORY_I18N[key] ? t(CATEGORY_I18N[key]) : key
  const onUninstall = useCallback((pluginId: string) => controller.manage({ type: 'uninstallPlugin', pluginId }, pluginId), [controller])
  const onSetEnabled = useCallback((pluginId: string, enabled: boolean) => controller.manage({ type: 'setPluginEnabled', pluginId, enabled }, pluginId), [controller])
  // 精选卡片的升级角标与详情页「升级」共用同一个宿主 manage 流程，没有第二条安装路径。
  const onUpdate = useCallback((pluginId: string) => controller.manage({ type: 'updatePlugin', pluginId }, pluginId), [controller])
  const renderPlugin = useCallback((plugin: PluginPresentation) => <PluginCardView plugin={plugin} onOpen={onOpen} onDetail={onDetail}
    onUninstall={onUninstall} onSetEnabled={onSetEnabled} onUpdate={onUpdate} />, [onOpen, onDetail, onUninstall, onSetEnabled, onUpdate])
  return <>
    {seg === 'browse' && category === '全部' && carouselItems.length > 0 && <section className="market-featured" aria-label={english ? 'Recommended by the plugin repository' : '插件仓库推荐'}><div className="market-featured-heading"><h2>{english ? 'Featured plugins' : '精选推荐'}</h2><span>{english ? 'From the plugin repository' : '来自插件仓库'}</span></div><FeaturedCarousel items={carouselItems} onOpen={onOpen} onDetail={onDetail} onUpdate={onUpdate}
      paused={detailOpen || !visible} continuous={continuous} mediaVisible={visible} /></section>}
    {/* 插件扩展：只提交 pluginId + cardId，启动 code 仍由宿主按声明解析。 */}
    {seg === 'browse' && category === '全部' && <HomeCardsSection entries={homeCardEntries} english={english}
      onOpen={(pluginId, cardId) => void controller.action({ type: 'openHomeCard', pluginId, cardId }).catch(controller.reportError)} />}
    <div className="home-toolbar"><SegmentTabs value={seg} onChange={value => controller.setBasePage(value === 'installed' ? 'installed' : 'catalog')} /><CategoryChips categories={categoryKeys.map(label)} value={label(category)} onChange={value => controller.setCategory(categoryKeys.find(key => label(key) === value) ?? '全部')} /></div>
    <section className="market-catalog" aria-label={seg === 'installed' ? t('market.installedPlugins') : t('market.browse')}>
      <div className="sr-only" aria-live="polite">{t('market.pluginsCount', { n: list.length })}</div>
      <div className="market-category-list" ref={gridRef} aria-busy={loading}>
        {loading ? <div className="market-loading" role="status"><span className="market-loading-icon" aria-hidden="true"><i /><i /><i /></span><strong>{english ? 'Preparing the marketplace' : '正在准备插件市场'}</strong><span>{english ? 'Installed and local plugins stay available' : '已安装与本地插件保持可用'}</span></div>
          : list.length === 0 ? <div className="empty"><strong>{seg === 'installed' && category === '全部' ? t('market.emptyInstalled') : t('market.emptySearch')}</strong><span>{t('market.emptyHint')}</span><button className="btn btn-ghost" type="button" onClick={() => { controller.setCategory('全部'); controller.setBasePage('catalog') }}>{t('market.viewAll')}</button></div>
            : groups.map(group => <MarketCategoryView key={group.key} category={label(group.key)} plugins={group.plugins} renderPlugin={renderPlugin} />)}
      </div>
    </section>
  </>
})

/** Marketplace presentation owned by the compiled default theme package. */
export function DefaultWorkspace({ controller }: { controller: DefaultWorkspaceController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState)
  const { t, locale } = useI18n()
  const english = locale === 'en-US'
  const scrollRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const originRef = useRef<{ pluginId: string; element: HTMLElement } | null>(null)
  const previousSeg = useRef<'browse' | 'installed' | null>(null)
  const presentationsRef = useRef<{ entries: Map<string, { signature: string; plugin: PluginPresentation }>; items: PluginPresentation[] }>({ entries: new Map(), items: [] })
  const plugins = useMemo(() => {
    const previous = presentationsRef.current
    const entries = new Map<string, { signature: string; plugin: PluginPresentation }>()
    const items = (state.catalog?.items ?? []).map(item => {
      const plugin = workspacePluginPresentation(item)
      const signature = JSON.stringify(plugin)
      const cached = previous.entries.get(plugin.id)
      const entry = cached?.signature === signature ? cached : { signature, plugin }
      entries.set(plugin.id, entry)
      return entry.plugin
    })
    const stableItems = items.length === previous.items.length && items.every((item, index) => item === previous.items[index]) ? previous.items : items
    presentationsRef.current = { entries, items: stableItems }
    return stableItems
  }, [state.catalog])
  const seg = state.basePage === 'installed' ? 'installed' : 'browse'
  const searching = state.scope === 'files' || Boolean(state.query.trim() || state.input.length)
  const categoryKeys = useMemo(() => {
    const keys = new Set(plugins.map(plugin => plugin.category))
    return ['全部', ...Object.keys(CATEGORY_I18N).filter(key => keys.has(key)), ...Array.from(keys).filter(key => !CATEGORY_I18N[key])]
  }, [plugins])
  const installedCount = plugins.filter(plugin => plugin.installed).length
  /*
   * 插件扩展卡片：目录项里的 `homeCards` 是插件的声明式入口。
   * 只在「浏览 + 全部分类」时出现，与精选区同一层语义；搜索态下列表被结果替代，这里不再插入。
   * 上限 12 条：再多会把插件目录挤出首屏，而这一区只是快捷入口。
   */
  const homeCardEntries = useMemo<HomeCardEntry[]>(() => plugins
    .flatMap(plugin => (plugin.homeCards ?? []).map(card => ({ pluginId: plugin.id, pluginName: plugin.name, card })))
    .slice(0, 12), [plugins])
  const detailOpen = state.route.page === 'detail'
  const detail = detailOpen ? state.detail : undefined
  const handleOpen = useCallback((pluginId: string) => { void controller.action({ type: 'openPlugin', pluginId }).catch(controller.reportError) }, [controller])
  const handleDetailOrigin = useCallback((pluginId: string | undefined, element?: HTMLElement | null) => {
    originRef.current = pluginId && element ? { pluginId, element } : null
  }, [])
  const handleDetail = useCallback((pluginId: string, origin?: HTMLElement | null) => {
    handleDetailOrigin(pluginId, origin)
    void controller.navigate({ page: 'detail', pluginId })
  }, [controller, handleDetailOrigin])
  useLayoutEffect(() => { if (!detailOpen) originRef.current = null }, [detailOpen])

  useEffect(() => {
    if (!categoryKeys.includes(state.category)) controller.setCategory('全部')
  }, [categoryKeys, controller, state.category])
  useEffect(() => {
    // Segment switches keep the same surface; only the list below changes, so reset its scroll.
    // The first run records the initial segment so the entrance choreography keeps its own scroll.
    const previous = previousSeg.current
    previousSeg.current = seg
    if (previous === null || previous === seg) return
    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
  }, [seg])
  const catalogReady = !state.loading && Boolean(state.appearance)
  /*
   * 入场编排只动一个对象：`.home-scroll` 内容列整块从右侧滑入。
   *
   * 首页是原生 WebContentsView：切到插件/设置时只是 setVisible(false)，DOM 一直挂着，
   * 所以「重新显示」不会重挂组件，入场编排只能由 visible 的假→真这一跳驱动。
   *
   * **启动后的第一次显示不播入场动画。** 那一次前面是开屏：开屏淡出与首页动画会同时进行，
   * 等开屏消失动画已跑掉一截，观感就是「闪一下、动画不完整」。启动时用户刚看完开屏编排，
   * 再多一段整页滑动也是冗余。只有真正「从插件/设置切回首页」才播。
   *
   * 两个时序约束：
   * 1. 主进程先 setVisible(true) 再发 IPC。只在收到消息后才设起点会先露一帧完整画面，
   *    所以隐藏期间就用 prepareWorkspaceEntrance 把内容压到右侧。
   * 2. 补间要等视图真正出帧后才创建（whenVisibleFrame）。隐藏期间 Chromium 节流 rAF，
   *    而 GSAP 按墙上时钟算进度，补间若在隐藏时创建会在恢复时一次性跳过大半。
   *
   * 预置起点**不能**放进 gsap.context：React 在依赖变化时会先跑上一个 effect 的清理，
   * context.revert() 会把起点一起撤销，紧接着的补间就成了原地不动。预置用裸 gsap.set 保留。
   */
  const mounted = Boolean(state.appearance)
  /** 已经显示过一次；用于区分「启动首屏」与「从别处切回首页」。 */
  const everShown = useRef(false)
  useLayoutEffect(() => {
    if (!mounted) return
    if (!state.visible) { prepareWorkspaceEntrance(scrollRef.current); return }
    if (!everShown.current) {
      // 启动首屏：去掉预置的位移，直接停在原位，不做动画。
      everShown.current = true
      gsap.set(scrollRef.current, { clearProps: 'transform' })
      return
    }
    let context: gsap.Context | undefined
    const cancel = whenVisibleFrame(() => {
      if (!scrollRef.current) return
      context = gsap.context(() => { playWorkspaceEntrance(scrollRef.current) }, scrollRef)
    })
    return () => { cancel(); context?.revert() }
  }, [mounted, state.visible])

  /*
   * 目录加载完（加载态占位换成真卡片）时再补一次：卡片在加载中并不存在，
   * 隐藏期间预置不到它们。此时整块内容已在原位，只让卡片淡入，不再滑一次。
   *
   * 启动首屏不补：那一次的数据通常在首屏出现前就已到位，再淡入一次只会让
   * 刚露出的首页再闪一遍。`everShown` 在启动首屏那条 effect 里已置位，
   * 这里据此判断「是否已经过了启动阶段」。
   */
  useLayoutEffect(() => {
    if (!catalogReady || !state.visible || !everShown.current) return
    let context: gsap.Context | undefined
    const cancel = whenVisibleFrame(() => {
      if (!scrollRef.current) return
      context = gsap.context(() => { playWorkspaceEntrance(scrollRef.current, { cardsOnly: true }) }, scrollRef)
    })
    return () => { cancel(); context?.revert() }
  }, [catalogReady])

  // 搜索态与目录态是同一块原生视图里的两种内容。从目录切进结果时若不做编排，
  // 结果列表会整块硬切出来；这里让范围条先落、结果行再按序跟上。
  useLayoutEffect(() => {
    if (!state.visible || !searching) return
    const context = gsap.context(() => { playSearchResultsIn(scrollRef.current) }, scrollRef)
    return () => context.revert()
  }, [searching, state.visible])

  if (!state.appearance) return state.loading ? null : <div className="default-workspace-boot"><strong>{english ? 'Workspace is unavailable' : '工作区暂时无法启动'}</strong><p role="alert">{state.message}</p></div>
  return <div className={`default-workspace${state.appearance.appearance.layout.tabStyle === 'orb' ? ' tab-orb' : ''}`} data-workspace-route={state.route.page}>
    <DefaultThemeBackground appearance={state.appearance.appearance} paused={!state.visible} />
    {/* 顶部拖拽带：主壳标题栏的 drag 区在首页必须关掉（否则先命中、吞掉首页的点击），
        窗口拖动改由这条带负责。left 让开左上角的按钮簇，两者才不互相吃掉。 */}
    <div className="workspace-drag-band" aria-hidden="true" />
    <WindowControls onControl={controller.windowControl} />
    {/* classic 模式顶部 Tab 条：首页铺满整窗、盖住主壳标题栏，所以自己复刻一条。
        无插件 Tab 时也渲染——组件自带固定的「首页」按钮，与主壳标题栏行为一致。
        orb 模式没有 Tab 条（左侧圆轨就是导航），不渲染。 */}
    {state.tabs && state.tabs.tabStyle === 'classic' && (
      <HomeTabStrip tabs={state.tabs} english={english}
        onHome={() => void controller.action({ type: 'navigate', route: { page: 'catalog' } }).catch(controller.reportError)}
        onActivate={tabId => void controller.action({ type: 'tabActivate', tabId }).catch(controller.reportError)}
        onClose={tabId => void controller.action({ type: 'tabClose', tabId }).catch(controller.reportError)} />
    )}
    <section className="page page-home" aria-label={t('nav.market')} data-scrollbar="auto-hide">
      <div className="home-scroll" ref={scrollRef}>
        <header className="market-page-heading"><div><h1>{english ? 'Plugin marketplace' : '插件市场'}</h1><p>{english ? `${plugins.length} plugins · ${installedCount} installed` : `${plugins.length} 个插件 · 已安装 ${installedCount} 个`}</p></div>
          <div className="market-heading-actions">
            <InstallSourceDialog onSubmit={controller.installSource}>
              <button type="button" className="market-icon-btn market-install" title={t('market.installTitle')} aria-label={t('market.installTitle')}><PackagePlusIcon size={15} /></button>
            </InstallSourceDialog>
            <button type="button" className="market-icon-btn market-manage" onClick={controller.openInstallPanel}
              title={t('market.installManager')} aria-label={t('market.installManager')}><HistoryIcon size={15} /></button>
            <button type="button" className="market-icon-btn market-refresh" onClick={() => void controller.refreshCatalog()} disabled={state.refreshing} aria-busy={state.refreshing} title={state.refreshing ? english ? 'Refreshing…' : '正在刷新…' : english ? 'Refresh marketplace' : '刷新市场'} aria-label={english ? 'Refresh marketplace' : '刷新插件市场'}><RotateCwIcon size={15} /></button>
          </div>
        </header>
        <DefaultWorkspaceSearch state={state} controller={controller} onDetailOrigin={handleDetailOrigin} />
        {state.message && <div className="market-source-notice default-workspace-notice" role="status"><span>{state.message}</span><button type="button" className="btn btn-ghost btn-sm" onClick={controller.dismissMessage}>{english ? 'Dismiss' : '关闭提示'}</button></div>}
        {!searching && <DefaultWorkspaceCatalog plugins={plugins} categoryKeys={categoryKeys} category={state.category} seg={seg}
          loading={state.loading} visible={state.visible} detailOpen={detailOpen} continuous={state.appearance.appearance.animation.continuous}
          gridRef={gridRef} controller={controller} onOpen={handleOpen} onDetail={handleDetail} homeCardEntries={homeCardEntries} />}
      </div>
      {detail && <DefaultWorkspaceDetail key={detail.pluginId} state={state} controller={controller} origin={originRef.current?.pluginId === detail.pluginId ? originRef.current.element : null} />}
    </section>
  </div>
}
