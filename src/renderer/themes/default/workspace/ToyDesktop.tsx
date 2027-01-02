// 玩具桌面的旋钮、键帽和小屏共享当前选中项。插件操作统一交给桌面控制器处理。
import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { SettingsIcon } from '@renderer/components/icons'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { EmptySelection, PluginQuickUpdate, PrimaryAction, TileTools } from './DesktopControls'
import { DesktopArt, DesktopIcon } from './DesktopMedia'
import { pickLabel, type DesktopPlugin, type DesktopProps } from './desktop'
import './toyDesktop.css'

function signal(plugin: DesktopPlugin) {
  if (plugin.enabled === false) return 'off'
  if (plugin.launching) return 'launching'
  if (plugin.open) return 'live'
  return plugin.update ? 'update' : 'idle'
}

interface DialProps {
  english: boolean
  name: string
  index: number
  count: number
  angle: number
  onSelect: (index: number) => void
}

/** 旋钮按档位循环，向右或向上拨动一档前进一个插件。指针离开旋钮仍接收本次拖动。 */
function ToyDial({ english, name, index, count, angle, onSelect }: DialProps) {
  const drag = useRef<{ pointerId: number; start: number; index: number; step: number } | null>(null)
  const moved = useRef(false)
  const disabled = count < 2
  const label = english ? 'Select plugin' : '选择插件'
  const hint = english ? 'Click to cycle or drag to select a plugin' : '点按切换插件，或左右拖动选择'

  function start(event: PointerEvent<HTMLDivElement>) {
    if (disabled || !event.isPrimary || event.button !== 0 || event.ctrlKey) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointerId: event.pointerId, start: event.clientX - event.clientY, index, step: 0 }
    moved.current = false
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current
    if (!active || active.pointerId !== event.pointerId || disabled) return
    const step = Math.round((event.clientX - event.clientY - active.start) / 23)
    if (step === active.step) return
    active.step = step
    moved.current = true
    onSelect(active.index + step)
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled || event.altKey || event.metaKey || event.ctrlKey) return
    const targets: Record<string, number> = {
      ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1,
      Home: 0, End: count - 1, Enter: index + 1, ' ': index + 1,
    }
    const target = targets[event.key]
    if (target === undefined) return
    event.preventDefault()
    event.stopPropagation()
    onSelect(target)
  }

  return (
    <div className="toy-rotary" role="slider" tabIndex={disabled ? -1 : 0} aria-disabled={disabled}
      aria-label={label} title={disabled ? undefined : hint} aria-valuemin={1} aria-valuemax={count}
      aria-valuenow={index + 1} aria-valuetext={name}
      style={{ '--toy-angle': angle, '--toy-steps': count } as CSSProperties}
      onPointerDown={start} onPointerMove={move} onLostPointerCapture={() => { drag.current = null }}
      onKeyDown={navigate} onClick={event => {
        if (!disabled && !event.ctrlKey && (!moved.current || event.detail === 0)) onSelect(index + 1)
        moved.current = false
      }}>
      <span className="toy-knob" />
    </div>
  )
}

/** 屏幕固定排版，只交叉切换本页的模型，避免空图和长描述把操作区挤出机身。 */
function ToyMonitor({ items, current, english }: { items: DesktopPlugin[]; current: DesktopPlugin; english: boolean }) {
  const versions = [current.version, current.update && current.latestVersion].filter(Boolean).map(version => 'v' + version)
  const category = [current.categoryLabel, versions.join(' → ')].filter(Boolean).join(' · ')
  return (
    <div className="toy-monitor" data-signal={signal(current)} style={{ '--toy-tint': current.tint } as CSSProperties}>
      <div className="toy-status">
        <span className="toy-category" title={category}>{category}</span>
        {(current.installed || current.busy) && <span className="toy-state">{current.status || (english ? 'Installed' : '已安装')}</span>}
      </div>
      <div className="toy-projector" aria-hidden="true">
        <span className="toy-halo" />
        <span className="toy-orbit" />
        <div className="toy-stage-art">
          {items.map(plugin => (
            <div key={plugin.id} className="toy-model" data-current={current.id === plugin.id}>
              <DesktopArt plugin={plugin} />
            </div>
          ))}
        </div>
      </div>
      <div className="toy-copy" aria-live="polite" aria-atomic="true">
        <strong className="toy-name" title={current.name}>{current.name}</strong>
        <span className="toy-desc" title={current.summary}>{current.summary}</span>
      </div>
    </div>
  )
}

