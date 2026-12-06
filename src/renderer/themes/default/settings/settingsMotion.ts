// 设置入场先尝试在预算内读取首页静帧，设置实际完成绘制后交接窗口；拿不到静帧直接降级。
import { useLayoutEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import type { SettingsPageTransition } from '@shared/types/appearance'
import { SETTINGS_FRAME_BUDGET_MS } from '@shared/theme/settingsTransitionFrame'
import { d, dy, ease } from '@renderer/gsap/marketMotion'
import { useReducedMotion } from '@renderer/hooks/useReducedMotion'
import { waitForSettingsPaint } from '@renderer/features/settings/settingsPaint'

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

/**
 * 设置页透明，底下就是主壳的画景。首页静帧与主壳画景是两份各自播放的实例，小船位置并不相同，
 * 过渡期间它会在半透明的设置页后显形（像一只错位的幽灵船）。标记期间先收起主壳的小船，
 * 只留与静帧一致的山水底图；过渡结束移除标记，小船再淡入回到画面。
 */
function setSceneryHandoff(active: boolean): void {
  if (active) document.documentElement.dataset.settingsHandoff = ''
  else delete document.documentElement.dataset.settingsHandoff
}

/**
 * 设置页退场：view 已离开设置、但页面仍挂载的这一次提交里启动反向过渡。
 * 原生首页此时已在下方显示，设置页沿入场的同一条遮罩推回起始位置后被擦走。
 * 过渡被打断（退场中途返回设置）时在这里复位遮罩与位移，页面回到可以重新入场的干净状态。
 */
export function useSettingsExitMotion(leaving: boolean, preset: SettingsPageTransition) {
  const reduced = useReducedMotion()
  useLayoutEffect(() => {
    if (!leaving) return
    const page = document.querySelector<HTMLElement>('.page-settings')
    // 页面尚未挂载或已随其它状态卸载时无从过渡，交由保留时限正常收尾。
    if (!page || reduced || preset === 'none') return
    const content = page.querySelector<HTMLElement>('.settings-shell')
    const targets = content ? [page, content] : [page]
    const timing = settingsTiming(preset)
    if (preset === 'slide') {
      // 入场把遮罩从 0% 推到 100%；退场从 100% 推回 0%，与入场互为逆过程。
      setRevealEdge(page, 'right', 100)
      gsap.to(page, { maskPosition: '0% 0%', ...timing })
      if (content) gsap.to(content, { x: dy(16), ...timing })
    } else {
      gsap.to(page, { opacity: 0, ...timing })
    }
    return () => {
      for (const target of targets) gsap.killTweensOf(target)
      // 仍在文档里说明设置页没有随退场卸载，而是被重新进入：清掉退场留下的半程状态。
      if (page.isConnected) clearSettingsMotion(page)
    }
  }, [leaving, preset, reduced])
}

type ReadHomeFrame = () => Promise<string | null>

async function prepareHomeFrame(read: ReadHomeFrame, signal: AbortSignal): Promise<HTMLImageElement | null> {
  let deadline = 0, expired = false
  let image: HTMLImageElement | undefined
  const discard = () => { expired = true; image?.removeAttribute('src') }
  signal.addEventListener('abort', discard, { once: true })
  try {
    return await Promise.race([
      (async () => {
        const src = await read()
        if (!src || signal.aborted || expired) return null
        image = new Image()
        image.className = 'settings-home-frame'
        image.alt = ''
        image.draggable = false
        image.src = src
        await image.decode()
        return expired || signal.aborted ? null : image
      })(),
      new Promise<null>(resolve => { deadline = window.setTimeout(() => { discard(); resolve(null) }, SETTINGS_FRAME_BUDGET_MS) }),
    ])
  } catch { return null }
  finally { window.clearTimeout(deadline); signal.removeEventListener('abort', discard) }
}

export function useSettingsEntryMotion(ready: boolean, preset: SettingsPageTransition, reveal?: () => Promise<void>, readFrame?: ReadHomeFrame) {
  const pageRef = useRef<HTMLElement>(null)
  const settled = useRef(false)
  const frameTask = useRef<Promise<HTMLImageElement | null> | null>(null)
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
    let outgoing: HTMLImageElement | null = null
    let timeline: gsap.core.Timeline | undefined
    const clean = () => {
      outgoing?.remove()
      outgoing?.removeAttribute('src')
      outgoing = null
      page.inert = false
      clearSettingsMotion(page)
      setSceneryHandoff(false)
      if (content && mode === 'slide') gsap.set(content, { clearProps: 'transform' })
    }
    page.inert = true
    // 只在有静帧交接时收起小船：直接降级显示的设置页底下没有要对齐的静帧。
    if (reveal && readFrame) setSceneryHandoff(true)
    if (!reveal && mode === 'slide') setRevealEdge(page, 'right', 0)
    if (!reveal && mode === 'fade') gsap.set(page, { opacity: 0 })
    if (ready) void (async () => {
      if (frameTask.current) {
        const frame = await frameTask.current
        if (signal.aborted) return
        frameTask.current = null
        outgoing = frame
        if (outgoing) {
          if (mode === 'slide') {
            setRevealEdge(outgoing, 'left', 0)
            setRevealEdge(page, 'right', 0)
          }
          document.body.append(outgoing)
        }
      }
      /*
       * 先交接、后等绘制。静帧已铺满主壳，此刻撤走首页屏幕上看不出差别；
       * 撤走后主壳以可见身份连续出帧，后面的绘制确认和擦除才可靠。
       * 设置页此刻仍整幅透明，不会被提前看到。
       * 首页盖着主壳期间系统合成器不一定采纳主壳的新帧，撤走首页时仍可能先露出只有背景的旧画面；
       * 主进程在隐藏前会先要一帧来降低概率，但没有完全消除。
       */
      await reveal?.()
      if (signal.aborted) return
      await waitForSettingsPaint(signal)
      if (signal.aborted) return
      const finish = () => { settled.current = true; timeline = undefined; clean() }
      if (mode === 'none' || (reveal && !outgoing)) { finish(); return }
      timeline = gsap.timeline({ defaults: settingsTiming(mode, true), onComplete: finish })
      if (mode === 'slide') {
        timeline.to(outgoing ? [outgoing, page] : page, { maskPosition: '100% 0%' }, 0)
        if (content) timeline.fromTo(content, { x: dy(16) }, { x: 0 }, 0)
      } else {
        timeline.to(outgoing ?? page, { opacity: outgoing ? 0 : 1 }, 0)
      }
    })()
    return () => { controller.abort(); timeline?.kill(); clean() }
  }, [ready, mode, reveal, readFrame])
  return pageRef
}
