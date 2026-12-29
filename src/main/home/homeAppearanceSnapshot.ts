/** 从权威外观生成 Workspace 可读快照，只转交公开材质、媒体引用与必要布局参数。 */
import type { ResolvedAppearance, ThemePackV2 } from '@shared/types/appearance'
import { type BackgroundConfig } from '@shared/types/appearanceRegistration'
import type { HomeAppearanceSnapshot } from '@shared/types/home'
import { publicAppearanceFonts, publicAppearanceMedia } from '@main/theme/appearanceResources'
import { declaredPalettePaints } from '@shared/theme/appearance'
import { resolveLoadingRunner } from '@shared/theme/animationLevel'
import { layoutOpacityValue } from '@shared/theme/layoutOpacity'
import { themePackRegistry } from '@main/theme/themePacks'

function boundedBackgroundValue(value: unknown, minimum = 0, maximum = 1): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum ? value : undefined
}

function homeMedia(value: BackgroundConfig | null, declaredPaints?: ReadonlySet<string>): HomeAppearanceSnapshot['appearance']['background']['media'] {
  const media = publicAppearanceMedia(value, declaredPaints)
  if (!media) return null
  if (media.type === 'color') return { type: 'color', value: media.value, fit: 'cover', opacity: boundedBackgroundValue(media.opacity) ?? 0.8 }
  const pattern = media.type === 'video'
    ? /^enest:\/\/appearance\/media\/([a-f0-9]{64}\.(?:mp4|webm|mov))$/
    : /^enest:\/\/appearance\/media\/([a-f0-9]{64}\.(?:png|jpe?g|gif|webp|svg|ico))$/
  const match = pattern.exec(media.value)
  if (!match) return null
  return {
    type: media.type,
    value: `enest-home://appearance/media/${match[1]}`,
    fit: media.fit === 'contain' ? 'contain' : 'cover',
    opacity: boundedBackgroundValue(media.opacity) ?? 0.8
  }
}

/** Keep only rendering values; the theme/profile/font bags stay host-private. */
export function getHomeAppearanceSnapshot(candidate: ResolvedAppearance): HomeAppearanceSnapshot {
  const selectedFonts = new Set([candidate.fonts.body, candidate.fonts.heading, candidate.fonts.mono].flatMap(stack => stack.split(',').map(value => value.trim().replace(/^(["'])(.*)\1$/, '$2'))))
  // Workspace 单独过滤媒体，激活预览与已发布快照都按实际呈现的主题取色板。
  const pack = themePackRegistry.getByIdentity(candidate.theme)
  const activePack = (pack as Partial<ThemePackV2> | null)?.schemaVersion === 2 ? pack as ThemePackV2 : undefined
  const declaredPaints = declaredPalettePaints(activePack, candidate.theme)
  const fonts = (candidate.resources?.fonts ?? publicAppearanceFonts(candidate.fonts)).slice(0, 8)
    .filter(font => typeof font.family === 'string' && font.family.length <= 128 && !/[\u0000-\u001f\u007f]/.test(font.family) && selectedFonts.has(font.family) && /^enest:\/\/appearance\/font\/[a-f0-9]{64}$/.test(font.url))
    .map(font => ({ family: font.family, url: font.url.replace('enest://', 'enest-home://') }))
  return {
    resources: { fonts },
    appearance: {
      version: candidate.version,
      revision: candidate.revision,
      theme: {
        source: candidate.theme.source,
        id: candidate.theme.id,
        name: candidate.theme.name,
        version: candidate.theme.version,
        legacy: candidate.theme.legacy
      },
      requestedMode: candidate.requestedMode,
      mode: candidate.mode,
      tokens: { ...candidate.tokens },
      fonts: { body: candidate.fonts.body, heading: candidate.fonts.heading, mono: candidate.fonts.mono, scale: candidate.fonts.scale,
        cjk: candidate.fonts.cjk, latin: candidate.fonts.latin },
      components: {
        controlRadius: candidate.components.controlRadius,
        cardRadius: candidate.components.cardRadius,
        panelRadius: candidate.components.panelRadius,
        borderWidth: candidate.components.borderWidth
      },
      notifications: {
        layout: candidate.notifications.layout,
        accent: candidate.notifications.accent,
        radius: candidate.notifications.radius,
        borderWidth: candidate.notifications.borderWidth,
        density: candidate.notifications.density,
        shadow: candidate.notifications.shadow
      },
      background: {
        media: homeMedia(candidate.background.media, declaredPaints),
        kind: candidate.background.kind,
        palette: candidate.background.palette,
        color: candidate.background.color,
        opacity: boundedBackgroundValue(candidate.background.opacity),
        fit: candidate.background.fit,
        effect: candidate.background.effect,
        texture: candidate.background.texture,
        intensity: candidate.background.intensity,
        speed: candidate.background.speed,
        direction: candidate.background.direction,
        warmth: boundedBackgroundValue(candidate.background.warmth),
        grain: boundedBackgroundValue(candidate.background.grain),
        scale: boundedBackgroundValue(candidate.background.scale, 0.25, 2),
        wash: boundedBackgroundValue(candidate.background.wash)
      },
      splash: candidate.splash ? { type: candidate.splash.type, media: homeMedia(candidate.splash.media, declaredPaints), opacity: boundedBackgroundValue(candidate.splash.opacity) ?? 0.55 } : undefined,
      layout: {
        variant: candidate.layout.variant,
        tabStyle: candidate.layout.tabStyle,
        tabOpacity: layoutOpacityValue('tabOpacity', candidate.layout.tabOpacity),
        marketCardOpacity: layoutOpacityValue('marketCardOpacity', candidate.layout.marketCardOpacity),
        downloadOpacity: layoutOpacityValue('downloadOpacity', candidate.layout.downloadOpacity),
        ...(candidate.layout.detailTransition ? { detailTransition: candidate.layout.detailTransition } : {}),
        density: candidate.layout.density,
        gap: candidate.layout.gap,
        sidebarWidth: candidate.layout.sidebarWidth,
        contentWidth: candidate.layout.contentWidth,
        columns: candidate.layout.columns
      },
      animation: {
        requested: candidate.animation.requested,
        effective: candidate.animation.effective,
        continuous: candidate.animation.continuous,
        runner: resolveLoadingRunner(candidate.animation.runner)
      }
    }
  }
}