/** 一至三个键帽在横屏上纵排，竖屏时横排，方向键按当前可见列数移动。 */
function navigateKeys(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  if (event.altKey || event.metaKey || event.ctrlKey) return
  const keyboard = event.currentTarget.closest('.toy-keyboard')
  if (!keyboard || !event.key.startsWith('Arrow')) return
  const columns = getComputedStyle(keyboard).gridTemplateColumns.split(' ').length
  const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }
  event.preventDefault()
  event.stopPropagation()
  const triggers = keyboard.querySelectorAll<HTMLButtonElement>('.toy-trigger')
  triggers[index + offsets[event.key]]?.focus({ preventScroll: true })
}

export default function ToyDesktop(props: DesktopProps) {
  const { items, total, title, english } = props
  const [selected, setSelected] = useState({ id: items[0]?.id, angle: 0 })
  const count = items.length
  const index = Math.max(0, items.findIndex(item => item.id === selected.id))
  const current = items[index]
  if (!current) return <EmptySelection english={english} controls={props.controls} />
  const columns = count === 4 ? 2 : Math.min(count, 3)
  const rows = Math.ceil(count / columns)
  const more = english ? 'More actions' : '更多操作'

  // 以最近一次旋钮角度为基准，跨首尾时转到相邻的刻度，不反转一整圈。
  function nearestAngle(position: number) {
    const target = position * 360 / count
    return target + Math.round((selected.angle - target) / 360) * 360
  }
  function select(position: number) {
    const next = ((position % count) + count) % count
    if (next !== index) setSelected({ id: items[next].id, angle: nearestAngle(next) })
  }

  return (
    <div className="toy-stage">
      <div className="toy-deck" data-count={count} style={{ '--toy-columns': columns, '--toy-rows': rows } as CSSProperties}>
        <div className="toy-bolts" aria-hidden="true"><i /><i /><i /><i /></div>
        <div className="toy-panel" onContextMenu={event => props.onMenu(current, event)}>
          <div className="toy-strip">
            <strong><span title={title}>{title}</span><span className="toy-count">{total}</span></strong>
            {props.controls}
            <span className="toy-vents" aria-hidden="true" />
          </div>
          <ToyMonitor items={props.active ? items : [current]} current={current} english={english} />
          <div className="toy-actions">
            <ToyDial english={english} name={current.name} index={index} count={count} angle={nearestAngle(index)} onSelect={select} />
            <PrimaryAction className="toy-launch" desk={props} plugin={current} />
            {current.installed && <IconButton className="toy-info" icon={<SettingsIcon />} label={more + ' · ' + current.name}
              onClick={event => props.onMenu(current, event)} aria-haspopup="menu" />}
          </div>
        </div>
        <div className="toy-keyboard" role="group" aria-label={title}>
          {items.map((plugin, i) => (
            <div key={plugin.id} className="toy-key" data-plugin-card data-pick={plugin.id} data-signal={signal(plugin)} data-current={i === index}
              style={{ '--toy-tint': plugin.tint, '--toy-depth': i % 3 + 1 } as CSSProperties}
              onPointerEnter={() => select(i)} onFocus={() => select(i)}
              onContextMenu={event => { select(i); props.onMenu(plugin, event) }}>
              <Button className="toy-trigger" aria-current={i === index} title={plugin.name}
                aria-label={[plugin.name, plugin.status, !plugin.busy && !plugin.launching && pickLabel(plugin, props)].filter(Boolean).join(' · ')}
                aria-busy={plugin.busy || plugin.launching} disabled={plugin.busy}
                onKeyDown={event => navigateKeys(event, i)} onClick={event => props.onPick(plugin, event.currentTarget)}>
                <span className="toy-keycap">
                  <span className="toy-light" aria-hidden="true" />
                  <span className="toy-icon" aria-hidden="true"><DesktopIcon plugin={plugin} launchTarget /></span>
                  <span className="toy-legend">{plugin.name}</span>
                </span>
              </Button>
              {!props.editing && <PluginQuickUpdate plugin={plugin} english={english} onUpdate={props.onUpdate} />}
              {plugin.installed && <TileTools plugin={plugin} desk={props} />}
            </div>
          ))}
          {Array.from({ length: rows * columns - count }, (_, i) => (
            <span key={`blank-${i}`} className="toy-blank" aria-hidden="true" />
          ))}
        </div>
      </div>
    </div>
  )
}
