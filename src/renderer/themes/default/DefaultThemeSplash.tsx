/** 默认开屏编排品牌节点和背景；宿主页未就绪时保留交接门禁，预览可独立关闭。 */
import { useCallback, useRef } from 'react'
import { playSplash, type SplashHandles } from '@renderer/themes/default/motion/splashMotion'
import type { HomeResolvedAppearance } from '@shared/types/home'
import { useSplashLifecycle, type StartSplash } from '@renderer/themes/default/useSplashLifecycle'
import { BUILTIN_BACKGROUND_EFFECTS } from '@shared/theme/backgroundEffects'
import { backgroundAtmosphereStyle } from '@renderer/components/backgroundAtmosphere'
import { DefaultThemeBackground } from '@renderer/themes/default/DefaultThemeBackground'
import { resolveMediaSrc } from '@renderer/services/themeResources'
import { Button } from '@renderer/components/ui/Button'

export function DefaultThemeSplash({ appearance, hydrated = true, onDone, preview = false, ready = true, prepareExit }: {
  appearance: Pick<HomeResolvedAppearance, 'theme' | 'background' | 'animation' | 'splash'>
  hydrated?: boolean; onDone: () => void; preview?: boolean; ready?: boolean
  prepareExit?: (signal: AbortSignal) => Promise<boolean>
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const level = appearance.animation.effective
  const effect = BUILTIN_BACKGROUND_EFFECTS.find(item => item.id === appearance.background.effect)
  const splash = appearance.splash
  const photo = !effect && splash?.type === 'image' && splash.media?.value ? resolveMediaSrc(splash.media.value) : null
  const atmosphere = backgroundAtmosphereStyle(appearance.background.media)
  const hasUnifiedBackground = Boolean(effect || (atmosphere && !photo?.playable))
  /*
   * 标识样式优先级：主题编排显式指定 > 背景效果声明 > 预设名 > fold。
   * `inherit` 与缺省都表示「不覆盖」，交由背景效果决定。
   */
  const choreography = splash?.choreography
  const declaredMark = choreography?.markStyle && choreography.markStyle !== 'inherit' && choreography.markStyle !== 'none'
    ? choreography.markStyle : null
  const logoStyle = declaredMark ?? effect?.logoStyle ?? (effect?.renderer === 'preset' ? effect.preset : 'fold')
  // 主题可以把副标题换成自己的；未声明时保留内置文案。
  const subtitle = choreography?.subtitle ?? '可组合的桌面工作台'
  // markStyle: 'none' 表示主题不想要标识组装，整块标记留空。
  const hideMark = choreography?.markStyle === 'none'
  const startPlayback = useCallback<StartSplash>((complete, initialReady, animatedLevel) => {
    const root = rootRef.current
    if (!root) return
    const handles: SplashHandles = {
      root,
      hex: root.querySelector('.splash-hex'),
      tileL: root.querySelector('.splash-tile-l'),
      tileR: root.querySelector('.splash-tile-r'),
      node: root.querySelector('.splash-node'),
      wordChars: Array.from(root.querySelectorAll('.splash-word-char')),
      sub: root.querySelector('.splash-sub'),
    }
    return playSplash(handles, complete, animatedLevel, logoStyle, initialReady,
      { exitStyle: choreography?.exitStyle, tempo: choreography?.tempo, prepareExit })
  }, [logoStyle, choreography?.exitStyle, choreography?.tempo, prepareExit])
  useSplashLifecycle(startPlayback, { hydrated, level, onDone, preview, ready })

  return (
    <div className={`splash splash--${level}${hasUnifiedBackground ? ' splash--effect' : ''}${splash?.type === 'none' ? ' splash--theme' : ''}${photo?.playable ? ' splash--photo' : ''}`} ref={rootRef}
      data-ready={hydrated} role={preview ? 'dialog' : undefined} aria-modal={preview || undefined}
      aria-label={preview ? '启动画面预览' : undefined} aria-hidden={!preview || undefined}>
      <div className="splash-bg" />
      {photo?.playable && <img className="splash-photo" src={photo.src} style={{ opacity: splash?.opacity ?? 0.55 }} alt="" draggable={false} />}
      {hasUnifiedBackground && <DefaultThemeBackground appearance={appearance} className="splash-field" launch />}
      {preview && <Button className="splash-close" autoFocus onClick={onDone} aria-label="关闭预览">关闭预览</Button>}
      <div className="splash-stage">
        {!hideMark && <svg className="splash-mark" viewBox="0 0 200 200" width="132" height="132">
          {/* 开口六边形巢 */}
          <path
            className="splash-hex"
            d="M100 28 L162 64 L162 136 L100 172 L38 136 L38 64 Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={1}
          />
          {/* 左插件块 */}
          <g className="splash-tile-l" transform="translate(52 78)">
            <rect x="0" y="0" width="36" height="28" rx="8" fill="currentColor" />
            <rect x="30" y="9" width="10" height="10" rx="3" fill="currentColor" />
          </g>
          {/* 右插件块 */}
          <g className="splash-tile-r" transform="translate(112 94)">
            <rect x="0" y="0" width="36" height="28" rx="8" fill="currentColor" />
            <rect x="-10" y="9" width="10" height="10" rx="3" fill="currentColor" />
          </g>
          {/* 中心智能节点 */}
          <circle className="splash-node" cx="100" cy="100" r="7" fill="currentColor" />
        </svg>}
        <div className="splash-word">
          {'eNest'.split('').map((c, i) => (
            <span className="splash-word-char" key={i}>
              {c}
            </span>
          ))}
        </div>
        <div className="splash-sub">{subtitle}</div>
      </div>
    </div>
  )
}
