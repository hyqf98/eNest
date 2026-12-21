/** 高档卡片共用当前背景的光色。画景复用原始色板，其他动效取画面中的主光色。 */
import { useLayoutEffect, useRef } from 'react'
import { parseThemeColor } from '@shared/theme/colors'
import { sceneryColors } from '@shared/theme/defaultTheme/sceneryColors'
import type { HomeResolvedAppearance } from '@shared/types/home'

const effectLight: Record<string, string> = {
  fold: '#78aaff', aurora: '#3ee8c4', orbit: '#ffae69', ripple: '#54c7ef',
}

/** 复用已解码的图片或视频首帧，每次切换只缩小取色一次。灰度画面沿用主题强调色。 */
function mediaLight(element: HTMLImageElement | HTMLVideoElement): string | undefined {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d')
  if (!context) return
  try {
    context.imageSmoothingQuality = 'high'
    context.drawImage(element, 0, 0, 1, 1)
    const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data
    if (alpha && Math.max(r, g, b) - Math.min(r, g, b) > 8) return `rgb(${r} ${g} ${b})`
  } catch { /* 媒体已释放或当前文档无权取色时，使用主题强调色。 */ }
}

export function useCatalogLight(appearance?: HomeResolvedAppearance) {
  const workspace = useRef<HTMLDivElement>(null)
  const background = appearance?.background
  const mode = appearance?.mode
  const active = appearance?.animation.effective === 'high' && (background?.opacity ?? background?.media?.opacity ?? 1) > 0
  const effect = background?.effect
  const { type, value } = background?.media ?? {}

  useLayoutEffect(() => {
    const root = workspace.current
    if (!root || !active || !mode) return
    const setLight = (color?: string) => {
      if (color) root.style.setProperty('--catalog-light-source', color)
    }
    const media = root.querySelector<HTMLImageElement | HTMLVideoElement>(':scope > .app-bg > .app-bg-media')
    const event = type === 'video' ? 'loadeddata' : 'load'
    const ready = () => {
      // 切换背景时旧资源可能刚好完成加载，只接收当前画面。
      if (!media || media.currentSrc !== value) return
      media.removeEventListener(event, ready)
      setLight(mediaLight(media))
    }
    if (effect && effect !== 'none') {
      setLight(sceneryColors(effect, mode)?.['--accent'] ?? effectLight[effect])
    } else if (type === 'color' && value) {
      // 默认渐变的首个色标决定氛围色，随主题的渐变直接使用强调色。
      setLight(parseThemeColor(value) ? value : value.match(/#[\da-f]{3,8}\b|rgba?\([^()]+\)/i)?.[0])
    } else if (media) {
      const loaded = media instanceof HTMLVideoElement ? media.readyState >= 2 : media.complete && media.naturalWidth > 0
      if (loaded && media.currentSrc === value) ready()
      else media.addEventListener(event, ready)
    }
    return () => {
      media?.removeEventListener(event, ready)
      root.style.removeProperty('--catalog-light-source')
    }
  }, [active, mode, effect, type, value])
  return workspace
}
