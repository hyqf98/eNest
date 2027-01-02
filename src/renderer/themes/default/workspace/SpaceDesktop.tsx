// 玻璃面板、插图和反光各用一层位移，外层按钮与操作热区始终保持原位。
import type { CSSProperties } from 'react'
import sky from '@renderer/themes/default/scenery/cloud-whale.webp?url'
import whale from '@renderer/themes/default/scenery/sky-whale.webp?url'
import { pickLabel, type DesktopPlugin, type DesktopProps } from './desktop'
import { DesktopArt, DesktopIcon, DesktopShot } from './DesktopMedia'
import { EmptySelection, PluginQuickUpdate, TileTools } from './DesktopControls'
import { formatPluginPackageSize } from './pluginPresentation'
import './spaceDesktop.css'

const palette = ['#584bde', '#8b6ff3', '#f584c6', '#fc7475', '#ffa453', '#ffda72']

function SpaceArt({ plugin }: { plugin: DesktopPlugin }) {
  switch (plugin.illustration) {
    case 'landscape':
      return <>
        <span className="space-sky"><img src={sky} alt="" /></span>
        <span className="space-whale"><img src={whale} alt="" /></span>
        <span className="space-shade" />
      </>
    case 'timer':
      return <span className="space-clock"><span className="space-ring" /><span className="space-time">25:00</span></span>
    case 'palette':
      return <span className="space-fan">{palette.map((color, index) =>
        <i key={color} style={{ '--tint': color, '--angle': index - 2.5 } as CSSProperties} />)}</span>
    default:
      if (!plugin.illustration && plugin.screenshots?.length) return <span className="space-shot"><DesktopShot plugin={plugin} /></span>
      return <span className="space-model"><DesktopArt plugin={plugin} /></span>
  }
}

/** 短说明可补充两个功能标签，长简介尽量在短语边界收尾。悬停仍可查看完整介绍。 */
function SpaceSummary({ plugin }: { plugin: DesktopPlugin }) {
  const summary = plugin.homeCards?.[0]?.explain?.trim() || plugin.summary || plugin.author
  if (!summary) return null
  const intro = summary.split(/[。；：\n]/u, 1)[0].trim() || summary
  const text = intro.length <= 20 ? intro : intro.match(/^.{5,19}\S(?=[，、]|\s*\/ )/u)?.[0] ?? intro
  const tags = intro.length <= 10 && plugin.tags
    ?.filter(tag => tag !== plugin.category && !plugin.name.includes(tag) && !intro.includes(tag))
    .slice(0, 2).join(' · ')
  return <span className="space-summary">{text}{tags && <span>{tags}</span>}</span>
}

function SpaceTile({ plugin, desk, index }: { plugin: DesktopPlugin; desk: DesktopProps; index: number }) {
  const big = index < 3
  const action = pickLabel(plugin, desk)
  const label = action + ' ' + plugin.name
  const version = plugin.version && 'v' + plugin.version
  const size = formatPluginPackageSize(plugin.packageSize)
  const changing = desk.editing && plugin.update && !plugin.busy
  const release = changing ? [version, plugin.latestVersion].filter(Boolean).join(' → ') : version
  const detail = desk.editing ? release || size : size || release
  const status = changing && desk.english && plugin.enabled && !plugin.open ? 'Update' : plugin.status || plugin.categoryLabel
  const tag = big && plugin.tags?.find(item => item !== plugin.category && item !== plugin.name)
  const meta = desk.editing ? [status, detail, plugin.author] : [status, tag || version]
  const signal = Boolean(plugin.status) || undefined
  const tooltip = [label, plugin.summary, plugin.status !== action && plugin.status, plugin.categoryLabel, release, size]
    .filter(Boolean).join(' · ')
  return <article className={big ? 'space-item feature' : 'space-item small'} data-pick={plugin.id}
    data-enabled={plugin.enabled} data-motif={big ? plugin.illustration : undefined} data-plugin-card
    style={{ '--t': plugin.tint, '--layer': index % 3 + 1, '--idx': index } as CSSProperties}
    onContextMenu={event => desk.onMenu(plugin, event)}>
    <div className="space-glass" aria-hidden="true">
      {big && <span className="space-art"><SpaceArt plugin={plugin} /></span>}
      <span className="space-glint" />
    </div>
    <button className="space-hit" type="button" disabled={plugin.busy} aria-busy={plugin.busy || plugin.launching} aria-label={label}
      title={tooltip} onClick={event => desk.onPick(plugin, event.currentTarget)}>
      <span className="space-label">
        <span className="space-icon"><DesktopIcon plugin={plugin} launchTarget /></span>
        <span className="space-copy">
          <strong>{plugin.name}</strong>
          {big ? <small data-signal={signal}>{meta.filter(Boolean).join(' · ')}</small> : <SpaceSummary plugin={plugin} />}
        </span>
        {!big && <span className="space-facts">
          <span data-signal={signal}>{status}</span>
          {detail && <span>{detail}</span>}
        </span>}
      </span>
    </button>
    {!desk.editing && <PluginQuickUpdate plugin={plugin} english={desk.english} onUpdate={desk.onUpdate} />}
    <TileTools plugin={plugin} desk={desk} />
  </article>
}

export default function SpaceDesktop(desk: DesktopProps) {
  const tiles = desk.items.map((plugin, index) => <SpaceTile key={plugin.id} plugin={plugin} desk={desk} index={index} />)
  return <div className="space-wrap">
    <div className="space-inner" data-count={tiles.length}>
      <header className="space-heading">
        <h1 className="space-title">{desk.title}<span>{desk.total}</span></h1>
        {desk.controls}
      </header>
      {tiles.length === 0 ? <EmptySelection english={desk.english} /> : <div className="space-grid">
        <div className="space-high">{tiles.slice(0, 3)}</div>
        {tiles.length > 3 && <div className="space-low" style={{ '--low': tiles.length - 3 } as CSSProperties}>{tiles.slice(3)}</div>}
      </div>}
    </div>
  </div>
}
