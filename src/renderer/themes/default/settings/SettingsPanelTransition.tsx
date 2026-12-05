// 页签切换期间同时保留进入和离开的面板；旧视图只参与过渡，快速往返从当前动画姿态续接。
import { startTransition, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import gsap from 'gsap'
import type { SettingsPageTransition } from '@shared/types/appearance'
import { dy } from '@renderer/gsap/marketMotion'
import { useReducedMotion } from '@renderer/hooks/useReducedMotion'
import { clearSettingsMotion, setRevealEdge, settingsTiming } from './settingsMotion'

export function SettingsPanelTransition({ tab, tabs, preset, renderPanel }: {
  tab: string; tabs: readonly { id: string }[]; preset: SettingsPageTransition; renderPanel: (id: string) => ReactNode
}) {
  const [scene, setScene] = useState<{ current: string; leaving: string | null }>({ current: tab, leaving: null })
  const mode = useReducedMotion() ? 'none' : preset
  const seen = useRef(new WeakSet<HTMLElement>())
  const activeMotion = useRef<gsap.core.Timeline | null>(null)
  const enteringRef = useRef<HTMLDivElement>(null)
  const leavingRef = useRef<HTMLDivElement>(null)
  if (scene.current !== tab && (mode === 'none' || !scene.leaving || scene.leaving === tab)) {
    setScene({ current: tab, leaving: mode === 'none' ? null : scene.current })
  }
  const direction = tabs.findIndex(item => item.id === scene.current) < tabs.findIndex(item => item.id === scene.leaving) ? -1 : 1

  useLayoutEffect(() => {
    const entering = enteringRef.current, leaving = leavingRef.current
    if (!entering) return
    const returning = seen.current.has(entering)
    seen.current.add(entering)
    entering.inert = !!leaving
    if (!leaving) {
      clearSettingsMotion(entering)
      return
    }
    leaving.inert = true
    const finish = () => {
      clearSettingsMotion(entering)
      // 上一次动效的回调即使晚到，也只能收尾发起该动效的场景。
      startTransition(() => setScene(latest => latest === scene ? { current: scene.current, leaving: null } : latest))
    }
    if (mode === 'none' || (mode === 'fade' && entering.dataset.settingsReveal)) {
      gsap.set(leaving, { opacity: 0 })
      finish(); return
    }
    const slide = mode === 'slide'
    const start = direction > 0 ? 0 : 100, end = 100 - start
    let remaining: number
    if (slide) {
      if (!entering.dataset.settingsReveal) {
        setRevealEdge(entering, direction > 0 ? 'right' : 'left', start)
        gsap.set(entering, { x: direction * dy(12), opacity: 1 })
      }
      if (!leaving.dataset.settingsReveal) {
        setRevealEdge(leaving, direction > 0 ? 'left' : 'right', start)
        gsap.set(leaving, { opacity: 1 })
      }
      remaining = Math.abs(end - parseFloat(entering.style.maskPosition)) / 100
    } else {
      if (!returning) gsap.set(entering, { opacity: 0 })
      remaining = 1 - Number(gsap.getProperty(entering, 'opacity'))
    }
    const timing = settingsTiming(mode)
    const maskPosition = `${end}% 0%`
    const timeline = gsap.timeline({ defaults: { ...timing, duration: timing.duration * Math.min(1, Math.max(0.18, remaining)) }, onComplete: finish })
      .to(leaving, slide ? { maskPosition, x: -direction * dy(6) } : { opacity: 0 }, 0)
      .to(entering, slide ? { maskPosition, x: 0 } : { opacity: 1 }, 0)
    activeMotion.current = timeline
    return () => { timeline.kill(); activeMotion.current = null }
  }, [scene, mode, direction])

  useLayoutEffect(() => {
    activeMotion.current?.timeScale(tab === scene.current ? 1 : 2.5)
  }, [tab, scene])

  return <div className="settings-panel-stage" data-switching={scene.leaving ? mode : undefined}>
    {[scene.leaving, scene.current].map(id => id !== null && <div key={id} ref={id === scene.current ? enteringRef : leavingRef}
      className="settings-panel" data-leaving={id !== scene.current || undefined} aria-hidden={id !== scene.current || undefined}>
      {renderPanel(id)}
    </div>)}
  </div>
}
