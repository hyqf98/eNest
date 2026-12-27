/** 纵向滚轮只在横栏仍能向对应方向滚动时接管，触控板、缩放和页面滚动交还系统。 */
import { useEffect, useRef } from 'react'

export function useHorizontalRail(active = true) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const strip = ref.current
    if (!active || !strip) return
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
      const limit = strip.scrollWidth - strip.clientWidth
      if (event.deltaY > 0 ? strip.scrollLeft >= limit - 1 : strip.scrollLeft <= 1) return
      const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? strip.clientWidth : 1
      event.preventDefault()
      strip.scrollLeft += event.deltaY * unit
    }
    strip.addEventListener('wheel', wheel, { passive: false })
    return () => strip.removeEventListener('wheel', wheel)
  }, [active])
  return ref
}
