/** 沉浸大屏只挂载当前和正在退场的预览，底部的插件轨道独立横向滚动。 */
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { ChevronLeftIcon, ChevronRightIcon, EyeIcon, SettingsIcon } from '@renderer/components/icons'
import { IconButton } from '@renderer/components/ui/IconButton'
import { useHorizontalRail } from '@renderer/themes/default/chrome/useHorizontalRail'
import { DesktopArt, DesktopIcon, DesktopShot } from './DesktopMedia'
import { EmptySelection, PluginQuickUpdate, PluginSwitch, PrimaryAction } from './DesktopControls'
import { pickLabel, type DesktopPlugin, type DesktopProps } from './desktop'
import { formatPluginPackageSize } from './pluginPresentation'
import './cinemaDesktop.css'
import './cinemaDock.css'

function CinemaActions({ plugin, desk }: { plugin: DesktopPlugin; desk: DesktopProps }) {
  const { editing, english, onMenu } = desk
  const launching = !editing && desk.items.length === 1 && plugin.launching
  return (
    <div className="cinema-actions">
      <PrimaryAction className={`cinema-float cinema-play${launching ? ' enest-launching' : ''}`} plugin={plugin} desk={desk} />
      {plugin.installed && <IconButton className="cinema-float cinema-menu" aria-haspopup="menu" icon={<SettingsIcon />}
        label={(english ? 'More actions for ' : '更多操作，') + plugin.name}
        disabled={plugin.busy} onClick={event => onMenu(plugin, event)} />}
      {editing && <PluginSwitch plugin={plugin} desk={desk} />}
    </div>
  )
}

function CinemaText({ plugin, desk }: { plugin: DesktopPlugin; desk: DesktopProps }) {
  const size = formatPluginPackageSize(plugin.packageSize)
  const tags = plugin.tags?.filter(tag => tag && tag !== plugin.category && !plugin.summary.includes(tag)).slice(0, 2) ?? []
  const byline = [plugin.author, size, ...tags].filter(value => value && value !== plugin.summary).join(' · ')
  return (
    <div className="cinema-text">
      <div className="cinema-meta">
        <span className="cinema-icon">
          <DesktopIcon plugin={plugin} />
          {!desk.editing && <PluginQuickUpdate plugin={plugin} english={desk.english} onUpdate={desk.onUpdate} />}
        </span>
        {plugin.categoryLabel && <span title={plugin.categoryLabel}>{plugin.categoryLabel}</span>}
        {plugin.version && <span title={plugin.version}>v{plugin.version}</span>}
        {plugin.status && <span className="cinema-status">{plugin.status}</span>}
      </div>
      <h2 title={plugin.name} data-long={Array.from(plugin.name).length > 5}>{plugin.name}</h2>
      {plugin.summary && <p title={plugin.summary}>{plugin.summary}</p>}
      {byline && <div className="cinema-byline" title={byline}>{byline}</div>}
    </div>
  )
}

function CinemaLens({ plugin }: { plugin: DesktopPlugin }) {
  return (
    <span className="cinema-lens" aria-hidden="true">
      <span className="cinema-depth" />
      <span className="cinema-frame">
        <span className="cinema-shine"><DesktopShot plugin={plugin} /></span>
        <span className="cinema-preview-icon"><EyeIcon size={20} /></span>
      </span>
      <span className="cinema-object"><DesktopArt plugin={plugin} /></span>
    </span>
  )
}

/** 蒙版只作用在还能继续滚动的一侧，选中项始终可以完整进入可视区域。 */
function syncEdges(track: HTMLDivElement) {
  track.toggleAttribute('data-fade-left', track.scrollLeft > 1)
  track.toggleAttribute('data-fade-right', track.scrollWidth - track.clientWidth - track.scrollLeft > 1)
}

