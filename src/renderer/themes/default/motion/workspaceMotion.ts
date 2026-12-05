/** 编排默认目录和经典标签进入动作；位移与节奏取自统一档位，结束归还 transform 以免干扰布局。 */
import gsap from 'gsap'
import { d, dy, ease, getEffectiveMotionTokens as tokens } from '@renderer/gsap/marketMotion'

/** Reveal the marketplace in reading order without masking or rotating its content. */
export function playHeroIn(root: HTMLElement | null): void {
  if (!root) return
  const level = tokens()
  const sections = root.querySelectorAll('.market-featured, .home-toolbar')
  if (level.level === 'low' || !sections.length) return
  gsap.fromTo(sections, { y: dy(4) }, {
    y: 0, duration: d(0.23), ease: ease('power3.out'), stagger: { amount: level.stagger.tightGrid }, clearProps: 'transform',
  })
}

/** 插件卡片 — staccato：系统化网格 stagger，非装饰漂浮 */
export function animateCards(nodes: Element[]): void {
  const level = tokens()
  if (!nodes.length || level.level === 'low') return
  gsap.fromTo(nodes, { y: dy(level.level === 'high' ? 6 : 4) }, {
    y: 0, duration: d(0.24), ease: ease('power3.out'), stagger: { amount: level.stagger.standardList }, clearProps: 'transform',
  })
}

export function animateTabIn(el: HTMLElement | null): void {
  if (!el) return
  const t = tokens()
  if (t.level === 'low') {
    gsap.fromTo(el, { autoAlpha: 0.4 }, { autoAlpha: 1, duration: d(0.12), ease: t.ease.enter })
    return
  }
  if (t.level === 'high') {
    gsap.fromTo(
      el,
      { scale: 0.88, y: dy(6), opacity: 0, rotate: -2 },
      {
        scale: 1,
        y: 0,
        opacity: 1,
        rotate: 0,
        duration: d(0.32),
        ease: t.ease.overshoot,
        clearProps: 'transform',
      },
    )
    return
  }
  gsap.fromTo(
    el,
    { scale: 0.94, opacity: 0 },
    { scale: 1, opacity: 1, duration: d(0.28), ease: t.ease.enter, clearProps: 'transform' },
  )
}
