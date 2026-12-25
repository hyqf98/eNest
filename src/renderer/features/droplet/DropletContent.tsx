/** 一层可独立测量和滚动的消息与活动。插件只提供经宿主核验的文字、图标和动作句柄。 */
import { useState, type CSSProperties } from 'react'
import { ActivityIcon, AlertIcon, CheckIcon, ChevronRightIcon, ChevronUpIcon, XIcon } from '@renderer/components/icons'
import { Button } from '@renderer/components/ui/Button'
import type { DropletActivityItem, DropletLevel, DropletMessageItem, DropletRequest, DropletState } from '@shared/types/droplet'

const TEXT = {
  'zh-CN': {
    close: '关闭', open: '打开插件', ongoing: '进行中', indeterminate: '处理中',
    compact: '收起', expand: '展开', openFailed: '打开失败，请点击重试',
    info: '消息', success: '成功', warn: '提醒', error: '错误'
  },
  'en-US': {
    close: 'Dismiss', open: 'Open plugin', ongoing: 'Ongoing', indeterminate: 'Working',
    compact: 'Collapse', expand: 'Expand', openFailed: 'Could not open. Click to retry.',
    info: 'Information', success: 'Success', warn: 'Warning', error: 'Error'
  }
} as const

const LEVEL_ICON = { success: CheckIcon, error: XIcon, warn: AlertIcon, info: AlertIcon }

function MessageMark({ level, icon }: { level: DropletLevel; icon?: string }) {
  const [failed, setFailed] = useState<string>()
  const Glyph = LEVEL_ICON[level]
  const showIcon = !!icon && failed !== icon
  return (
    <span className="droplet-mark" aria-hidden="true" data-icon={showIcon || undefined}>
      {showIcon && <img src={icon} alt="" draggable={false} onError={() => setFailed(icon)} />}
      <span className="droplet-symbol"><Glyph strokeWidth={3} /></span>
    </span>
  )
}

function ActivityMark({ item, label }: { item: DropletActivityItem; label: string }) {
  const [failed, setFailed] = useState<string>()
  const progress = item.progress
  return (
    <span className="droplet-mark" role="progressbar" aria-label={item.title} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}
      aria-valuetext={progress === null ? label : undefined}>
      <span className="droplet-liquid" aria-hidden="true" style={{ '--fill': (progress ?? .5) * 100 + '%' } as CSSProperties} />
      <svg className="droplet-ring" viewBox="0 0 40 40" fill="none" strokeWidth="2.6" aria-hidden="true">
        <circle cx="20" cy="20" r="18" stroke="currentColor" opacity=".2" />
        <circle className="droplet-progress" cx="20" cy="20" r="18" pathLength="100" stroke="currentColor"
          strokeLinecap="round" strokeDasharray="100" strokeDashoffset={progress === null ? 74 : (1 - progress) * 100} />
      </svg>
      {item.icon && item.icon !== failed
        ? <img src={item.icon} alt="" draggable={false} onError={() => setFailed(item.icon)} />
        : <ActivityIcon size={20} strokeWidth={2.3} />}
    </span>
  )
}

interface ContentProps {
  state: DropletState
  compact?: string
  outgoing?: boolean
  request: (action: DropletRequest) => Promise<boolean>
  toggle: (handle: string) => void
}

export function DropletContent({ state, compact, outgoing, request, toggle }: ContentProps) {
  const text = TEXT[state.locale]
  const message = state.messages[0]
  const [opening, setOpening] = useState<string>()
  const [failed, setFailed] = useState<string>()
  const activate = async (item: DropletMessageItem | DropletActivityItem) => {
    if (!item.actionable) { toggle(item.handle); return }
    if (opening) return
    setOpening(item.handle)
    setFailed(undefined)
    const ok = await request({ type: 'open', handle: item.handle })
    setOpening(undefined)
    if (!ok) setFailed(item.handle)
    else if ('progress' in item) toggle(item.handle)
  }
  const action = (item: DropletMessageItem | DropletActivityItem) => (
    <Button className="droplet-open" disabled={outgoing || !!opening}
      aria-label={[item.actionable ? text.open : text.compact, item.pluginName, item.title || ('body' in item ? item.body.slice(0, 80) : '')].join(' · ')}
      aria-expanded={item.actionable ? undefined : true} onClick={() => void activate(item)}>
      {item.actionable ? <ChevronRightIcon size={15} /> : <ChevronUpIcon size={15} />}
    </Button>
  )
  const selected = compact && (message?.handle === compact ? message : state.activities.find(item => item.handle === compact))
  if (selected) {
    const activity = 'progress' in selected
    return (
      <div className="droplet-content droplet-compact" data-droplet-content={outgoing ? 'out' : 'in'} aria-hidden={outgoing}>
        <Button className={activity ? 'droplet-activity' : 'droplet-message'} disabled={outgoing}
          data-level={activity ? undefined : selected.level} data-unknown={activity && selected.progress === null || undefined}
          aria-expanded={false} aria-label={`${text.expand} · ${selected.title || selected.pluginName}`} onClick={() => toggle(selected.handle)}>
          {activity ? <ActivityMark item={selected} label={text.indeterminate} /> : <MessageMark level={selected.level} icon={selected.icon} />}
          <span className="droplet-compact-title">{selected.title || selected.pluginName}</span>
          {activity && selected.progress !== null && <span className="droplet-percent">{Math.round(selected.progress * 100)}%</span>}
          <ChevronUpIcon className="droplet-expand" size={14} />
        </Button>
      </div>
    )
  }
  return (
    <div className="droplet-content" data-droplet-content={outgoing ? 'out' : 'in'} aria-hidden={outgoing}
      data-live={state.activities.length > 0 || undefined}>
      {message && (
        <article className="droplet-row droplet-message" data-level={message.level} aria-live="polite">
          <MessageMark level={message.level} icon={message.icon} />
          <div className="droplet-text">
            <div className="droplet-meta">{message.pluginName}<span className="sr-only"> {text[message.level]}</span></div>
            <div className="droplet-title">{message.title}</div>
            {message.body && <div className="droplet-body">{message.body}</div>}
            {failed === message.handle && <div className="droplet-error" role="alert">{text.openFailed}</div>}
          </div>
          {action(message)}
          <Button className="droplet-close" disabled={outgoing} aria-label={text.close} title={text.close}
            onClick={() => request({ type: 'dismiss', handle: message.handle })}>
            <XIcon size={15} strokeWidth={2.5} />
          </Button>
        </article>
      )}
      {state.activities.length > 0 && (
        <div className="droplet-activities" role="list" aria-label={text.ongoing}>
          {state.activities.map(item => (
            <div key={item.handle} className="droplet-row droplet-activity" role="listitem" data-unknown={item.progress === null || undefined}>
              <ActivityMark item={item} label={text.indeterminate} />
              <div className="droplet-text">
                <div className="droplet-meta">{item.pluginName}</div>
                <div className="droplet-title">{item.title}</div>
                {failed === item.handle && <div className="droplet-error" role="alert">{text.openFailed}</div>}
              </div>
              <span className="droplet-percent" aria-hidden="true">
                {item.progress === null ? text.indeterminate : Math.round(item.progress * 100) + '%'}
              </span>
              {action(item)}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