function revealEntry(entry: HTMLElement | null) {
  const track = entry?.parentElement
  if (!entry || !(track instanceof HTMLDivElement)) return
  const gutter = Math.min(entry.offsetWidth * .55, track.clientWidth * .14)
  const start = entry.offsetLeft - gutter
  const end = entry.offsetLeft + entry.offsetWidth + gutter - track.clientWidth
  if (track.scrollLeft > start) track.scrollLeft = start
  else if (track.scrollLeft < end) track.scrollLeft = end
  syncEdges(track)
}

interface CinemaEntryProps extends Pick<DesktopProps, 'onMenu' | 'onPick' | 'english' | 'onUpdate' | 'editing'> {
  plugin: DesktopPlugin
  action: string
  selected: boolean
  select: (id: string) => void
}

/** 轨道可以有数百个插件。预览切换时只更新相邻两次选择涉及的图标。 */
const CinemaEntry = memo(function CinemaEntry({ plugin, selected, action, select, onPick, onMenu, english, onUpdate, editing }: CinemaEntryProps) {
  const busy = plugin.busy || plugin.launching
  const label = [plugin.name, plugin.status, busy ? '' : action].filter(Boolean).join(' · ')
  return (
    <div className="cinema-slot" data-pick={plugin.id} data-current={selected}
      onPointerMove={event => {
        if (!selected && !event.buttons && event.pointerType !== 'touch') select(plugin.id)
      }}
      onFocus={event => {
        if (!event.target.matches(':focus-visible')) return
        select(plugin.id)
        revealEntry(event.currentTarget)
      }}>
      <button type="button" className="cinema-entry" data-enabled={plugin.enabled !== false}
        data-opened={plugin.open} data-updatable={plugin.update} title={label} aria-label={label}
        aria-current={selected} aria-disabled={plugin.busy} aria-busy={busy} tabIndex={selected ? 0 : -1}
        onContextMenu={event => {
          select(plugin.id)
          onMenu(plugin, event)
        }}
        onClick={event => {
          select(plugin.id)
          if (plugin.busy) return
          revealEntry(event.currentTarget.parentElement)
          onPick(plugin, event.currentTarget)
        }}>
        <span className="cinema-tile">
          <DesktopIcon plugin={plugin} launchTarget />
        </span>
        <span className="cinema-label">{plugin.name}</span>
      </button>
      {!editing && <PluginQuickUpdate plugin={plugin} english={english} onUpdate={onUpdate} tabIndex={selected ? 0 : -1} />}
    </div>
  )
})

const CinemaDock = memo(function CinemaDock({ desk, index, select }: {
  desk: DesktopProps; index: number; select: (id: string) => void
}) {
  const { active, items, english, onMenu, onPick } = desk
  const trackRef = useHorizontalRail(active)

  useLayoutEffect(() => {
    const track = trackRef.current
    if (!active || !track) return
    const reveal = () => revealEntry(track.querySelector<HTMLElement>('.cinema-slot[data-current="true"]'))
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(track)
    if (track.firstElementChild) observer.observe(track.firstElementChild)
    return () => observer.disconnect()
  }, [active, items.length, items[0].id, trackRef])

  const move = (target: number, focus = false) => {
    const next = (target + items.length) % items.length
    const track = trackRef.current
    const entry = track?.children[next]
    if (!(entry instanceof HTMLElement)) return
    select(items[next].id)
    revealEntry(entry)
    if (focus) entry.querySelector<HTMLButtonElement>('.cinema-entry')?.focus({ preventScroll: true })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return
    const focused = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-pick]')?.dataset.pick : undefined
    const start = focused ? items.findIndex(plugin => plugin.id === focused) : index
    const positions = { ArrowLeft: start - 1, ArrowRight: start + 1, Home: 0, End: items.length - 1 }
    const next = positions[event.key as keyof typeof positions]
    if (next === undefined) return
    event.preventDefault()
    event.stopPropagation()
    move(next, true)
  }

  return (
    <div className="cinema-dock" role="group" aria-label={desk.title} onKeyDown={onKeyDown}>
      {items.length > 2 && <IconButton className="cinema-float cinema-step" icon={<ChevronLeftIcon />}
        label={english ? 'Previous plugin' : '上一个插件'} onClick={() => move(index - 1)} />}
      <div className="cinema-track" ref={trackRef} onScroll={active ? event => syncEdges(event.currentTarget) : undefined}>
        {items.map((plugin, i) => (
          <CinemaEntry key={plugin.id} plugin={plugin} selected={i === index} select={select}
            action={pickLabel(plugin, desk)} onMenu={onMenu} onPick={onPick}
            english={english} onUpdate={desk.onUpdate} editing={desk.editing} />
        ))}
      </div>
      {items.length > 2 && <IconButton className="cinema-float cinema-step" icon={<ChevronRightIcon />}
        label={english ? 'Next plugin' : '下一个插件'} onClick={() => move(index + 1)} />}
    </div>
  )
})

