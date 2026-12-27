// 右侧圆点切换首页和市场，底部圆点在已安装插件中翻页。
import { useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type WheelEvent } from 'react'
import { IconButton } from '@renderer/components/ui/IconButton'
import { useI18n } from '@renderer/hooks/useI18n'
import './desktopPageDots.css'

/** 最多显示 9 页，边缘的小点表示还有更多页。 */
export function InstalledPageDots({ page, count, english, onChange }: {
  page: number; count: number; english: boolean; onChange: (page: number) => void
}) {
  const visible = Math.min(count, 9)
  const start = Math.min(Math.max(page - Math.floor(visible / 2), 0), count - visible)
  const selected = useRef<HTMLButtonElement>(null)
  const moveFocus = useRef(false)
  // 首尾跳转时目标可能尚未渲染。筛选或卸载导致的换页不抢焦点。
  useLayoutEffect(() => {
    if (moveFocus.current) selected.current?.focus({ preventScroll: true })
    moveFocus.current = false
  }, [page])
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return
    let next: number
    switch (event.key) {
      case 'ArrowLeft': next = (page + count - 1) % count; break
      case 'ArrowRight': next = (page + 1) % count; break
      case 'Home': next = 0; break
      case 'End': next = count - 1; break
      default: return
    }
    event.preventDefault()
    moveFocus.current = next !== page
    onChange(next)
  }

  return <nav className="installed-pages" aria-label={english ? 'My plugin pages' : '我的插件分页'} onKeyDown={onKeyDown}
    style={{ '--dot-page': page, '--dot-slot': page - start } as CSSProperties}>
    {Array.from({ length: visible }, (_, slot) => {
      const index = start + slot
      const current = index === page
      const more = (slot === 0 && start > 0) || (slot === visible - 1 && index < count - 1)
      return <IconButton key={index} ref={current ? selected : undefined} tabIndex={current ? 0 : -1}
        label={english ? `Page ${index + 1} of ${count}` : `第 ${index + 1} 页，共 ${count} 页`}
        aria-current={current ? 'page' : undefined} onClick={() => onChange(index)}
        icon={<span className="desktop-page-dot" data-more={more || undefined} />} />
    })}
  </nav>
}

export function DesktopPageDots({ market, homeTitle, marketTitle, go }: {
  market: boolean
  homeTitle: string
  marketTitle: string
  go: (toMarket: boolean) => void
}) {
  const { t } = useI18n()
  // 圆点与滚动容器同级，指针停在圆点上时也能用滚轮翻页。
  const onWheel = (event: WheelEvent<HTMLElement>) => {
    if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
    const next = event.deltaY > 0
    if (next !== market) go(next)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const next = event.key === 'ArrowDown'
    event.currentTarget.querySelectorAll('button')[Number(next)]?.focus({ preventScroll: true })
    go(next)
  }

  return <nav className="desktop-page-dots" aria-label={t('nav.home')} data-market={market} onKeyDown={onKeyDown} onWheel={onWheel}>
    <IconButton label={homeTitle} side="left" aria-current={!market ? 'page' : undefined}
      icon={<span className="desktop-page-dot" />} onClick={() => go(false)} />
    <IconButton label={marketTitle} side="left" aria-current={market ? 'page' : undefined}
      icon={<span className="desktop-page-dot" />} onClick={() => go(true)} />
  </nav>
}
