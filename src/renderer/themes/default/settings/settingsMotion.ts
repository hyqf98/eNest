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
        outgoing = frame
        if (outgoing) {
          if (mode === 'slide') {
            setRevealEdge(outgoing, 'left', 0)
            setRevealEdge(page, 'right', 0)
          }
          document.body.append(outgoing)
        }
      }
      await waitForSettingsPaint(signal)
      if (signal.aborted) return
      // 交接原生首页前先画好设置与静帧；否则隐藏首页时会露出未填充的视口。
      await reveal?.()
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
