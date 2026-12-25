/** 整卡长按由原生窗口识别。排序只更新网格与位移，卡片文档不离开原节点。 */
import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { trayCardRows } from '@shared/tray/geometry'
import type { TrayPanelApi, TrayPanelCard, TrayPanelEvent, TrayPanelState } from '@shared/types/tray'

type DragInput = Extract<TrayPanelEvent, { type: 'drag' }>
type Slot = { x: number; y: number; width: number; height: number }

function reorder(cards: TrayPanelCard[], from: number, to: number) {
  const result = [...cards]
  result.splice(from, 1)
  result.splice(to, 0, cards[from])
  return result
}

/** 按开始拖动时的槽位命中，重排或卡片重新换行不会反复触发同一对卡片交换。 */
function nearest(slots: Slot[], x: number, y: number): number {
  let best = 0, distance = Infinity
  for (const [index, box] of slots.entries()) {
    const dx = Math.max(0, box.x - x, x - box.x - box.width)
    const dy = Math.max(0, box.y - y, y - box.y - box.height)
    const score = dx * dx + dy * dy
    if (score < distance) { best = index; distance = score }
  }
  return best
}

interface Drag {
  row: HTMLElement
  slots: Slot[]
  from: number
  to: number
  x: number
  y: number
  grabX: number
  grabY: number
  previous?: Map<HTMLElement, DOMRect>
}

export function useTrayCardSort(bridge: TrayPanelApi, state: TrayPanelState | null,
  suppressClick: (handle: string) => void) {
  const listRef = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const pending = useRef<number | null>(null)
  const [preview, setPreview] = useState<TrayPanelCard[] | null>(null)
  const [width, setWidth] = useState(window.innerWidth)
  const [failed, setFailed] = useState(false)
  const revision = state?.revision
  const cards = state?.cards
  const commit = useCallback(async (from: number, to: number) => {
    if (!cards || revision === undefined || pending.current !== null) return
    if (from === to || !cards[to]) { setPreview(null); return }
    pending.current = revision
    setFailed(false)
    setPreview(reorder(cards, from, to))
    const result = await bridge.request({ type: 'card-move', revision, handle: cards[from].handle, to }).catch(() => ({ ok: false }))
    // 成功时由宿主发布带新 revision 的清单。旧会话失败时不能回滚刚打开的新面板。
    if (pending.current !== revision || result.ok) return
    pending.current = null
    setPreview(null)
    setFailed(true)
  }, [bridge, cards, revision])

  function position(item: Drag) {
    const box = item.row.getBoundingClientRect()
    item.row.style.setProperty('--drag-x', (item.x - box.left - box.width * item.grabX) + 'px')
    item.row.style.setProperty('--drag-y', (item.y - box.top - box.height * item.grabY) + 'px')
  }

  useLayoutEffect(() => {
    setPreview(null)
    setFailed(false)
    const list = listRef.current
    if (!list || !cards || cards.length < 2) return
    let frame = 0, lastTime = 0
    const schedule = () => { if (drag.current && !frame) frame = requestAnimationFrame(draw) }
    const observer = new ResizeObserver(schedule)
    function draw(time: number) {
      frame = 0
      const item = drag.current
      if (!item || !list || !cards) return
      const edge = Math.min(42, list.clientHeight / 4)
      const beyond = item.y < edge ? item.y - edge : Math.max(0, item.y - list.clientHeight + edge)
      const before = list.scrollTop
      if (beyond) list.scrollTop += Math.max(-1, Math.min(1, beyond / edge)) * Math.min(32, time - lastTime) * .67
      lastTime = time
      const destination = nearest(item.slots, item.x, item.y + list.scrollTop)
      if (item.to !== destination) {
        // 只在换槽时记录相邻卡片位置，逐帧移动不读其它卡片的布局。
        if (document.documentElement.dataset.anim !== 'low' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          const peers = list.querySelectorAll<HTMLElement>('.tray-row:not([data-moving]) .tray-row__surface')
          item.previous = new Map(Array.from(peers, el => [el, el.getBoundingClientRect()]))
        }
        item.to = destination
        setPreview(reorder(cards, item.from, destination))
      }
      position(item)
      if (before !== list.scrollTop) schedule()
    }
    function finish(drop: boolean) {
      const item = drag.current
      if (!item) return
      cancelAnimationFrame(frame)
      frame = 0
      observer.disconnect()
      drag.current = null
      delete list!.dataset.sorting
      delete item.row.dataset.moving
      item.row.style.removeProperty('--drag-x')
      item.row.style.removeProperty('--drag-y')
      if (drop) void commit(item.from, item.to)
      else setPreview(null)
    }
    function receive(event: DragInput) {
      if (event.phase === 'cancel') { finish(false); return }
      if (event.phase === 'start') {
        if (pending.current !== null || !list || !cards) return
        const row = document.elementFromPoint(event.x, event.y)?.closest<HTMLElement>('.tray-row')
        if (!row || !list.contains(row)) return
        const from = Number(row.style.order)
        const slots = Array.from(list.querySelectorAll<HTMLElement>('.tray-row'))
          .sort((a, b) => Number(a.style.order) - Number(b.style.order))
          .map(el => ({ x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight }))
        const box = row.getBoundingClientRect()
        suppressClick(cards[from].handle)
        drag.current = { row, slots, from, to: from, x: event.x, y: event.y,
          grabX: (event.x - box.left) / box.width, grabY: (event.y - box.top) / box.height }
        row.dataset.moving = ''
        list.dataset.sorting = ''
        observer.observe(row)
        setFailed(false)
      }
      const item = drag.current
      if (!item) return
      item.x = event.x
      item.y = event.y
      if (event.phase === 'drop') {
        item.to = nearest(item.slots, event.x, event.y + list!.scrollTop)
        finish(true)
      } else schedule()
    }
    const off = bridge.onEvent(event => { if (event.type === 'drag') receive(event) })
    const resize = () => { setWidth(window.innerWidth); schedule() }
    window.addEventListener('resize', resize)
    list.addEventListener('scroll', schedule, { passive: true })
    resize()
    return () => {
      pending.current = null
      off()
      finish(false)
      window.removeEventListener('resize', resize)
      list.removeEventListener('scroll', schedule)
    }
  }, [bridge, cards, revision, commit, suppressClick])

  useLayoutEffect(() => {
    const item = drag.current
    if (item) {
      position(item)
      if (item.previous) {
        for (const [peer, previous] of item.previous) {
          const box = peer.parentElement!.getBoundingClientRect()
          const dx = previous.left - box.left, dy = previous.top - box.top
          if (!dx && !dy) continue
          peer.getAnimations().forEach(animation => animation.cancel())
          peer.animate([{ translate: dx + 'px ' + dy + 'px' }, { translate: '0 0' }], {
            duration: 150, easing: 'cubic-bezier(.2,.8,.25,1)'
          })
        }
        item.previous = undefined
      }
    }
    else if (preview && document.activeElement?.matches('.tray-row')) document.activeElement.scrollIntoView({ block: 'nearest' })
  }, [preview, width])

  function keydown(event: KeyboardEvent<HTMLDivElement>, from: number) {
    if (event.target !== event.currentTarget || drag.current || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    void commit(from, from + (event.key === 'ArrowUp' ? -1 : 1))
  }
  const order = preview ?? cards ?? []
  const positions = new Map(order.map((card, index) => [card.handle, index]))
  const half = new Set(trayCardRows(order, width).filter(row => row.length === 2).flat().map(card => card.handle))
  return { listRef, keydown, failed, positions, half }
}
