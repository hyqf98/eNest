// 市场复用同一套筛选、图库和安装动作，三种主题布局分别按展窗、货架、展映区的空间分页。
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { EyeIcon, PlusIcon } from '@renderer/components/icons'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Select } from '@renderer/components/ui/Select'
import { useI18n } from '@renderer/hooks/useI18n'
import { marketPlugins, type DesktopPlugin, type DesktopProps } from './desktop'
import { Pager } from './DesktopControls'
import { DesktopIcon } from './DesktopMedia'
import { formatPluginPackageSize } from './pluginPresentation'
import { ProductVisual } from './ProductVisual'
import './market.css'

type MarketActions = Pick<DesktopProps, 'english' | 'onDetail' | 'onLaunch' | 'active' | 'animate'>

export interface MarketProps extends MarketActions {
  plugins: DesktopPlugin[]
  columns?: number
  loading: boolean
}

function MarketSpot({ plugin, active, animate, onLaunch, onDetail, english }: MarketActions & { plugin: DesktopPlugin }) {
  const meta = [plugin.categoryLabel, plugin.version && 'v' + plugin.version, formatPluginPackageSize(plugin.packageSize), plugin.author]
    .filter(Boolean).join('  ·  ')
  return <article className="shop-spot" style={{ '--t': plugin.tint } as CSSProperties}>
    <div className="shop-preview">
      <ProductVisual plugin={plugin} active={active} instant={!animate} />
    </div>
    <div className="shop-info">
      <div className="shop-title"><span className="shop-logo"><DesktopIcon plugin={plugin} /></span><h2 title={plugin.name}>{plugin.name}</h2></div>
      {plugin.summary && <p className="shop-summary" title={plugin.summary}>{plugin.summary}</p>}
      <div className="shop-meta" title={meta}>{meta}</div>
      <div className="shop-actions">
        <IconButton className="shop-primary" label={plugin.actionLabel + ' ' + plugin.name} icon={<PlusIcon />}
          aria-busy={plugin.busy} disabled={plugin.busy} onClick={() => onLaunch(plugin)} />
        <IconButton className="shop-detail" label={(english ? 'Details ' : '查看详情 ') + plugin.name} icon={<EyeIcon />}
          onClick={event => onDetail(plugin, event.currentTarget.closest('article'))} />
      </div>
    </div>
  </article>
}

export default function PluginMarket({ plugins, columns, loading, ...actions }: MarketProps) {
  const { t } = useI18n()
  const { english, onDetail, onLaunch } = actions
  const [group, setGroup] = useState('all')
  const [selected, select] = useState<string>()
  const [start, setStart] = useState(0)
  const [capacity, setCapacity] = useState(12)
  const [previewColumns, setPreviewColumns] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const hover = useRef<number>()
  const cancelHover = () => window.clearTimeout(hover.current)
  const available = useMemo(() => marketPlugins(plugins), [plugins])
  const categories = new Map(available.map(plugin => ['category:' + plugin.category, plugin.categoryLabel]))
  const currentGroup = categories.has(group) ? group : 'all'
  const results = currentGroup === 'all' ? available : available.filter(plugin => 'category:' + plugin.category === group)
  const pages = Math.ceil(results.length / capacity)
  const page = Math.max(0, Math.min(pages - 1, Math.floor(start / capacity)))
  const cards = results.slice(page * capacity, (page + 1) * capacity)
  const current = cards.find(plugin => plugin.id === selected) ?? cards[0]
  const hasList = Boolean(current)
  const showcase = previewColumns > 0 && cards.length <= 3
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
  return <div className="plugin-market">
    <header className="shop-head">
      <h1>{english ? 'Marketplace' : '插件市场'}{hasList && <span>{results.length}</span>}</h1>
      {hasList && <>
        <Pager page={page} count={pages} english={english} onChange={next => setStart(next * capacity)} />
        <Select value={currentGroup} ariaLabel={english ? 'Category' : '市场分类'} className="desk-select"
          options={[{ value: 'all', label: english ? 'All' : '全部分类' }, ...Array.from(categories, ([value, label]) => ({ value, label }))]}
          onChange={value => { setGroup(value); setStart(0) }} />
      </>}
    </header>
    {hasList ? <div className="shop-floor" data-showcase={showcase || undefined}>
      {!showcase && <MarketSpot plugin={current} {...actions} />}
      <div className="shop-list" ref={listRef}>
        {showcase ? <div className="shop-showcase" style={{ '--count': cards.length } as CSSProperties}
          data-stacked={cards.length > previewColumns || undefined}>
          {cards.map(plugin => <MarketSpot key={plugin.id} plugin={plugin} {...actions} animate={actions.animate && cards.length === 1} />)}
        </div> : cards.map(plugin => <article key={plugin.id} data-pick={plugin.id} className="shop-card" data-current={current.id === plugin.id}
          style={{ '--t': plugin.tint } as CSSProperties} onPointerEnter={event => {
            if (event.pointerType !== 'mouse') return
            cancelHover()
            hover.current = window.setTimeout(() => select(plugin.id), 110)
          }} onPointerLeave={cancelHover} onFocus={() => { cancelHover(); select(plugin.id) }}>
          <button type="button" className="shop-hit" title={[plugin.name, plugin.summary].filter(Boolean).join(' · ')}
            onClick={event => onDetail(plugin, event.currentTarget.closest('article'))}>
            <span className="shop-logo"><DesktopIcon plugin={plugin} /></span>
            <span className="shop-copy"><strong>{plugin.name}</strong>
              <small>{[plugin.categoryLabel, formatPluginPackageSize(plugin.packageSize) || plugin.version && 'v' + plugin.version].filter(Boolean).join(' · ')}</small>
              {plugin.summary && <span className="shop-description">{plugin.summary}</span>}
            </span>
          </button>
          <IconButton className="shop-add" icon={<PlusIcon size={16} />} disabled={plugin.busy} aria-busy={plugin.busy}
            label={plugin.actionLabel + ' ' + plugin.name} onClick={() => onLaunch(plugin)} />
        </article>)}
      </div>
    </div> : <div className="desk-empty" role="status">
      <strong>{loading ? t('market.loading') : english ? 'No more plugins to install' : '暂无可安装的插件'}</strong>
    </div>}
  </div>
}
