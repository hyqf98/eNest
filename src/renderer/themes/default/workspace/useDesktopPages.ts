// 两屏使用原生滚动吸附。指针只更新可见页和命中的卡片，移出、隐藏或减动时释放监听。
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { DefaultWorkspaceController, DefaultWorkspaceState } from './WorkspaceController'

function point(node: HTMLElement, rect: DOMRect, event: PointerEvent, prefix: 'm' | 'p') {
  const normalize = (offset: number, size: number) => Math.max(-1, Math.min(1, offset * 2 / Math.max(1, size) - 1)).toFixed(3)
  node.style.setProperty('--' + prefix + 'x', normalize(event.clientX - rect.left, rect.width))
  node.style.setProperty('--' + prefix + 'y', normalize(event.clientY - rect.top, rect.height))
}

function followPointer(leaf: HTMLElement) {
  let frame = 0
  let previous: HTMLElement | null = null
  let latest: PointerEvent
  const resetCard = () => {
    previous?.style.removeProperty('--mx')
    previous?.style.removeProperty('--my')
    previous = null
  }
  const clear = () => {
    cancelAnimationFrame(frame)
    frame = 0
    resetCard()
    leaf.style.removeProperty('--px')
    leaf.style.removeProperty('--py')
  }
  const paint = () => {
    frame = 0
    const card = latest.target instanceof Element ? latest.target.closest<HTMLElement>('[data-pick]') : null
    // 先读取几何，再写入两个层级的位移，避免每帧重复计算布局。
    const rect = leaf.getBoundingClientRect()
    const bounds = card?.getBoundingClientRect()
    if (card !== previous) resetCard()
    previous = card
    point(leaf, rect, latest, 'p')
    if (card && bounds) point(card, bounds, latest, 'm')
  }
  const move = (event: PointerEvent) => {
    if (event.pointerType === 'touch' || event.buttons) return
    latest = event
    if (!frame) frame = requestAnimationFrame(paint)
  }
  leaf.addEventListener('pointermove', move, { passive: true })
  leaf.addEventListener('pointerleave', clear)
  return () => {
    leaf.removeEventListener('pointermove', move)
    leaf.removeEventListener('pointerleave', clear)
    clear()
  }
}

export function useDesktopPages(controller: DefaultWorkspaceController, page: DefaultWorkspaceState['basePage'],
  active: boolean, animate: boolean, variant: string) {
  const ref = useRef<HTMLDivElement>(null)
  const [visited, setVisited] = useState<string>()
  const market = page === 'catalog'
  const [marketInView, setMarketInView] = useState(market)
  const go = useCallback((toMarket: boolean) => {
    const book = ref.current
    if (!book) return
    if (toMarket) setVisited(variant)
    book.scrollTo({ top: toMarket ? book.clientHeight : 0, behavior: animate ? 'smooth' : 'instant' })
  }, [animate, variant])
  useLayoutEffect(() => {
    const leaf = ref.current?.children[Number(market)]
    if (animate && active && leaf instanceof HTMLElement) return followPointer(leaf)
  }, [active, animate, market, variant])

  // 外部打开市场需直接定位，手动滚过中点时保留惯性。首次向下滚动即准备这一套市场。
  useLayoutEffect(() => {
    const book = ref.current
    if (!book) return
    const leaves = Array.from(book.children).filter((child): child is HTMLElement => child instanceof HTMLElement)
    let height = book.clientHeight
    let inView: boolean | undefined
    const sync = () => {
      if (!height) return
      const progress = Math.max(0, Math.min(1, book.scrollTop / height))
      // 市场刚露出时就加载大图，无需等翻过整屏的一半。退回首屏后释放预热资源。
      if (inView !== (progress > 0)) {
        inView = progress > 0
        setMarketInView(inView)
        if (inView) setVisited(variant)
      }
      const current = Math.round(progress)
      leaves.forEach((leaf, index) => {
        const inactive = index !== current
        if (leaf.inert !== inactive) leaf.inert = inactive
        if (animate) leaf.style.setProperty('--travel', String(progress - index))
      })
      controller.setBasePage(current === 1 ? 'catalog' : 'installed')
    }
    if (height && Math.round(book.scrollTop / height) !== Number(market)) book.scrollTop = market ? height : 0
    sync()
    // 缩放窗口会中断平滑滚动。按当前屏幕重新对齐，避免两屏各留半截。
    const observer = new ResizeObserver(() => {
      if (height === book.clientHeight || !book.clientHeight) return
      height = book.clientHeight
      book.scrollTop = market ? height : 0
      sync()
    })
    observer.observe(book)
    book.addEventListener('scroll', sync)
    return () => { observer.disconnect(); book.removeEventListener('scroll', sync) }
  }, [controller, market, animate, variant])
  return { go, bookRef: ref, visitMarket: market || visited === variant, marketInView: market || marketInView }
}
