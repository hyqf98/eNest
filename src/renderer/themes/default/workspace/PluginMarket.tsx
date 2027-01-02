// 市场复用同一套筛选、图库和安装动作，三种主题布局分别按展窗、货架、展映区的空间分页。
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { EyeIcon } from '@renderer/components/icons'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Select } from '@renderer/components/ui/Select'
import { t } from '@renderer/i18n'
import { marketPlugins, type DesktopPlugin, type DesktopProps } from './desktop'
import { PluginLaunchButton, PluginQuickUpdate } from './DesktopControls'
import { PluginPageDots } from './DesktopPageDots'
import { DesktopIcon } from './DesktopMedia'
import { galleryKey, isCatalogScreenshot, MarketImages } from './marketImages'
import { formatPluginPackageSize } from './pluginPresentation'
import { ProductVisual } from './ProductVisual'
import './market.css'

type MarketActions = Pick<DesktopProps, 'english' | 'onDetail' | 'onLaunch' | 'onUpdate' | 'active' | 'animate'>

export interface MarketProps extends MarketActions {
  plugins: DesktopPlugin[]
  columns?: number
  empty: ReactNode
}

function installationStatus(plugin: DesktopPlugin) {
  return plugin.status || (plugin.installed ? t('plugin.installed') : '')
}

function MarketSpot({ plugin, covers, active, animate, onLaunch, onUpdate, onDetail, english, showcaseCount = 0 }: MarketActions & {
  plugin: DesktopPlugin; covers: MarketImages; showcaseCount?: number
}) {
  const standalone = showcaseCount > 0
  const meta = [
    installationStatus(plugin), plugin.categoryLabel, plugin.version && 'v' + plugin.version,
    formatPluginPackageSize(plugin.packageSize), plugin.author
  ].filter(Boolean).join('  ·  ')
  return <article className="shop-spot" aria-busy={standalone && plugin.launching} style={{ '--t': plugin.tint } as CSSProperties}>
    <div className="shop-preview">
      <ProductVisual plugin={plugin} covers={covers} active={active} instant={!animate} multipleCards={showcaseCount > 1} />
    </div>
    <div className="shop-info">
      <div className="shop-title">
        <span className="shop-logo">
          <DesktopIcon plugin={plugin} launchTarget={standalone} />
          <PluginQuickUpdate plugin={plugin} english={english} onUpdate={onUpdate} />
        </span>
        <h2 title={plugin.name}>{plugin.name}</h2>
      </div>
      {plugin.summary && <p className="shop-summary" title={plugin.summary}>{plugin.summary}</p>}
      <div className="shop-meta" title={meta}>{meta}</div>
      <div className="shop-actions">
        <PluginLaunchButton className="shop-primary" plugin={plugin} onLaunch={onLaunch} />
        <IconButton className="shop-detail" label={(english ? 'Details ' : '查看详情 ') + plugin.name} icon={<EyeIcon />}
          onClick={event => onDetail(plugin, event.currentTarget.closest('article'))} />
      </div>
    </div>
  </article>
}

