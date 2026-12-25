/** 托盘卡片面板的宿主控制器：排卡片、把主进程的事件分给对应的卡片小窗；面板高度由主进程定。 */
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { TrayPanelApi, TrayPanelState } from '@shared/types/tray'
import { TRAY_CARD_CORNER_RADIUS, TRAY_CARD_GAP, TRAY_CORNER_RADIUS, TRAY_PANEL_INSET } from '@shared/tray/geometry'
import { applyAppearanceToDom } from '@renderer/services/appearanceDom'
import { DefaultThemeBackground } from '@renderer/themes/default/DefaultThemeBackground'
import { trayCardLabels } from '@renderer/i18n/trayCard'
import { TrayCardFrame, type TrayCardFrameHandle } from './TrayCardFrame'
import { useTrayCardSort } from './useTrayCardSort'

// 内边距和间距也参与主进程的窗口高度计算，不能由样式表再加一圈边框。
const geometry = {
  '--tray-radius': TRAY_CORNER_RADIUS + 'px',
  '--tray-card-radius': TRAY_CARD_CORNER_RADIUS + 'px',
  '--tray-panel-inset': TRAY_PANEL_INSET + 'px',
  '--tray-card-gap': TRAY_CARD_GAP + 'px',
} as CSSProperties

// 插入、删除之外保持 iframe 的挂载顺序。视觉顺序由宿主的 cards 单独决定，避免拖动导致重新握手。
function withMountedCards(previous: TrayPanelState['cards'], next: TrayPanelState) {
  const added = new Map(next.cards.map(card => [card.handle, card]))
  const mounted: TrayPanelState['cards'] = []
  for (const card of previous) {
    const current = added.get(card.handle)
    if (current) { mounted.push(current); added.delete(card.handle) }
  }
  return { ...next, mounted: mounted.concat([...added.values()]) }
}

export function TrayPanelApp({ bridge }: { bridge: TrayPanelApi }) {
  const [state, setState] = useState<ReturnType<typeof withMountedCards> | null>(null)
  const frames = useRef(new Map<string, TrayCardFrameHandle>())
  const suppressClick = useCallback((handle: string) => frames.current.get(handle)?.suppressClick(), [])
  const sort = useTrayCardSort(bridge, state, suppressClick)

  useLayoutEffect(() => {
    let disposed = false
    // 首次挂载时的 getState 可能和面板显示时推来的新清单竞态；按 revision 只认更新的那份。
    let seenRevision = -1
    let receivedEvent = false
    const applyState = (next: TrayPanelState): void => {
      if (next.revision <= seenRevision) return
      seenRevision = next.revision
      document.documentElement.lang = next.locale
      setState(prev => withMountedCards(prev?.mounted ?? [], next))
    }
    const off = bridge.onEvent(event => {
      if (disposed) return
      // 面板收起后主进程撤销了全部授权，卡片地址随之失效；清空清单，下次打开按新授权重建。
      if (event.type === 'hidden') { receivedEvent = true; frames.current.clear(); setState(null); return }
      if (event.type === 'state') { receivedEvent = true; applyState(event.state); return }
      if (event.type === 'appearance') {
        setState(prev => prev ? { ...prev, appearance: event.appearance, cardTheme: event.cardTheme } : prev)
        return
      }
      if (event.type === 'card-data') frames.current.get(event.handle)?.deliver(event)
    })
    void bridge.getState()
      .then(next => { if (!disposed && !receivedEvent) applyState(next) })
      .catch(() => { /* 下一次打开时宿主会主动推送 */ })
    return () => { disposed = true; off() }
  }, [bridge])

  const appearance = state?.appearance ?? null
  useLayoutEffect(() => { if (appearance) applyAppearanceToDom(appearance) }, [appearance])

  // 先提交有内容的面板，再由主进程显示。卡片子框随后才会完成握手、查询插件。
  const revision = state?.cards.length ? state.revision : undefined
  useLayoutEffect(() => {
    if (revision === undefined) return
    void bridge.request({ type: 'panel-ready', revision }).catch(() => { /* 已收起或窗口正在重建 */ })
  }, [bridge, revision])

  // 没有可显示的卡片时留一个透明占位，主进程不会在这种情况下显示面板。
  if (!state || state.cards.length === 0) return null
  const labels = trayCardLabels[state.locale]
  const movable = state.cards.length > 1

  return (
    <div className="tray-panel" style={geometry}>
      <DefaultThemeBackground appearance={state.appearance} className="tray-panel__background" />
      <div ref={sort.listRef} className="tray-panel__list" data-scrollbar="auto-hide" role="list">
        {state.mounted.map(card => {
          const order = sort.positions.get(card.handle) ?? 0
          const hint = card.title + ' · ' + labels.move
          return <div key={card.handle} className="tray-row" role="listitem" style={{ order }}
            data-half={sort.half.has(card.handle) ? '' : undefined} tabIndex={movable ? 0 : undefined}
            aria-label={movable ? hint : card.title} aria-keyshortcuts={movable ? 'ArrowUp ArrowDown' : undefined}
            onKeyDown={event => sort.keydown(event, order)}
            aria-posinset={order + 1} aria-setsize={state.cards.length}>
            <div className="tray-row__surface">
              <TrayCardFrame
                locale={state.locale}
                ref={frame => { if (frame) frames.current.set(card.handle, frame); else frames.current.delete(card.handle) }}
                bridge={bridge}
                card={card}
                theme={state.cardTheme}
              />
            </div>
          </div>
        })}
      </div>
      {sort.failed && <div role="alert" className="tray-panel__error">{labels.failed}</div>}
    </div>
  )
}
