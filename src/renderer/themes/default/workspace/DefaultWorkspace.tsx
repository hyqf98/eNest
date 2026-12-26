// 首页目录、安装筛选和详情共用同一主题视图；供展示的数据明确投影，不展开宿主记录。
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import gsap from 'gsap'
import type { HomeCatalogItem, HomeDetail } from '@shared/types/home'
import type { AnimationLevel } from '@shared/types/appearanceRegistration'
import type { PluginPresentation } from '@renderer/themes/default/workspace/pluginPresentation'
import { d, ease } from '@renderer/gsap/marketMotion'
import { useI18n } from '@renderer/hooks/useI18n'
import { useReducedMotion } from '@renderer/hooks/useReducedMotion'
import { CategoryChips } from '@renderer/themes/default/workspace/CategoryChips'
import { SegmentTabs } from '@renderer/themes/default/workspace/SegmentTabs'
import { FeaturedCarousel } from '@renderer/themes/default/workspace/FeaturedCarousel'
import { MarketCategoryView } from '@renderer/themes/default/workspace/MarketCategoryView'
import { PluginCardView } from '@renderer/themes/default/workspace/PluginCardView'
import { PluginDetailView } from '@renderer/themes/default/workspace/PluginDetailView'
import { usePluginDetailMotion } from '@renderer/themes/default/workspace/usePluginDetailMotion'
import { RotateCwIcon, PackagePlusIcon, DownloadIcon, DownloadCloudIcon, SettingsIcon } from '@renderer/components/icons'
import { Button } from '@renderer/components/ui/Button'
import { playSearchResultsIn, playWorkspaceEntrance, prepareWorkspaceEntrance, whenVisibleFrame } from '@renderer/themes/default/motion/workspaceMotion'
import { DefaultThemeBackground } from '@renderer/themes/default/DefaultThemeBackground'
import { InstallSourceDialog } from '@renderer/themes/default/workspace/InstallSourceDialog'
import { HomeQuickEntries, type HomeCardEntry } from '@renderer/themes/default/workspace/HomeQuickEntries'
import { DefaultWorkspaceSearch } from './DefaultWorkspaceSearch'
import { HomeTabStrip } from '@renderer/themes/default/workspace/HomeTabStrip'
import { InstalledRail } from '@renderer/themes/default/workspace/InstalledRail'
import { useCatalogLight } from './useCatalogLight'
import type { DefaultWorkspaceController, DefaultWorkspaceState } from './WorkspaceController'
import { WindowControls } from '@renderer/components/WindowControls'
import './defaultWorkspace.css'
import './glassHome.css'

