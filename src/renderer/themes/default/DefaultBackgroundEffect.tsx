// 方格与画景只用 CSS；需要画布的预设按可见性申请资源，不跨实例复用 WebGL 上下文。
import { useEffect, useRef, useState } from 'react'
import type { ResolvedBackgroundEffect } from '@shared/theme/backgroundEffects'
import { startBackgroundEffect, type BackgroundReferenceSize } from '@renderer/background/backgroundEffect'
import { bindBackgroundVideoPlayback } from '@renderer/background/videoPlayback'
import { retainBackgroundResource, type BackgroundResource } from '@renderer/background/backgroundLifetime'
import type { AnimationLevel, BackgroundConfig } from '@shared/types/appearanceRegistration'
import { useReducedMotion } from '@renderer/hooks/useReducedMotion'
import { backgroundAtmosphereStyle, backgroundAtmosphereWashStyle } from '@renderer/components/backgroundAtmosphere'
import { bindBackdropMotion } from './backdropMotion'
import { bindSceneryLayer } from '@renderer/themes/default/scenery/sceneryLayer'
import '@renderer/styles/backgroundEffect.css'

interface Props {
  level: AnimationLevel
  background?: BackgroundConfig | null
  effect: ResolvedBackgroundEffect
  className?: string
  launch?: boolean
  paused?: boolean
  continuous?: boolean
  referenceSize?: BackgroundReferenceSize
}

export function DefaultBackgroundEffect({ effect, level, background, className = '', launch = false, paused = false, continuous = true, referenceSize }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const posterRef = useRef<HTMLImageElement>(null)
  const resourceRef = useRef<BackgroundResource | null>(null)
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const reducedMotion = useReducedMotion()
  const grid = effect.renderer === 'grid'
  const scenery = effect.renderer === 'scenery' ? effect.id : undefined
  const cssMotion = grid || scenery
  const atmosphere = cssMotion ? null : backgroundAtmosphereStyle(background)
  const [failed, setFailed] = useState(false)
  const staticMotion = reducedMotion || level === 'low' || !continuous
  const preset = effect.renderer === 'preset' ? effect.preset : undefined
  const speed = effect.renderer === 'preset' ? effect.speed : undefined
  const [color0, color1, color2] = effect.renderer === 'preset' ? effect.colors ?? [] : []
  const videoSource = effect.renderer === 'video' ? effect.video : undefined
  const videoPoster = effect.renderer === 'video' ? effect.poster : undefined
  useEffect(() => { setFailed(false) }, [videoSource, videoPoster])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const motion = scenery ? bindSceneryLayer(container, scenery, !staticMotion, pausedRef.current, launch)
      : grid && !staticMotion ? bindBackdropMotion(container, pausedRef.current, launch) : undefined
    if (!motion) return
    resourceRef.current = motion
    return () => { resourceRef.current = null; motion.dispose() }
  }, [scenery, grid, staticMotion, launch])

  useEffect(() => {
    setFailed(false)
    const container = containerRef.current
    if (!container || !preset) return
    let started = false
    const lifetime = retainBackgroundResource(() => {
      const canvas = document.createElement('canvas')
      canvas.setAttribute('aria-hidden', 'true')
      container.appendChild(canvas)
      setFailed(false)
      const effect = startBackgroundEffect(canvas, {
        preset, level, launch: launch && !started, reducedMotion, continuous, referenceSize,
        colors: color0 && color1 && color2 ? [color0, color1, color2] : undefined,
        speed, onError: () => setFailed(true),
      })
      started = true
      return { setPaused: effect.setPaused, dispose() { effect.dispose(); canvas.remove() } }
    }, { paused: pausedRef.current, retainMs: launch ? 0 : undefined })
    resourceRef.current = lifetime
    return () => { resourceRef.current = null; lifetime.dispose() }
  // Registry/theme refreshes recreate descriptors; only rendering inputs own GPU lifetime.
  }, [preset, color0, color1, color2, speed, level, launch, reducedMotion, continuous, referenceSize])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !videoSource || staticMotion) return
    setFailed(false)
    const lifetime = retainBackgroundResource(() => {
      setFailed(false)
      const playback = bindBackgroundVideoPlayback(video, {
        enabled: true,
        onError: () => setFailed(true),
      })
      if (videoPoster) video.poster = videoPoster
      video.src = videoSource
      playback.sync()
      return { setPaused: playback.setPaused, dispose() { playback.dispose(); video.removeAttribute('poster') } }
    }, { paused: pausedRef.current, retainMs: launch ? 0 : undefined })
    resourceRef.current = lifetime
    return () => { resourceRef.current = null; lifetime.dispose() }
  }, [videoSource, videoPoster, staticMotion, launch])

  useEffect(() => {
    const image = posterRef.current
    if (!image || !videoPoster || !staticMotion) return
    const lifetime = retainBackgroundResource(() => {
      image.src = videoPoster
      return { setPaused() {}, dispose() { image.removeAttribute('src') } }
    }, { paused: pausedRef.current, retainMs: launch ? 0 : undefined })
    resourceRef.current = lifetime
    return () => { resourceRef.current = null; lifetime.dispose() }
  }, [videoSource, videoPoster, staticMotion, launch])

  useEffect(() => { resourceRef.current?.setPaused(paused) }, [paused])

  /*
   * paused 只停动画循环，不再整体隐藏这一层。
   * 此前 `visibility: hidden` 会在低动画档 / 窗口失焦 / 被遮挡时把整个背景层抹掉，
   * 于是标题栏与设置卡片调到透明后，露出的只有 body 的纯色底——
   * 看起来就像"透明没生效"。canvas 侧已改为暂停时保留静态首帧。
   */
  return <div ref={containerRef} className={`background-effect ${className}${grid ? ' prism-grid' : ''}${scenery ? ' scenic-effect' : ''}${failed ? ' background-effect--fallback' : ''}`}
    data-background-effect={effect.id} aria-hidden>
    {effect.renderer === 'video' && (staticMotion
      ? effect.poster && <img ref={posterRef} className="background-effect-poster" alt="" draggable={false}
          onError={() => setFailed(true)} />
      : <video ref={videoRef} key={effect.video} muted loop playsInline preload="auto" />)}
    {atmosphere && <>
      <div className="background-atmosphere-wash" style={backgroundAtmosphereWashStyle(atmosphere)} />
      <div className="background-atmosphere background-atmosphere--blend" style={atmosphere} />
    </>}
  </div>
}
