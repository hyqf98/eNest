/** 首页与插件页是两份独立文档，复用相同的标签滚动、键盘选择和关闭行为。 */
import { useLayoutEffect, type KeyboardEvent } from 'react'
import { useHorizontalRail } from './useHorizontalRail'

export function useTabStripNavigation(active: string | null, count: number, close: (id: string) => void) {
  const ref = useHorizontalRail()

  useLayoutEffect(() => {
    const strip = ref.current
    if (!strip) return
    const reveal = () => {
      if (strip.scrollWidth <= strip.clientWidth) return
      const tab = strip.querySelector<HTMLElement>('[aria-selected="true"]')
      tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [active, count])

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.metaKey || event.ctrlKey || !(event.target instanceof HTMLElement)) return
    const tab = event.target.closest<HTMLElement>('[role="tab"]')
    if (!tab) return
    if (event.key === 'Delete' && tab.dataset.tab) {
      event.preventDefault()
      if (!event.repeat) close(tab.dataset.tab)
      return
    }
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'))
    const index = tabs.indexOf(tab)
    const position = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }
    const target = position[event.key as keyof typeof position]
    if (target === undefined) return
    event.preventDefault()
    tabs[(target + tabs.length) % tabs.length].focus()
  }

  return { ref, onKeyDown }
}
