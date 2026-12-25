// 海浪画布：把帧里的序列交给 WaveRenderer，并按可见性、动画档位和帧率偏好决定浪是否流动。
// 鼠标悬停时把横坐标换算成「往前第几秒」，由卡片画竖线和读数气泡。
import { useEffect, useRef } from 'react'
import { useAnimationLevel, useReducedMotion } from '@renderer/hooks/useAnimationLevel'
import { WaveRenderer, readThemeColor, shiftHue, tint, WAVE_OVERSHOOT_PX, type WaveFpsMode } from './waveRenderer'

export interface WaveHover {
  /** 鼠标所在的横坐标，相对卡片可见宽度，0 到 1 */
  x: number
  /** 序列下标，已按左侧补的空位对齐 */
  index: number
}

/**
 * 暂停条件：页面隐藏、卡片滚出视口、动画档位低、系统减少动态效果、帧率偏好选了静止，任一成立就停掉逐帧循环。
 * 浪高仍会跟着新数据更新，只是每次只画一帧。
 * 和背景动效不同，这里不看窗口焦点：用户常把窗口放在一边、点着别的程序，同时瞄着曲线看，失焦时数据照样每秒更新，浪不该僵住。
 * 渲染器实例放在 ref 里，两个 effect 共用：建实例的 effect 只在暂停条件变化时重跑，换帧的 effect 只换序列。
 */
export function WaveChart({ series, colorName, fallbackColor, hueShift = 0, lightness = 0, saturation = 0, fpsMode = 'auto', onHover }: {
  series: ReadonlyArray<number | null>
  /** 主题变量名，如 --accent；主题切换时重新取色 */
  colorName: string
  fallbackColor: string
  /** 从主题色旋转多少度；只在需要区分的卡上用，偏移控制在邻近区间 */
  hueShift?: number
  /** 在色相不变的前提下调亮多少，用来从同一色做出深、中、浅三档 */
  lightness?: number
  /** 调饱和度多少。换了色相的卡要压一点，不然会比同色系的那几张跳出来 */
  saturation?: number
  /** 帧率偏好；调度器本身由页面设一次，这里只用它判断是不是该静止 */
  fpsMode?: WaveFpsMode
  /** 鼠标在曲线上移动、离开时回调；离开时传 null */
  onHover?: (hover: WaveHover | null) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<WaveRenderer | null>(null)
  const seriesRef = useRef(series)
  seriesRef.current = series
  const onHoverRef = useRef(onHover)
  onHoverRef.current = onHover
  const { level } = useAnimationLevel()
  const reducedMotion = useReducedMotion()

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const base = readThemeColor(colorName, fallbackColor)
    const renderer = new WaveRenderer(canvas, { color: () => tint(shiftHue(base(), hueShift), lightness, saturation) })
    rendererRef.current = renderer
    let intersecting = true

    const fit = (): void => {
      const rect = canvas.getBoundingClientRect()
      renderer.resize(rect.width, rect.height, Math.min(window.devicePixelRatio || 1, 2))
    }
    const sync = (): void => {
      renderer.setAnimate(fpsMode !== 'static' && level !== 'low' && !reducedMotion && !document.hidden && intersecting)
    }
    // 画布比卡片右侧宽出一截（见 performance.css），鼠标只可能落在可见的那段里，所以按可见宽度换算
    const onMove = (event: PointerEvent): void => {
      const rect = canvas.getBoundingClientRect()
      const visible = Math.max(1, rect.width - WAVE_OVERSHOOT_PX)
      const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / visible))
      const points = seriesRef.current.length
      const index = points > 1 ? Math.round(x * (points - 1)) : 0
      onHoverRef.current?.({ x: points > 1 ? index / (points - 1) : x, index })
    }
    const onLeave = (): void => onHoverRef.current?.(null)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    const visibility = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => { intersecting = entry?.isIntersecting === true; sync() })
    const onVisibility = (): void => sync()
    // 主题变量写在 <html> 的 style 与 data-theme 上，变了就重画一帧拿新颜色
    const themeObserver = new MutationObserver(() => renderer.refreshColor())
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme', 'class'] })

    renderer.refreshColor()
    fit()
    renderer.setSeries(seriesRef.current)
    sync()
    observer?.observe(canvas)
    visibility?.observe(canvas)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('resize', fit)
    if (onHoverRef.current) {
      canvas.addEventListener('pointermove', onMove)
      canvas.addEventListener('pointerleave', onLeave)
    }
    return () => {
      observer?.disconnect()
      visibility?.disconnect()
      themeObserver.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('resize', fit)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerleave', onLeave)
      renderer.dispose()
      rendererRef.current = null
    }
  }, [colorName, fallbackColor, hueShift, lightness, saturation, fpsMode, level, reducedMotion])

  useEffect(() => { rendererRef.current?.setSeries(series) }, [series])

  return <canvas ref={canvasRef} className="perf-wave" />
}
