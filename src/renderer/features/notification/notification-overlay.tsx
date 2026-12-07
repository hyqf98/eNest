// 透明通知原生页仅接收卡片快照与必要动作，绘制样式和滚动不依赖主窗 DOM。
import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { NotificationOverlayState } from '@shared/types/notification'
import { NotificationCard } from './NotificationHost'
import { applyLevelToDefaults } from '@renderer/gsap/marketMotion'
import { applyAppearanceToDom } from '@renderer/services/appearanceDom'
import '@renderer/styles/tokens.css'
import '@renderer/styles/appearance.css'
// Markdown 卡片的排版规则只随主壳和首页的样式聚合引入；独立通知窗要自己引一次，否则渲染出来是无样式的裸元素。
// 必须排在 notification.css 之前：通知里收紧间距的规则与它同级，靠加载顺序和 .notify-body 前缀压过通用排版。
import '@renderer/styles/markdown.css'
import './notification-overlay.css'

const api = window.enestNotificationOverlay
/** 卡片栈四周的内边距，与样式表里 .notification-overlay-stack 的 padding 保持一致。 */
const OVERLAY_PADDING = 9
function Overlay() {
  const [state, setState] = useState<NotificationOverlayState | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!api) return
    let alive = true
    const apply = (next: NotificationOverlayState) => {
      if (!alive) return
      document.documentElement.dataset.theme = next.theme.mode
      document.documentElement.dataset.anim = next.animationLevel
      document.documentElement.dataset.notifyPosition = next.position
      for (const [key, value] of Object.entries(next.theme.tokens)) document.documentElement.style.setProperty(key.startsWith('--') ? key : `--${key}`, value)
      applyLevelToDefaults(next.animationLevel)
      if (next.appearance) applyAppearanceToDom(next.appearance)
      setState(next)
    }
    const off = api.onState(apply)
    void api.getState().then(apply)
    return () => { alive = false; off() }
  }, [])
  useEffect(() => {
    const element = ref.current
    if (!element || !api) return
    // 用布局盒而不是 scrollHeight：后者包含 GSAP 进场时的临时位移，会让原生的可点击区域凭空变大。
    // 卡片栈按内容宽度排布（见样式里的 width: max-content），offsetWidth 即卡片的真实宽度：
    // 短内容自然收窄，长内容撞到样式里的最大宽度后换行。宿主再把结果夹在最小/最大宽度之间。
    const measure = () => {
      const children = Array.from(element.children) as HTMLElement[]
      const style = getComputedStyle(element)
      const height = children.reduce((sum, child) => sum + child.offsetHeight, 0) +
        Math.max(0, children.length - 1) * parseFloat(style.rowGap || '0') +
        parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
      if (!children.length) return
      api.measure(element.offsetWidth, height)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    for (const child of Array.from(element.children)) observer.observe(child)
    measure()
    return () => observer.disconnect()
  }, [state?.items])
  const dismiss = useCallback((id: number) => { void api?.dismiss(id) }, [])
  const openLink = useCallback((url: string) => { void api?.openLink(url) }, [])
  // 宿主下发的上限是原生窗口的宽度；栈自带左右各 9px 内边距，卡片上限要扣掉它，
  // 否则量出的宽度会比上限多出 18px，被宿主夹回去后右侧会被裁掉一条。
  const range = state?.widthRange
  const style = range
    ? ({ '--notify-max-width': `${range.max - OVERLAY_PADDING * 2}px` } as React.CSSProperties)
    : undefined
  return <div ref={ref} className="notification-overlay-stack" style={style} role="region" aria-label="消息通知" aria-live="polite" aria-relevant="additions" tabIndex={state?.items.length ? 0 : undefined}>
    {state?.items.map(item => <NotificationCard key={item.id} item={item} onDismiss={dismiss} onOpenLink={openLink} visible={state.visible}/>)}
  </div>
}
createRoot(document.getElementById('root')!).render(<Overlay/>)
