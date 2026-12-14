// 首页交接限时取帧；静帧与渐变边缘反向等距移动，避免逐帧重画全窗遮罩。取帧失败直接降级。
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import gsap from 'gsap'
import type { SettingsPageTransition } from '@shared/types/appearance'
import { d, dy, ease } from '@renderer/gsap/marketMotion'
import { useReducedMotion } from '@renderer/hooks/useReducedMotion'
import { waitForSettingsPaint } from '@renderer/features/settings/settingsPaint'
import { prepareHomeFrame, type HomeFrame, type ReadHomeFrame } from '@renderer/features/shell/homeTransitionFrame'

export function settingsTiming(preset: SettingsPageTransition, entry = false) {
  return {
    duration: preset === 'slide' ? d(0.46) * (entry ? 1.6 : 1.4) : d(0.36),
    ease: ease('sine.inOut'),
  }
}

export function clearSettingsMotion(element: HTMLElement) {
  delete element.dataset.settingsReveal
  gsap.set(element, { clearProps: 'transform,opacity,maskPosition' })
}

export function setRevealEdge(element: HTMLElement, edge: 'left' | 'right', position: number) {
  element.dataset.settingsReveal = edge
  gsap.set(element, { maskPosition: `${position}% 0%` })
}

/** 静帧覆盖设置期间只保留一组运动主体，防止透明背景上小船或流星重影。 */
function setSceneryHandoff(active: boolean): void {
  if (active) document.documentElement.dataset.settingsHandoff = ''
  else delete document.documentElement.dataset.settingsHandoff
}

function mountHomeFrame(snapshot: HomeFrame, preset: SettingsPageTransition, incoming: boolean) {
  const frame = snapshot.image
  const slide = preset === 'slide'
  const edge = slide ? document.createElement('div') : frame
  if (slide) {
    edge.className = `${frame.className} settings-frame-edge`
    frame.className = 'settings-frame-image'
    edge.append(frame)
  }
  document.body.append(edge)
  const distance = slide ? edge.getBoundingClientRect().width : 0
  if (incoming) {
    if (slide) {
      gsap.set(edge, { x: -distance })
      gsap.set(frame, { x: distance })
    } else gsap.set(frame, { opacity: 0 })
  }
  return {
    animate(timeline: gsap.core.Timeline) {
      if (slide) {
        timeline.to(edge, { x: incoming ? 0 : -distance }, 0)
          .to(frame, { x: incoming ? 0 : distance }, 0)
      } else timeline.to(frame, { opacity: incoming ? 1 : 0 }, 0)
    },
    remove() { edge.remove(); snapshot.dispose() },
  }
}

const activeEntries = new WeakMap<HTMLElement, gsap.core.Timeline>()

export function useSettingsExitMotion(
  stageRef: RefObject<HTMLElement>,
  phase: 'leaving' | 'active' | 'idle',
  preset: SettingsPageTransition,
  prepare: (signal: AbortSignal) => Promise<HomeFrame | null>,
  reveal: (signal: AbortSignal) => Promise<void>,
) {
  const reduced = useReducedMotion()
  const motion = useRef<{ cancel(): void; seekHome(leaving: boolean): void }>()
  useLayoutEffect(() => () => motion.current?.cancel(), [])
  useLayoutEffect(() => {
    if (phase !== 'idle' && !reduced && preset !== 'none' && motion.current) {
      motion.current.seekHome(phase === 'leaving')
      return
    }
    motion.current?.cancel()
    const stage = stageRef.current
    if (phase !== 'leaving' || !stage) return
    stage.inert = true
    const page = stage.querySelector<HTMLElement>('.page-settings')
    const entering = page && activeEntries.get(page)
    const controller = new AbortController()
    let handoff = new AbortController()
    const { signal } = controller
    let tween: gsap.core.Timeline | undefined
    const finish = () => { if (!handoff.signal.aborted) void reveal(handoff.signal) }
    const cancel = () => {
      handoff.abort()
      entering?.eventCallback('onReverseComplete', null)
      tween?.kill()
      controller.abort()
      stage.inert = false
      motion.current = undefined
    }
    motion.current = { cancel, seekHome(leaving) {
      if (leaving) {
        if (handoff.signal.aborted && tween) { handoff = new AbortController(); tween.play() }
        return
      }
      handoff.abort()
      if (!tween || !tween.progress()) { cancel(); entering?.play(); return }
      tween.reverse()
    } }
    if (entering && !reduced && preset !== 'none' && entering.progress() > 0) {
      entering.eventCallback('onReverseComplete', finish).reverse()
      return
    }
    void (async () => {
      const frame = page && !page.inert && !reduced && preset !== 'none' ? await prepare(signal) : null
      if (signal.aborted) return
      if (!frame) { finish(); return }
      const incoming = mountHomeFrame(frame, preset, true)
      signal.addEventListener('abort', incoming.remove, { once: true })
      const painted = await waitForSettingsPaint(signal)
      if (signal.aborted) return
      if (!painted || !frame.valid() || !frame.image.isConnected) { incoming.remove(); finish(); return }
      tween = gsap.timeline({
        defaults: settingsTiming(preset),
        onComplete: finish,
        onReverseComplete: cancel,
      })
      incoming.animate(tween)
      window.addEventListener('resize', () => {
        if (handoff.signal.aborted) cancel()
        else tween?.progress(1)
      }, { signal, once: true })
    })()
  }, [stageRef, phase, preset, reduced, prepare, reveal])
}