export default function PluginMarket({ plugins, columns, empty, ...actions }: MarketProps) {
  const { english, onDetail, onLaunch } = actions
  const [group, setGroup] = useState('all')
  const [selected, select] = useState<string>()
  const [start, setStart] = useState(0)
  const [capacity, setCapacity] = useState(12)
  const [previewColumns, setPreviewColumns] = useState(0)
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || !document.hidden)
  const listRef = useRef<HTMLDivElement>(null)
  const hover = useRef<number>()
  const cancelHover = () => window.clearTimeout(hover.current)
  const available = useMemo(() => marketPlugins(plugins), [plugins])
  const categories = new Map(available.map(plugin => ['category:' + plugin.category, plugin.categoryLabel]))
  const currentGroup = categories.has(group) ? group : 'all'
  const results = currentGroup === 'all' ? available : available.filter(plugin => 'category:' + plugin.category === group)
  const pages = Math.ceil(results.length / capacity)
  const pageAt = (offset: number) => Math.max(0, Math.min(pages - 1, Math.floor(offset / capacity)))
  const page = pageAt(start)
  const cards = results.slice(page * capacity, (page + 1) * capacity)
  const current = cards.find(plugin => plugin.id === selected) ?? cards[0]
  const hasList = Boolean(current)
  const showcase = previewColumns > 0 && cards.length <= 3
  const active = actions.active && visible
  // 列表随运行状态、焦点频繁刷新。只在本页资源变化时替换封面，切换选中卡片沿用同一批图。
  const pageKey = JSON.stringify(cards.map(galleryKey))
  const covers = useMemo(() => new MarketImages(cards.flatMap(plugin => {
    const url = plugin.screenshots?.[0]?.trim()
    return url && isCatalogScreenshot(plugin.id, url) ? [url] : []
  }), 2), [pageKey])
  useLayoutEffect(() => {
    const sync = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [])

  useLayoutEffect(() => {
    if (!active) return
    // 先按实际网格测出每页容量，避免把初始占位页的额外图片也加入队列。
    const frame = requestAnimationFrame(() => covers.start())
    return () => {
      cancelAnimationFrame(frame)
      cancelHover()
      covers.clear()
    }
  }, [active, covers])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list || !actions.active) return
    const measure = () => {
      const style = getComputedStyle(list)
      // 网格的实际列数已经合并用户上限与窗口可用宽度，沿用同一个结果计算分页。
      const tracks = style.gridTemplateColumns.split(' ').length
      const rows = Number(style.getPropertyValue('--shop-rows'))
      if (rows) setCapacity(tracks * rows)
      // 独立预览卡可铺满整页，单独按窗口和用户上限排版，不反过来影响分页容量。
      const previews = Number(style.getPropertyValue('--shop-preview-columns'))
      setPreviewColumns(Math.min(previews, columns ?? previews))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => { observer.disconnect(); cancelHover() }
  }, [hasList, actions.active, columns])

  useLayoutEffect(() => {
    if (!actions.active || pages < 2) return
    const leaf = listRef.current?.closest<HTMLElement>('.desktop-leaf')
    if (!leaf) return
    let lastTime = 0
    let distance = 0
    let turned = false
    const onWheel = (event: WheelEvent) => {
      if (!event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('dialog')) return
      // 部分平台把 Shift + 滚轮转成横向输入。首尾和惯性期间也要拦住外层的纵向切屏。
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      if (!delta) return
      event.preventDefault()
      // 同一次滑动只翻一页，停顿或反向后再累计。翻页本身不重置手势。
      if (event.timeStamp - lastTime > 160 || distance * delta < 0) {
        distance = 0
        turned = false
      }
      lastTime = event.timeStamp
      if (turned) return
      const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? leaf.clientWidth : 1
      distance += delta * unit
      if (Math.abs(distance) < 24) return
      turned = true
      const direction = Math.sign(distance)
      cancelHover()
      setStart(previous => {
        const next = pageAt(previous) + direction
        return next < 0 || next >= pages ? previous : next * capacity
      })
    }
    leaf.addEventListener('wheel', onWheel, { passive: false })
    return () => leaf.removeEventListener('wheel', onWheel)
  }, [actions.active, currentGroup, pages, capacity])

  return <>
    <div className="plugin-market">
      <header className="shop-head">
        <h1>{english ? 'Marketplace' : '插件市场'}{hasList && <span>{results.length}</span>}</h1>
        {hasList && <Select value={currentGroup} ariaLabel={english ? 'Category' : '市场分类'} className="desk-select"
          options={[{ value: 'all', label: english ? 'All' : '全部分类' }, ...Array.from(categories, ([value, label]) => ({ value, label }))]}
          onChange={value => { cancelHover(); setGroup(value); setStart(0) }} />}
      </header>
      {hasList ? <div className="shop-floor" data-showcase={showcase || undefined}>
        {!showcase && <MarketSpot plugin={current} {...actions} active={active} covers={covers} />}
        <div className="shop-list" ref={listRef}>
          {showcase ? <div className="shop-showcase" style={{ '--count': cards.length } as CSSProperties}
            data-stacked={cards.length > previewColumns || undefined}>
            {cards.map(plugin => <MarketSpot key={plugin.id} plugin={plugin} showcaseCount={cards.length} {...actions}
              active={active} covers={covers} animate={actions.animate && cards.length === 1} />)}
          </div> : cards.map(plugin => <article key={plugin.id} data-pick={plugin.id} className="shop-card" data-current={current.id === plugin.id}
            data-launchable={plugin.installed && plugin.enabled && !plugin.busy && !plugin.launching || undefined}
            aria-busy={plugin.launching} style={{ '--t': plugin.tint } as CSSProperties} onPointerEnter={event => {
              if (!active || event.pointerType !== 'mouse') return
              cancelHover()
              covers.prioritize(plugin.screenshots?.[0]?.trim())
              hover.current = window.setTimeout(() => select(plugin.id), 110)
            }} onPointerLeave={cancelHover} onFocus={() => {
              if (!active) return
              cancelHover()
              covers.prioritize(plugin.screenshots?.[0]?.trim())
              select(plugin.id)
            }}>
            <button type="button" className="shop-hit" aria-label={(english ? 'Details ' : '查看详情 ') + plugin.name}
              title={plugin.installed && plugin.enabled ? undefined : [plugin.name, plugin.summary].filter(Boolean).join(' · ')}
              onClick={event => onDetail(plugin, event.currentTarget.closest('article'))}>
              <span className="shop-logo"><DesktopIcon plugin={plugin} launchTarget /></span>
              <span className="shop-copy"><strong>{plugin.name}</strong>
                <small>{[installationStatus(plugin), plugin.categoryLabel,
                  formatPluginPackageSize(plugin.packageSize) || plugin.version && 'v' + plugin.version].filter(Boolean).join(' · ')}</small>
                {plugin.summary && <span className="shop-description">{plugin.summary}</span>}
              </span>
            </button>
            <PluginQuickUpdate plugin={plugin} english={english} onUpdate={actions.onUpdate} />
            {!plugin.launching && <PluginLaunchButton className="shop-add" plugin={plugin} onLaunch={onLaunch} />}
          </article>)}
        </div>
      </div> : empty}
    </div>
    {pages > 1 && <PluginPageDots label={english ? 'Marketplace pages' : '插件市场分页'}
      english={english} page={page} count={pages} onChange={next => { cancelHover(); setStart(next * capacity) }} />}
  </>
}
