// 光迹和涟漪各复用一个装饰层。跟随轨道现有的指针帧更新，停下后由样式淡出。
export function createOrbEffects(root: HTMLElement) {
  const comet = root.querySelector<HTMLElement>('.orb-comet')
  const ripple = root.querySelector<HTMLElement>('.orb-ripple')
  const zone = ripple?.parentElement
  if (!comet || !ripple || !zone) return
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  let previousY: number | undefined
  let fadeTimer: number | undefined

  const fade = (): void => {
    comet.classList.remove('is-moving')
    fadeTimer = undefined
  }

  function clear(): void {
    if (previousY === undefined) return
    window.clearTimeout(fadeTimer)
    previousY = undefined
    fade()
  }

  return {
    track(item: HTMLElement | null, point: { x: number; y: number } | null) {
      if (!item || !point || reduced.matches) {
        clear()
        return
      }
      // 以按钮为参照。球面会随放大产生位移，用它测量会让反光反复追赶鼠标。
      const box = item.getBoundingClientRect()
      const x = (point.x - box.left) / box.width
      const y = (point.y - box.top) / box.height
      item.style.setProperty('--orb-light-x', Math.max(-1, Math.min(1, x * 2 - 1)).toFixed(2))
      item.style.setProperty('--orb-light-y', Math.max(-1, Math.min(1, y * 2 - 1)).toFixed(2))
      if (point.y === previousY) return

      // 光迹走窗边与图标之间的弧线。右停靠时使用距右缘的距离，名称浮层拓宽也不会跳动。
      const right = document.documentElement.dataset.orbDock === 'right'
      const edge = right ? window.innerWidth - box.right : box.left
      comet.style.setProperty('--orb-trace-x', Math.max(5, edge * 0.56) + 'px')
      comet.style.setProperty('--orb-trace-y', point.y + 'px')
      comet.classList.toggle('is-rising', previousY !== undefined && point.y < previousY)
      comet.classList.toggle('is-following', previousY !== undefined)
      comet.classList.add('is-moving')
      previousY = point.y
      window.clearTimeout(fadeTimer)
      fadeTimer = window.setTimeout(fade, 100)
    },
    pulse(target: Element) {
      const glass = target.closest('.orb-face')?.querySelector('.orb-glass')
      if (!glass || reduced.matches) return
      // 先记住选中瞬间的圆心。面板随后会折回，把涟漪留在原生视图缩窄前的原位置。
      const rect = glass.getBoundingClientRect()
      const bounds = zone.getBoundingClientRect()
      const x = rect.left - bounds.left + rect.width / 2
      const y = rect.top - bounds.top + rect.height / 2
      const radius = Math.min(rect.width / 2 + 11, x - 1, bounds.width - x - 1)
      if (radius <= 0) return
      ripple.style.left = x + 'px'
      ripple.style.top = y + 'px'
      ripple.style.setProperty('--orb-wave-size', 2 * radius + 'px')
      for (const wave of ripple.getAnimations()) {
        wave.currentTime = 0
        wave.play()
      }
    },
    clear
  }
}