export function useSettingsEntryMotion(ready: boolean, preset: SettingsPageTransition, reveal?: () => Promise<void>, readFrame?: ReadHomeFrame) {
  const pageRef = useRef<HTMLElement>(null)
  const settled = useRef(false)
  const frameTask = useRef<Promise<HomeFrame | null> | null>(null)
  const [entryPreset] = useState(preset)
  const reduced = useReducedMotion()
  const mode = reduced ? 'none' : entryPreset
  useLayoutEffect(() => {
    if (settled.current || mode === 'none' || !reveal || !readFrame) return
    const controller = new AbortController()
    frameTask.current = prepareHomeFrame(readFrame, controller.signal)
    return () => { controller.abort(); frameTask.current = null }
  }, [mode, reveal, readFrame])
  useLayoutEffect(() => {
    const page = pageRef.current
    if (!page || settled.current) return
    const controller = new AbortController()
    const { signal } = controller
    const content = page.querySelector<HTMLElement>('.settings-shell')
    let outgoing: ReturnType<typeof mountHomeFrame> | undefined
    let timeline: gsap.core.Timeline | undefined
    const clean = () => {
      activeEntries.delete(page)
      outgoing?.remove()
      outgoing = undefined
      page.inert = false
      clearSettingsMotion(page)
      setSceneryHandoff(false)
      if (content && mode === 'slide') gsap.set(content, { clearProps: 'transform' })
    }
    page.inert = true
    if (!reveal && mode === 'slide') setRevealEdge(page, 'right', 0)
    if (!reveal && mode === 'fade') gsap.set(page, { opacity: 0 })
    if (ready) void (async () => {
      if (frameTask.current) {
        const frame = await frameTask.current
        if (signal.aborted) return
        frameTask.current = null
        if (frame?.valid()) {
          setSceneryHandoff(true)
          outgoing = mountHomeFrame(frame, mode, false)
        } else frame?.dispose()
      }
      /*
       * 先交接、后等绘制。静帧已铺满主壳，此刻撤走首页屏幕上看不出差别；
       * 撤走后主壳以可见身份连续出帧，后面的绘制确认和擦除才可靠。
       * 设置页此刻仍由整幅静帧遮住，不会被提前看到。
       * 首页盖着主壳期间系统合成器不一定采纳主壳的新帧，撤走首页时仍可能先露出只有背景的旧画面；
       * 主进程在隐藏前会先要一帧来降低概率，但没有完全消除。
       */
      await reveal?.()
      if (signal.aborted) return
      const finish = () => { settled.current = true; timeline = undefined; clean() }
      if (mode === 'none' && reveal) { finish(); return }
      await waitForSettingsPaint(signal)
      if (signal.aborted) return
      if (mode === 'none' || (reveal && !outgoing)) { finish(); return }
      timeline = gsap.timeline({ defaults: settingsTiming(mode, true), onComplete: finish })
      if (outgoing) {
        outgoing.animate(timeline)
        activeEntries.set(page, timeline)
      } else if (mode === 'slide') timeline.to(page, { maskPosition: '100% 0%' }, 0)
      else timeline.to(page, { opacity: 1 }, 0)
      if (content && mode === 'slide') timeline.fromTo(content, { x: dy(16) }, { x: 0 }, 0)
      window.addEventListener('resize', () => timeline?.progress(timeline.reversed() ? 0 : 1), { signal, once: true })
    })()
    return () => { controller.abort(); timeline?.kill(); clean() }
  }, [ready, mode, reveal, readFrame])
  return pageRef
}
