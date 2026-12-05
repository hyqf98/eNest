/** 壳、Quick、开屏及独立窗共用画景图层；隐藏预加载的窗口不提前解码整幅底图。 */
import type { ResolvedBackgroundEffect } from '@shared/theme/backgroundEffects'
import { retainBackgroundResource, type BackgroundResource } from '@renderer/background/backgroundLifetime'

type Scene = Extract<ResolvedBackgroundEffect, { renderer: 'scenery' }>['id']

export function bindSceneryLayer(element: HTMLElement, scene: Scene, animate: boolean, paused = false, launch = false): BackgroundResource {
  return retainBackgroundResource(() => {
    let skiff: HTMLSpanElement | undefined
    if (scene === 'ink-ferry') {
      const ownerDocument = element.ownerDocument
      skiff = ownerDocument.createElement('span')
      skiff.className = 'ink-skiff'
      const vessel = ownerDocument.createElement('span')
      vessel.className = 'ink-vessel'
      const boatman = ownerDocument.createElement('span')
      boatman.className = 'ink-boatman'
      vessel.append(boatman)
      skiff.append(vessel)
      element.append(skiff)
    }
    element.dataset.sceneryReady = ''
    // 原生首页可以已经显示但尚无键盘焦点；以宿主可见性租期为准，不让输入焦点决定是否开镜。
    if (animate) element.dataset.backdropMotion = 'running'
    return {
      setPaused(value) { if (animate) element.dataset.backdropMotion = value ? 'paused' : 'running' },
      dispose() { skiff?.remove(); delete element.dataset.backdropMotion; delete element.dataset.sceneryReady },
    }
  }, { paused, retainMs: launch ? 0 : undefined })
}
