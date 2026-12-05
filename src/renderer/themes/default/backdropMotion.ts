import type { BackgroundResource } from '@renderer/background/backgroundLifetime'

/** 柔光方格随焦点、可见性与开屏状态启停；CSS 暂停在当前帧，不使用逐帧定时器。 */
export function bindBackdropMotion(element: HTMLElement, paused = false, launch = false): BackgroundResource {
  let focused = document.hasFocus()
  const sync = () => {
    if (!paused && !document.hidden && (focused || launch)) element.dataset.backdropMotion = 'running'
    else if (element.hasAttribute('data-backdrop-motion')) element.dataset.backdropMotion = 'paused'
  }
  const focus = () => { focused = true; sync() }
  const blur = () => { focused = false; sync() }
  document.addEventListener('visibilitychange', sync)
  window.addEventListener('focus', focus)
  window.addEventListener('blur', blur)
  sync()
  return {
    setPaused(value) { paused = value; sync() },
    dispose() {
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('focus', focus)
      window.removeEventListener('blur', blur)
      delete element.dataset.backdropMotion
    },
  }
}
