/**
 * 插件卡片、精选位和标签共用位图渲染；加载失败时依次回退备用图和字形，布局尺寸不变。
 * 尺寸与圆角规范见 @shared/plugin/marketPresentation 的 PLUGIN_ICON_*：
 * 源图推荐 256px、最小 128px；卡片 48px、精选位 64px、标签 20–24px，默认 cover 与 28% 圆角。
 */
import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { PLUGIN_ICON_OBJECT_FIT, PLUGIN_ICON_RADIUS_RATIO } from '@shared/plugin/marketPresentation'
import './pluginIcon.css'

export type PluginIconSlot = 'card' | 'featured' | 'tab'

/** 首次失败后的等待；每次重试翻倍，到上限后停。给开机初期网络未就绪、代理未连上这类瞬时失败留出恢复窗口。 */
const RETRY_DELAYS_MS = [2000, 5000, 10000, 20000] as const

interface Props {
  /** 图标 URL；缺省或加载失败时回退 glyph */
  src?: string
  fallbackSrc?: string
  glyph: string
  /** 色块背景（渐变/底色），img 成功时仍作底层 */
  style?: CSSProperties
  slot?: PluginIconSlot
  /** 显式边长（px）；缺省由 slot CSS 类决定 */
  size?: number
  className?: string
  alt?: string
  /**
   * 位图填充方式。默认 `cover` 适合插件方形图标；本机应用图标来自系统
   * （macOS ICNS、Windows 可执行文件、Linux 主题），常带透明留白或非方形比例，
   * `cover` 会把内容裁掉，这类场景要传 `contain`。
   */
  fit?: 'cover' | 'contain'
}

export function PluginIcon({ src, fallbackSrc, glyph, style, slot = 'card', size, className, alt, fit }: Props) {
  const [failed, setFailed] = useState(false)
  const [failedFallback, setFailedFallback] = useState<string>()
  /** 每次重试自增；只用来让 <img> 重新挂载，URL 本身不变（目录地址按段数严格解析，不能附加参数）。 */
  const [attempt, setAttempt] = useState(0)
  const image = src && !failed ? src : fallbackSrc !== src && fallbackSrc !== failedFallback ? fallbackSrc : undefined

  useEffect(() => {
    setFailed(false)
    setFailedFallback(undefined)
    setAttempt(0)
  }, [src])

  // 失败后按退避间隔重试：图标地址不含版本号，目录刷新时 src 不变，
  // 不主动重试的话一次瞬时失败会让卡片在整个运行期都停在字形上。
  useEffect(() => {
    if (!failed || !src || attempt >= RETRY_DELAYS_MS.length) return
    const timer = setTimeout(() => { setFailed(false); setAttempt(value => value + 1) }, RETRY_DELAYS_MS[attempt])
    return () => clearTimeout(timer)
  }, [failed, src, attempt])

  const objectFit = fit ?? PLUGIN_ICON_OBJECT_FIT
  const classes = ['plugin-icon', `plugin-icon-${slot}`, objectFit === 'contain' ? 'plugin-icon-contain' : '', className].filter(Boolean).join(' ')
  const sized: CSSProperties = size
    ? {
        width: size,
        height: size,
        borderRadius: size * PLUGIN_ICON_RADIUS_RATIO,
        ...style,
      }
    : { ...style }

  return (
    <span className={classes} style={sized} aria-hidden={alt ? undefined : true}>
      {image ? (
        <img
          key={`${image}#${attempt}`}
          src={image}
          alt={alt ?? ''}
          loading={slot === 'tab' ? 'eager' : 'lazy'}
          draggable={false}
          onError={() => image === src ? setFailed(true) : setFailedFallback(image)}
        />
      ) : (
        <span className="plugin-icon-glyph">{glyph}</span>
      )}
    </span>
  )
}