export default function CinemaDesktop(props: DesktopProps) {
  const { active, items, onDetail, onMenu, english } = props
  const [selection, setSelection] = useState({ id: items[0]?.id, previous: '', direction: 1 })
  const retiring = useRef<HTMLSpanElement>(null)
  // 在列表发生变化时重建索引，连续划过轨道无需逐次扫描整个目录。
  const positions = useMemo(() => new Map(items.map((plugin, i) => [plugin.id, i])), [items])
  const index = positions.get(selection.id) ?? 0
  const current = items[index]
  const previous = active && current?.id === selection.id && items[positions.get(selection.previous) ?? -1]
  const select = useCallback((id: string) => {
    setSelection(last => {
      if (last.id === id) return last
      const from = positions.get(last.id) ?? 0
      const to = positions.get(id) ?? 0
      return { id, previous: active && from !== to ? items[from].id : '', direction: to < from ? -1 : 1 }
    })
  }, [items, positions, active])

  // 移动旧画面时沿用同一个截图节点。减少动态时没有退场动画，立即卸载旧节点。
  useLayoutEffect(() => {
    if (!selection.previous) return
    const finish = () => setSelection(last => last === selection ? { ...last, previous: '' } : last)
    const animation = retiring.current?.getAnimations()[0]
    if (!animation) {
      finish()
      return
    }
    animation.addEventListener('finish', finish)
    animation.addEventListener('cancel', finish)
    return () => {
      animation.removeEventListener('finish', finish)
      animation.removeEventListener('cancel', finish)
    }
  }, [selection, previous])

  if (!current) return <EmptySelection english={english} controls={props.controls} />
  const detailsLabel = english ? `View details for ${current.name}` : `查看${current.name}详情`
  return (
    <section className="cinema-home" data-single={items.length === 1} aria-label={props.title}
      style={{ '--cinema-color': current.tint, '--cinema-direction': selection.direction } as CSSProperties}>
      <div className="cinema-display" tabIndex={-1} onContextMenu={event => onMenu(current, event)}>
        <div className="cinema-copy">
          <header className="cinema-heading">
            <h1>{props.title}<span>{props.total}</span></h1>
            {props.controls}
          </header>
          <CinemaText key={current.id} plugin={current} desk={props} />
          <CinemaActions plugin={current} desk={props} />
        </div>
        <button type="button" className="cinema-stage" aria-label={detailsLabel} title={detailsLabel}
          disabled={current.busy} onClick={event => onDetail(current, event.currentTarget)}>
          {previous && (
            <span key={previous.id} ref={retiring} className="cinema-outgoing">
              <CinemaLens plugin={previous} />
            </span>
          )}
          <span key={current.id} className="cinema-current"><CinemaLens plugin={current} /></span>
        </button>
      </div>
      {items.length > 1 && <CinemaDock desk={props} index={index} select={select} />}
    </section>
  )
}
