/** 胶囊只裁切内容。内层按视口和内容独立排版，外层的逐帧伸缩不会再次触发测量。 */
import { useLayoutEffect, useRef, type CSSProperties, type RefObject } from 'react'
import gsap from 'gsap'
import { d, dy, ease } from '@renderer/gsap/marketMotion'
import type { DropletRequest, DropletState } from '@shared/types/droplet'
import {
  DROPLET_EXPANDED_HEIGHT, DROPLET_EXPANDED_WIDTH, DROPLET_FRAME_INSET, DROPLET_TOP_GAP,
  DROPLET_IDLE_HEIGHT, DROPLET_IDLE_WIDTH, DROPLET_RADIUS
} from '@shared/droplet/geometry'

export const dropletGeometry = {
  '--droplet-inset': DROPLET_FRAME_INSET + 'px',
  '--droplet-top': DROPLET_TOP_GAP + 'px',
  '--droplet-idle-width': DROPLET_IDLE_WIDTH + 'px',
  '--droplet-idle-height': DROPLET_IDLE_HEIGHT + 'px',
  '--droplet-max-width': DROPLET_EXPANDED_WIDTH + 'px',
  '--droplet-max-height': DROPLET_EXPANDED_HEIGHT + 'px'
} as CSSProperties

export function useDropletMotion(
  body: RefObject<HTMLDivElement>,
  contentKey: string | undefined,
  settlingHandle: string | undefined,
  level: DropletState['appearance']['animation']['effective'] | undefined,
  reduceMotion: boolean,
  request: (action: DropletRequest) => void,
  retire: () => void
) {
  const reported = useRef<{ width: number; height: number }>()
  const acknowledged = useRef<string>()
  useLayoutEffect(() => {
    const shell = body.current
    if (!shell) return
    const active = shell.querySelector<HTMLElement>('[data-droplet-content="in"]')
    const shine = shell.querySelector<HTMLElement>('.droplet-shine')
    let outgoing = shell.querySelector<HTMLElement>('[data-droplet-content="out"]')
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let timeline: gsap.core.Timeline | undefined
    let disposed = false

    const complete = () => {
      if (disposed) return
      const size = reported.current
      if (active && size) request({ type: 'measure', ...size, finished: true })
      if (outgoing) {
        outgoing = null
        retire()
      }
      if (settlingHandle && acknowledged.current !== settlingHandle) {
        acknowledged.current = settlingHandle
        request({ type: 'settled', handle: settlingHandle })
      }
    }

    const sync = (initial: boolean) => {
      if (disposed) return
      const available = Math.max(1, window.innerWidth - 2 * DROPLET_FRAME_INSET)
      const width = active?.offsetWidth || Math.min(DROPLET_IDLE_WIDTH, available)
      const height = active?.offsetHeight || DROPLET_IDLE_HEIGHT
      const previous = reported.current
      const changed = previous?.width !== width || previous.height !== height
      if (changed) {
        // 首次上报是原生窗口的就绪信号，隐藏窗口可能根本没有下一帧。
        reported.current = { width, height }
        request({ type: 'measure', width, height, finished: false })
      } else if (!initial) return

      timeline?.kill()
      const compact = active?.classList.contains('droplet-compact')
      const panelRadius = Number.parseFloat(getComputedStyle(shell).getPropertyValue('--appearance-panel-radius')) || 24
      const radius = compact ? height / 2 : Math.min(height / 2, Math.max(22, Math.min(34, panelRadius + 4)))
      const target = { width, height, borderRadius: active ? radius : DROPLET_RADIUS }
      // 视觉隐藏与原生窗口隐藏由同一次退场完成。系统减少动态效果时直接落到终态。
      if (reduceMotion || reduced.matches || (!active && !outgoing)) {
        gsap.set(shell, { ...target, opacity: active ? 1 : 0, y: 0, scale: 1 })
        if (shine) gsap.set(shine, { opacity: 0 })
        if (active) gsap.set(active, { opacity: 1, scale: 1, y: 0 })
        complete()
        return
      }

      // 只在内容退场且外轮廓到位后给宿主回执，打断时从当前尺寸续接。
      const expanding = !!active && (!previous || width > previous.width || height > previous.height)
      const arriving = !!active && !outgoing && Number(gsap.getProperty(shell, 'opacity')) === 0
      const duration = d(expanding ? 0.47 : 0.34) * (level === 'low' ? 1.55 : 1)
      const spread = arriving ? duration * .34 : 0
      timeline = gsap.timeline({ onComplete: complete })
      if (shine) gsap.set(shine, { opacity: 0 })
      if (active) {
        // 顶部落下一颗水珠，触底时横向铺开。中途切换内容会从当前轮廓接续。
        if (arriving) {
          gsap.set(shell, { width: 24, height: 29, borderRadius: 16, y: dy(-12), scale: .74 })
          timeline.to(shell, { width: 40, height: 24, y: dy(4), opacity: 1, scale: 1,
            duration: spread, ease: ease('power2.in') }, 0)
        }
        timeline.to(shell, { opacity: 1, scale: 1, y: 0, duration: duration * .58, ease: ease('power3.out') }, spread)
        if (shine && initial && expanding) {
          timeline.fromTo(shine, { xPercent: -110 }, {
            xPercent: 185, duration: duration * .88, ease: ease('sine.inOut')
          }, spread + duration * .12)
          timeline.to(shine, { opacity: .67, duration: duration * .2, ease: ease('power2.out') }, spread + duration * .12)
            .to(shine, { opacity: 0, duration: duration * .58, ease: ease('power2.in') }, spread + duration * .36)
        }
      }
      if (outgoing) {
        timeline.to(outgoing, {
          opacity: 0, scale: 0.93, y: dy(-5), duration: duration * 0.4, ease: ease('power2.in')
        }, 0)
      }
      if (active && expanding) {
        // 宽度先到，底边随后落位。回弹量限制在窗口留白内，避免裁掉最长正文的两侧。
        timeline.to(shell, {
          width: width + dy(6), borderRadius: target.borderRadius,
          duration: duration * .61, ease: ease('power2.out')
        }, spread).to(shell, { height: height + dy(4), duration: duration * .62, ease: ease('power2.out') }, spread + duration * .07)
          .to(shell, { ...target, duration: duration * .31, ease: ease('power2.out') }, spread + duration * .69)
      } else if (active) {
        timeline.to(shell, { ...target, duration, ease: ease('power3.inOut') }, 0)
      } else {
        timeline.to(shell, { ...target, duration: duration * .65, ease: ease('power3.inOut') }, duration * .05)
          .to(shell, { width: 26, height: 26, opacity: 0, scale: .65, y: dy(-9), duration: duration * .36, ease: ease('power2.in') }, duration * .7)
      }
      if (active) {
        if (initial && Number(gsap.getProperty(active, 'opacity')) === 0) {
          gsap.set(active, { scale: 0.9, y: dy(-5) })
        }
        const reveal = spread + (initial ? duration * (outgoing ? .32 : .23) : 0)
        timeline.to(active, {
          opacity: 1, scale: 1, y: 0, duration: duration * .67, ease: ease('power3.out')
        }, reveal)
        const mark = active.querySelector('.droplet-mark')
        if (mark && initial && expanding) {
          timeline.fromTo(mark, { scale: .6, y: dy(-4) }, {
            scale: 1, y: 0, duration: duration * .65, ease: ease('back.out(1.2)'), clearProps: 'transform'
          }, reveal)
        }
      }
    }

    sync(true)
    const observer = new ResizeObserver(() => sync(false))
    if (active) observer.observe(active)
    const onResize = () => sync(false)
    const onMotionChange = () => sync(true)
    window.addEventListener('resize', onResize)
    reduced.addEventListener('change', onMotionChange)
    return () => {
      disposed = true
      observer.disconnect()
      window.removeEventListener('resize', onResize)
      reduced.removeEventListener('change', onMotionChange)
      timeline?.kill()
    }
  }, [body, contentKey, settlingHandle, level, reduceMotion, request, retire])
}
