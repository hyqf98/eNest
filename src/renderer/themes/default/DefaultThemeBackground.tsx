// 默认主题将已解析的外观选择为程序化效果、色层或媒体；暂停时交给共享资源租期处理。
import { useEffect, useRef } from 'react'
import type { BackgroundConfig } from '@shared/types/appearanceRegistration'
import type { HomeResolvedAppearance } from '@shared/types/home'
import { resolveBackgroundEffect } from '@shared/theme/backgroundEffects'
import { useReducedMotion } from '@renderer/hooks/useReducedMotion'
import { backgroundAtmosphereStyle } from '@renderer/components/backgroundAtmosphere'
import { retainBackgroundResource, type BackgroundResource } from '@renderer/background/backgroundLifetime'
import { bindBackgroundVideoPlayback } from '@renderer/background/videoPlayback'
import type { BackgroundReferenceSize } from '@renderer/background/backgroundEffect'
import { DefaultBackgroundEffect } from './DefaultBackgroundEffect'
import { visibleScenery } from '@renderer/themes/default/scenery/sceneryLayer'

function Media({ media, paused, animate, launch }: { media: BackgroundConfig; paused: boolean; animate: boolean; launch: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const resourceRef = useRef<BackgroundResource | null>(null)
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  useEffect(() => {
    const video = videoRef.current
    const image = imageRef.current
    const lifetime = retainBackgroundResource(() => {
      if (video && media.type === 'video') {
        const playback = bindBackgroundVideoPlayback(video, { enabled: animate, onError: () => undefined })
        video.src = media.value
        playback.sync()
        return playback
      }
      if (image) image.src = media.value
      return { setPaused() {}, dispose() { image?.removeAttribute('src') } }
    }, { paused: pausedRef.current, retainMs: launch ? 0 : undefined })
    resourceRef.current = lifetime
    return () => { resourceRef.current = null; lifetime.dispose() }
  }, [media.type, media.value, animate, launch])
  useEffect(() => { resourceRef.current?.setPaused(paused) }, [paused])
  const style = { objectFit: media.fit, opacity: media.opacity }
  // 首页媒体来自宿主授权的独立资源域，允许卡片从已加载的画面取色。
  const crossOrigin = media.value.startsWith('enest-home://appearance/media/') ? 'anonymous' : undefined
  return media.type === 'video'
    ? <video ref={videoRef} crossOrigin={crossOrigin} className="app-bg-media" style={style} muted loop playsInline aria-hidden />
    : <img ref={imageRef} crossOrigin={crossOrigin} className="app-bg-media" style={style} alt="" draggable={false} aria-hidden />
}

/** Original eNest background engine, packaged with the default theme. */
export function DefaultThemeBackground({ appearance, paused = false, launch = false, prepaint = false, className = 'app-bg', referenceSize }: {
  appearance: Pick<HomeResolvedAppearance, 'theme' | 'background' | 'animation'>
  paused?: boolean
  launch?: boolean
  prepaint?: boolean
  className?: string
  referenceSize?: BackgroundReferenceSize
}) {
  const reducedMotion = useReducedMotion()
  const identity = `${appearance.theme.source}:${appearance.theme.id}:${appearance.theme.version}`
  const effect = resolveBackgroundEffect(appearance.background.effect)
  const media = appearance.background.media
  if (effect?.renderer === 'scenery' && !visibleScenery(appearance.background)) return null
  if (effect) return <DefaultBackgroundEffect key={`${identity}:${effect.renderer}`} effect={{ ...effect, ...(effect.renderer === 'preset' ? { speed: appearance.background.speed } : {}) }}
    level={appearance.animation.effective} continuous={appearance.animation.continuous} background={media} launch={launch} paused={paused} prepaint={prepaint} className={className} referenceSize={referenceSize} />
  // 不透明度降至零时卸载媒体，释放已挂载的图片和视频解码资源。
  if (!media?.value || media.type === 'none' || (appearance.background.opacity ?? media.opacity) === 0) return null
  return <div key={identity} className={className} data-background-media-paused={paused || undefined} aria-hidden>
    {media.type === 'color' ? <div className="app-bg-fill" style={backgroundAtmosphereStyle(media) ?? undefined} />
      : <Media media={media} paused={paused} launch={launch} animate={!reducedMotion && appearance.animation.effective !== 'low' && appearance.animation.continuous} />}
  </div>
}