const CATEGORY_I18N: Record<string, string> = {
  效率: 'market.catProductivity', 开发: 'market.catDev', 设计: 'market.catDesign',
  媒体: 'market.catMedia', 其它: 'market.catOther',
}
/** 分类标题前的彩点；未登记的分类退回中性灰。 */
const CATEGORY_TINT: Record<string, string> = {
  效率: '#0a84ff', 开发: '#8e5cf6', 设计: '#f45d9a', 媒体: '#ff8a3d', 其它: '#8e8e93',
}
/** 分类本身没有内边距，记录相对列表的位置，滚动时不带入窗口偏移。 */
function readCategoryFrames(list: HTMLElement) {
  const origin = list.getBoundingClientRect()
  return new Map(Array.from(list.querySelectorAll<HTMLElement>(':scope > .market-category')).map(section => {
    const { left, top, width, height } = section.getBoundingClientRect()
    return [section, { left: left - origin.left, top: top - origin.top, width, height }]
  }))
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
  const requestClose = usePluginDetailMotion(rootRef, plugin.id, origin, close, state.appearance?.appearance.layout.detailTransition ?? 'none')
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

const DefaultWorkspaceCatalog = memo(function DefaultWorkspaceCatalog({ plugins, categoryKeys, category, seg, loading, marketError, gridRef, controller, onOpen, onDetail, onUpdate, animationLevel }: {
  plugins: PluginPresentation[]; categoryKeys: string[]; category: string; seg: 'browse' | 'installed'
  loading: boolean; marketError: boolean
  gridRef: RefObject<HTMLDivElement>; controller: DefaultWorkspaceController
  onOpen: (id: string) => void; onDetail: (id: string, origin?: HTMLElement | null) => void
  onUpdate: (id: string) => Promise<void>
  animationLevel: AnimationLevel
}) {
  const { t } = useI18n()
  const [expandedCategory, setExpandedCategory] = useState<string>()
  const [categoryAnimating, setCategoryAnimating] = useState(false)
  const categoryFrames = useRef<ReturnType<typeof readCategoryFrames>>()
  const list = useMemo(() => plugins.filter(plugin =>
    (seg !== 'installed' || plugin.installed) && (category === '全部' || plugin.category === category)), [plugins, seg, category])
  const groups = useMemo(() => categoryKeys.slice(1).map(key => ({ key, plugins: list.filter(plugin => plugin.category === key) })).filter(group => group.plugins.length), [categoryKeys, list])
  const label = (key: string) => key === '全部' ? t('market.all') : CATEGORY_I18N[key] ? t(CATEGORY_I18N[key]) : key
  const tint = (key: string) => CATEGORY_TINT[key] ?? CATEGORY_TINT['其它']
  const onUninstall = useCallback((pluginId: string) => controller.manage({ type: 'uninstallPlugin', pluginId }, pluginId), [controller])
  const onSetEnabled = useCallback((pluginId: string, enabled: boolean) => controller.manage({ type: 'setPluginEnabled', pluginId, enabled }, pluginId), [controller])
  const renderPlugin = useCallback((plugin: PluginPresentation) => <PluginCardView plugin={plugin} onOpen={onOpen} onDetail={onDetail}
    onUninstall={onUninstall} onSetEnabled={onSetEnabled} onUpdate={onUpdate} />, [onOpen, onDetail, onUninstall, onSetEnabled, onUpdate])
  // 按实际显示顺序错开光效。展开、筛选后重新排一次，跨分类共用一个流光周期。
  useLayoutEffect(() => {
    const list = gridRef.current
    if (!list || loading || animationLevel === 'low') return
    const cards = list.querySelectorAll<HTMLElement>('[data-plugin-card]:not(.is-disabled)')
    list.style.setProperty('--card-count', String(cards.length))
    cards.forEach((card, index) => card.style.setProperty('--card-order', String(index)))
  }, [gridRef, groups, expandedCategory, loading, animationLevel])

  useLayoutEffect(() => {
    const list = gridRef.current
    const previous = categoryFrames.current
    categoryFrames.current = undefined
    setCategoryAnimating(false)
    if (!list || !previous?.size || loading || animationLevel === 'low') return
    const duration = d(.34)
    if (!duration) return
    const current = readCategoryFrames(list)
    const motion = gsap.context(() => {
      // 先分行让位，再横向铺开，原本在不同排的分类等宽度到位才合行。
      const defaults = { duration, ease: ease('power2.inOut'), autoRound: false }
      const separate = gsap.timeline({ defaults })
      const horizontal = gsap.timeline({ defaults })
      const join = gsap.timeline({ defaults })
      const rowGap = parseFloat(getComputedStyle(list).rowGap)
      let oldRow = 0
      let newRow = 0
      let rowTop = 0
      let rowBottom = 0
      for (const [section, after] of current) {
        const before = previous.get(section)
        const inner = section.querySelector<HTMLElement>(':scope > .market-category-inner')
        if (!before || !inner) continue
        if (oldRow !== before.top || newRow !== after.top) rowTop = rowBottom + rowGap
        oldRow = before.top
        newRow = after.top
        rowBottom = Math.max(rowBottom, rowTop + (expandedCategory ? after.height : before.height))
        const x = before.left - after.left
        const y = before.top - after.top
        if (x || y) gsap.set(section, { x, y })
        if (before.top !== rowTop) separate.to(section, { y: rowTop - after.top }, 0)
        if (x) horizontal.to(section, { x: 0 }, 0)
        if (rowTop !== after.top) join.to(section, { y: 0 }, 0)
        if (before.width === after.width && before.height === after.height) continue
        // 外层固定最终占位，内层尺寸变化不会再次触发相邻分类换行。
        gsap.set(section, { height: after.height })
        gsap.set(inner, { width: before.width, height: before.height })
        if (before.width !== after.width) horizontal.to(inner, { width: after.width }, 0)
        if (before.height !== after.height) {
          const vertical = expandedCategory ? separate : join
          vertical.to(inner, { height: after.height }, 0)
        }
      }
      const timeline = gsap.timeline()
      for (const phase of [separate, horizontal, join]) {
        if (phase.duration()) timeline.add(phase, Math.max(0, timeline.duration() - duration * .2))
      }
      if (!timeline.duration()) return
      setCategoryAnimating(true)
      timeline.eventCallback('onComplete', () => {
        motion.revert()
        setCategoryAnimating(false)
      })
    }, list)
    return () => motion.revert()
  }, [expandedCategory, animationLevel, gridRef, loading])
  const handleExpandedChange = useCallback((key: string, open: boolean) => {
    if (gridRef.current) categoryFrames.current = readCategoryFrames(gridRef.current)
    setExpandedCategory(open ? key : undefined)
  }, [gridRef])
  // 浏览全部时不再显示「浏览 / 已安装」和分类条：已安装有自己的横条，分类在底部快捷入口里。
  const showToolbar = !(seg === 'browse' && category === '全部')
  return <>
    {!loading && showToolbar && <div className="home-toolbar"><SegmentTabs value={seg} onChange={value => controller.setBasePage(value === 'installed' ? 'installed' : 'catalog')} /><CategoryChips categories={categoryKeys.map(label)} value={label(category)} onChange={value => controller.setCategory(categoryKeys.find(key => label(key) === value) ?? '全部')} /></div>}
    <section className="market-catalog" aria-label={seg === 'installed' ? t('market.installedPlugins') : t('market.browse')}>
      <div className="sr-only" aria-live="polite">{loading ? '' : t('market.pluginsCount', { n: list.length })}</div>
      <div className="market-category-list" data-columns={seg === 'browse' && category === '全部' ? 'true' : undefined}
        data-animating={categoryAnimating || undefined}
        ref={gridRef} aria-busy={loading}>
        {loading ? <div className="market-loading" role="status"><span className="market-loading-icon" aria-hidden="true"><PackagePlusIcon size={34} /></span><strong>{t('market.loading')}</strong><span>{t('market.loadingHint')}</span></div>
          : list.length === 0 ? <div className="empty"><strong>{marketError || seg === 'installed' && category === '全部' ? t('market.emptyInstalled') : t('market.emptySearch')}</strong>
            {!marketError && <span>{t('market.emptyHint')}</span>}
            {!marketError && <button className="btn btn-ghost" type="button" onClick={() => { controller.setCategory('全部'); controller.setBasePage('catalog') }}>{t('market.viewAll')}</button>}
          </div>
            : groups.map(group => <MarketCategoryView key={group.key} category={label(group.key)} tint={tint(group.key)} plugins={group.plugins} renderPlugin={renderPlugin}
              expanded={expandedCategory === group.key} onExpandedChange={open => handleExpandedChange(group.key, open)} disabled={categoryAnimating} />)}
      </div>
    </section>
  </>
})

/** Marketplace presentation owned by the compiled default theme package. */
export function DefaultWorkspace({ controller, onCommit }: {
  controller: DefaultWorkspaceController
  onCommit: (state: DefaultWorkspaceState) => void
}) {
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState)
  const workspaceRef = useCatalogLight(state.appearance?.appearance)
  const { t, locale } = useI18n()
  const english = locale === 'en-US'
  const scrollRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const originRef = useRef<{ pluginId: string; element: HTMLElement } | null>(null)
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
  // 远程目录仍在连接时，磁盘快照和已安装插件已经可用。仅在完全没有条目时显示加载提示。
  const marketLoading = state.loading || (state.marketLoading && !plugins.length)
  // 首次市场加载失败时只保留本机已经安装的插件，隐藏缓存中的远程条目。
  const visiblePlugins = useMemo(() => state.marketError ? plugins.filter(plugin => plugin.installed) : plugins, [plugins, state.marketError])
  const seg = state.basePage === 'installed' ? 'installed' : 'browse'
  const searching = state.scope === 'files' || Boolean(state.query.trim() || state.input.length)
  const categoryKeys = useMemo(() => {
    const keys = new Set(visiblePlugins.map(plugin => plugin.category))
    return ['全部', ...Object.keys(CATEGORY_I18N).filter(key => keys.has(key)), ...Array.from(keys).filter(key => !CATEGORY_I18N[key])]
  }, [visiblePlugins])
  const installedPlugins = useMemo(() => visiblePlugins.filter(plugin => plugin.installed), [visiblePlugins])
  const installedCount = installedPlugins.length
  const offlineEmpty = state.marketError && !installedCount
  const countLabel = state.marketError
    ? t('market.installedCount', { n: installedCount })
    : english ? `${visiblePlugins.length} plugins · ${installedCount} installed` : `${visiblePlugins.length} 个插件 · 已安装 ${installedCount} 个`
  const catalogSummary = marketLoading || offlineEmpty ? undefined : state.marketLoading ? t('market.loading') : countLabel
  const openSettings = () => void controller.action({ type: 'openSettings' }).catch(controller.reportError)
  /*
   * 插件扩展卡片：目录项里的 `homeCards` 是插件的声明式入口。
   * 只在「浏览 + 全部分类」时出现，与精选区同一层语义；搜索态下列表被结果替代，这里不再插入。
   * 上限 12 条：再多会把插件目录挤出首屏，而这一区只是快捷入口。
   */
  const homeCardEntries = useMemo<HomeCardEntry[]>(() => visiblePlugins
    .flatMap(plugin => (plugin.homeCards ?? []).map(card => ({ pluginId: plugin.id, pluginName: plugin.name, card })))
    .slice(0, 12), [visiblePlugins])
  const detailOpen = state.route.page === 'detail'
  const detail = detailOpen ? state.detail : undefined
  const carouselItems = useMemo(() => visiblePlugins.filter(plugin => plugin.featured).slice(0, 5), [visiblePlugins])
  const showInstalled = useCallback(() => controller.setBasePage('installed'), [controller])
  const onUpdate = useCallback((pluginId: string) => controller.manage({ type: 'updatePlugin', pluginId }, pluginId), [controller])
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
  useLayoutEffect(() => {
    scrollRef.current?.parentElement?.scrollTo({ top: 0, behavior: 'auto' })
  }, [seg, state.category, searching])
  const catalogReady = !marketLoading && Boolean(state.appearance)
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

  useLayoutEffect(() => { onCommit(state) }, [onCommit, state])

  if (!state.appearance) {
    if (state.loading) return <div className="default-workspace-boot default-workspace-loading" role="status" aria-busy="true">
      <span className="default-workspace-loading-icon" aria-hidden="true"><PackagePlusIcon size={32} /></span>
      <strong>{english ? 'Loading workspace' : '正在加载首页'}</strong>
      <p>{english ? 'Preparing the plugin marketplace' : '正在准备插件市场'}</p>
    </div>
    return <div className="default-workspace-boot"><strong>{english ? 'Workspace is unavailable' : '工作区暂时无法启动'}</strong><p role="alert">{state.message}</p></div>
  }
  return <div ref={workspaceRef} className={`default-workspace${state.appearance.appearance.layout.tabStyle === 'orb' ? ' tab-orb' : ''}`} data-workspace-route={state.route.page}>
    <DefaultThemeBackground appearance={state.appearance.appearance} paused={!state.visible && !prepaint} prepaint={prepaint} />
    {/* 顶部拖拽带：主壳标题栏的 drag 区在首页必须关掉（否则先命中、吞掉首页的点击），
        窗口拖动改由这条带负责。left 让开左上角的按钮簇，两者才不互相吃掉。 */}
    <div className="workspace-drag-band" aria-hidden="true" />
    <WindowControls onControl={controller.windowControl} />
    {/* classic 模式顶部 Tab 条：首页铺满整窗、盖住主壳标题栏，所以自己复刻一条。
        无插件 Tab 时也渲染——组件自带固定的「首页」按钮，与主壳标题栏行为一致。
        orb 模式没有 Tab 条（左侧圆轨就是导航），不渲染。 */}
    {state.tabs && state.tabs.tabStyle === 'classic' && (
      <HomeTabStrip tabs={state.tabs} english={english}
        onHome={() => {
          if (state.route.page !== 'catalog') void controller.navigate({ page: 'catalog' })
          else if (!searching) {
            if (seg === 'installed') controller.setBasePage('catalog')
            if (state.category !== '全部') controller.setCategory('全部')
            scrollRef.current?.parentElement?.scrollTo({ top: 0 })
          }
        }}
        onActivate={tabId => void controller.action({ type: 'tabActivate', tabId }).catch(controller.reportError)}
        onClose={tabId => void controller.action({ type: 'tabClose', tabId }).catch(controller.reportError)} />
    )}
    <section className="page page-home" aria-label={t('nav.market')} data-scrollbar="auto-hide" data-scroll-edge>
      <div className="home-scroll" ref={scrollRef}>
        {/* 标题行始终保留同一份输入控件，切换目录与结果时保留焦点和输入法的合成状态。 */}
        <DefaultWorkspaceSearch state={state} controller={controller} onDetailOrigin={handleDetailOrigin} summary={catalogSummary}>
          <InstallSourceDialog onSubmit={controller.installSource}>
            <button type="button" className="market-icon-btn market-install" title={t('market.installTitle')} aria-label={t('market.installTitle')}><PackagePlusIcon size={17} /></button>
          </InstallSourceDialog>
          <button type="button" className="market-icon-btn market-manage" onClick={controller.openInstallPanel}
            title={t('market.installManager')} aria-label={t('market.installManager')}><DownloadIcon size={17} /></button>
          <button type="button" className="market-icon-btn market-refresh" onClick={() => void controller.refreshCatalog()}
            disabled={state.refreshing} aria-busy={state.refreshing || state.marketLoading}
            title={state.refreshing ? english ? 'Refreshing…' : '正在刷新…' : english ? 'Refresh marketplace' : '刷新市场'}
            aria-label={english ? 'Refresh marketplace' : '刷新插件市场'}><RotateCwIcon size={16} /></button>
        </DefaultWorkspaceSearch>
        {state.message && <div className="market-source-notice default-workspace-notice" role="status"><span>{state.message}</span><button type="button" className="btn btn-ghost btn-sm" onClick={controller.dismissMessage}>{english ? 'Dismiss' : '关闭提示'}</button></div>}
        {offlineEmpty && !searching && <section className="market-offline" aria-label={t('market.offlineTitle')}>
          <div className="market-offline-icon"><DownloadCloudIcon size={36} /></div>
          <h2 aria-live="polite">{t('market.offlineTitle')}</h2>
          <p>{t('market.offlineHint')}</p>
          <div className="market-offline-actions">
            <Button variant="primary" disabled={state.refreshing} onClick={() => void controller.refreshCatalog()}>
              <RotateCwIcon size={16} />{state.refreshing ? t('market.retrying') : t('market.retry')}
            </Button>
            <InstallSourceDialog initialTab="package" onSubmit={controller.installSource}>
              <Button variant="ghost"><PackagePlusIcon size={16} />{t('market.installLocal')}</Button>
            </InstallSourceDialog>
            <Button onClick={openSettings}><SettingsIcon size={16} />{t('nav.settings')}</Button>
          </div>
        </section>}
        {state.marketError && !offlineEmpty && <div className="market-source-notice default-workspace-notice" role="alert">
          <span>{t('market.loadFailed')}</span>
          <button type="button" className="btn btn-ghost btn-sm" disabled={state.refreshing} onClick={() => void controller.refreshCatalog()}>
            {state.refreshing ? t('market.retrying') : t('market.retry')}
          </button>
        </div>}
        {!searching && !marketLoading && !state.marketError && seg === 'browse' && state.category === '全部' && carouselItems.length > 0 && (
          <section className="market-featured" aria-label={english ? 'Recommended by the plugin repository' : '插件仓库推荐'}>
            <div className="market-featured-heading"><h2>{english ? 'Featured' : '精选'}</h2></div>
            <FeaturedCarousel items={carouselItems} onOpen={handleOpen} onDetail={handleDetail} onUpdate={onUpdate}
              paused={detailOpen || !state.visible} continuous={state.appearance.appearance.animation.continuous} mediaVisible={state.visible} prepaint={prepaint} />
          </section>
        )}
        {!searching && !state.loading && !offlineEmpty && seg === 'browse' && <HomeQuickEntries english={english} categories={categoryKeys} activeCategory={state.category}
          cards={state.category === '全部' ? homeCardEntries : []}
          onCategory={key => controller.setCategory(key)}
          onCard={(pluginId, cardId) => void controller.action({ type: 'openHomeCard', pluginId, cardId }).catch(controller.reportError)}
          onOpenSettings={openSettings} />}
        {!searching && !marketLoading && seg === 'browse' && state.category === '全部' && installedPlugins.length > 0 && (
          <InstalledRail plugins={installedPlugins} english={english} onOpen={handleOpen} onShowAll={showInstalled} />
        )}
        {!searching && !offlineEmpty && <DefaultWorkspaceCatalog plugins={visiblePlugins} categoryKeys={categoryKeys} category={state.category} seg={seg}
          animationLevel={state.appearance.appearance.animation.effective}
          loading={marketLoading} marketError={state.marketError} gridRef={gridRef} controller={controller} onOpen={handleOpen}
          onDetail={handleDetail} onUpdate={onUpdate} />}
      </div>
      {detail && <DefaultWorkspaceDetail key={detail.pluginId} state={state} controller={controller} origin={originRef.current?.pluginId === detail.pluginId ? originRef.current.element : null} />}
    </section>
  </div>
}
