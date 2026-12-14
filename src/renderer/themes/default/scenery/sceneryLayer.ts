/** 壳与首页交接前先解码同一幅画；其它窗口仍按可见性申请画景。 */
import type { ResolvedBackgroundEffect } from '@shared/theme/backgroundEffects'
import type { HomeResolvedAppearance } from '@shared/types/home'
import { retainBackgroundResource, type BackgroundResource } from '@renderer/background/backgroundLifetime'
import river from './ink-river.webp?url'
import coast from './summer-coast.webp?url'

type Scene = Extract<ResolvedBackgroundEffect, { renderer: 'scenery' }>['id']

export function visibleScenery(background: HomeResolvedAppearance['background']): Scene | undefined {
  const effect = background.effect
  if ((background.opacity ?? background.media?.opacity ?? 1) === 0) return undefined
  return effect === 'ink-ferry' || effect === 'summer-coast' ? effect : undefined
}

export async function warmScenery(effect: Scene | undefined): Promise<void> {
  if (!effect) return
  const image = new Image()
  image.fetchPriority = 'high'
  image.src = effect === 'ink-ferry' ? river : coast
  let deadline: number | undefined
  try {
    await Promise.race([
      image.decode().catch(() => undefined),
      new Promise<void>(resolve => { deadline = window.setTimeout(resolve, 120) }),
    ])
  } finally { clearTimeout(deadline) }
}

export function alignScenery(element: HTMLElement) {
  const now = performance.timeOrigin + performance.now()
  const animations = element.getAnimations({ subtree: true })
  const voyage = animations.find(animation => animation instanceof CSSAnimation && animation.animationName === 'ink-crossing')?.effect?.getTiming().duration
  for (const animation of animations) {
    if (!(animation instanceof CSSAnimation)) continue
    const timing = animation.effect?.getTiming()
    if (timing?.iterations !== Infinity || typeof timing.duration !== 'number' || !timing.duration) continue
    const cycle = timing.duration * (timing.direction === 'alternate' ? 2 : 1)
    animation.currentTime = now % (typeof voyage === 'number' && voyage > 0 ? voyage : cycle)
  }
}

export function bindSceneryLayer(element: HTMLElement, scene: Scene, animate: boolean, paused = false, launch = false): BackgroundResource {
  return retainBackgroundResource(() => {
    const ownerDocument = element.ownerDocument
    const subject = ownerDocument.createElement('span')
    if (scene === 'ink-ferry') {
      subject.className = 'ink-skiff'
      const vessel = ownerDocument.createElement('span')
      vessel.className = 'ink-vessel'
      const boatman = ownerDocument.createElement('span')
      boatman.className = 'ink-boatman'
      vessel.append(boatman)
      subject.append(vessel)
    } else {
      subject.className = 'coast-breeze'
      const orbit = ownerDocument.createElement('span')
      orbit.className = 'coast-orbit'
      const glints = ownerDocument.createElement('span')
      glints.className = 'coast-glints'
      const flock = ownerDocument.createElement('span')
      flock.className = 'coast-flock'
      for (let index = 0; index < 3; index++) flock.append(ownerDocument.createElement('i'))
      subject.append(orbit, flock, glints)
    }
    element.append(subject)
    element.dataset.sceneryReady = ''
    return {
      setPaused(value) {
        const next = value ? 'paused' : 'running'
        if (!animate || element.dataset.backdropMotion === next) return
        element.dataset.backdropMotion = next
        if (!value) alignScenery(element)
      },
      dispose() { subject.remove(); delete element.dataset.backdropMotion; delete element.dataset.sceneryReady },
    }
  }, { paused, retainMs: launch ? 0 : undefined })
}
