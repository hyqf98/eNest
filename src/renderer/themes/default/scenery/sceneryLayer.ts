/** 壳与首页交接前先解码同一幅画；其它窗口仍按可见性申请画景。 */
import type { ResolvedBackgroundEffect } from '@shared/theme/backgroundEffects'
import type { HomeResolvedAppearance } from '@shared/types/home'
import { retainBackgroundResource, type BackgroundResource } from '@renderer/background/backgroundLifetime'
import { createSilkScene } from './silkScenes'
import { createLightScene } from './lightScenes'
import { createWhaleScene } from './cloudWhale'
import river from './ink-river.webp?url'
import coast from './summer-coast.webp?url'
import bridge from './qingming-bridge.webp?url'
import rain from './rainy-alley.webp?url'
import clouds from './cloud-whale.webp?url'
import whale from './sky-whale.webp?url'
import planet from './ring-horizon.webp?url'
import forest from './firefly-forest.webp?url'

type Scene = Extract<ResolvedBackgroundEffect, { renderer: 'scenery' }>['id']

// 只预解码当前画景。鲸与天空分层，切回首页时需要同时就绪。
const sceneSources: Record<Scene, string[]> = {
  'ink-ferry': [river], 'qingming-bridge': [bridge], 'rainy-alley': [rain], 'summer-coast': [coast],
  'cloud-whale': [clouds, whale], 'ring-horizon': [planet], 'firefly-forest': [forest],
}

export function visibleScenery(background: HomeResolvedAppearance['background']): Scene | undefined {
  const effect = background.effect
  if ((background.opacity ?? background.media?.opacity ?? 1) === 0) return undefined
  return Object.hasOwn(sceneSources, effect) ? effect as Scene : undefined
}

export async function warmScenery(effect: Scene | undefined): Promise<void> {
  if (!effect) return
  const images = sceneSources[effect].map(source => {
    const image = new Image()
    image.fetchPriority = 'high'
    image.src = source
    return image.decode()
  })
  let deadline: number | undefined
  try {
    await Promise.race([
      Promise.allSettled(images),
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

function createSubject(doc: Document, scene: Scene): HTMLElement {
  if (scene === 'qingming-bridge' || scene === 'rainy-alley') return createSilkScene(doc, scene)
  if (scene === 'ring-horizon' || scene === 'firefly-forest') return createLightScene(doc, scene)
  if (scene === 'cloud-whale') return createWhaleScene(doc)
  const subject = doc.createElement('span')
  if (scene === 'ink-ferry') {
    subject.className = 'ink-skiff'
    const vessel = doc.createElement('span')
    vessel.className = 'ink-vessel'
    const boatman = doc.createElement('span')
    boatman.className = 'ink-boatman'
    vessel.append(boatman)
    subject.append(vessel)
  } else {
    subject.className = 'coast-breeze'
    const orbit = doc.createElement('span')
    orbit.className = 'coast-orbit'
    const glints = doc.createElement('span')
    glints.className = 'coast-glints'
    const flock = doc.createElement('span')
    flock.className = 'coast-flock'
    for (let index = 0; index < 3; index++) flock.append(doc.createElement('i'))
    subject.append(orbit, flock, glints)
  }
  return subject
}

/** 大窗的空白区域允许轻微移景。按像素去重，隐藏或切换画景时一起解除监听。 */
function followPointer(element: HTMLElement) {
  const doc = element.ownerDocument
  const view = doc.defaultView
  if (!view || !element.matches('.app-bg, .detached-background') || element.closest('.quick-shell')) return
  let last = ''
  const shift = (event: PointerEvent) => {
    if (event.buttons || event.pointerType !== 'mouse' || event.target instanceof Element && event.target.closest('button, input, a, [role="dialog"]')) return
    const x = Math.round((.5 - event.clientX / view.innerWidth) * 8)
    const y = Math.round((.5 - event.clientY / view.innerHeight) * 5)
    const offset = `${x}px ${y}px`
    if (offset === last) return
    last = offset
    element.style.setProperty('--scene-drift', offset)
  }
  doc.addEventListener('pointermove', shift, { passive: true })
  return () => {
    doc.removeEventListener('pointermove', shift)
    element.style.removeProperty('--scene-drift')
  }
}

export function bindSceneryLayer(element: HTMLElement, scene: Scene, animate: boolean, paused = false, launch = false): BackgroundResource {
  return retainBackgroundResource(() => {
    const subject = createSubject(element.ownerDocument, scene)
    element.append(subject)
    element.dataset.sceneryReady = ''
    let stopFollowing: (() => void) | undefined
    return {
      setPaused(value) {
        const next = value ? 'paused' : 'running'
        if (!animate || element.dataset.backdropMotion === next) return
        element.dataset.backdropMotion = next
        if (value) {
          stopFollowing?.()
          stopFollowing = undefined
        } else {
          alignScenery(element)
          if (subject.classList.contains('scene-stage')) stopFollowing = followPointer(element)
        }
      },
      dispose() {
        stopFollowing?.()
        subject.remove()
        delete element.dataset.backdropMotion
        delete element.dataset.sceneryReady
      },
    }
  }, { paused, retainMs: launch ? 0 : undefined })
}
