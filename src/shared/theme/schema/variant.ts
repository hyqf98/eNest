import type { AppearanceBackground, AppearanceComponents, AppearanceFonts, AppearanceLayout, AppearanceSplash, PluginDetailTransition, SettingsPageTransition, SplashChoreography, ThemeColorToken, ThemeNotificationKey, ThemeNotificationStyle, ThemeVariant } from '@shared/types/appearance'
import type { AnimationLevel } from '@shared/types/appearanceRegistration'
import { LAYOUT_OPACITY, LAYOUT_OPACITY_KEYS, type LayoutOpacityKey } from '@shared/theme/layoutOpacity'
import { ANIMATION_LEVELS, color, exactObject, fail, fontStack, HOST_BASE, MEDIA_EFFECT, numberInRange, object, optionalBackground, safeVariantId, SPLASH_EXIT_STYLES, SPLASH_MARK_STYLES, SPLASH_SUBTITLE_MAX, SPLASH_TEMPO_RANGE, SPLASH_TYPES, text, TOKEN_KEYS, validTabStyle } from '@shared/theme/appearanceValues'

export const BACKGROUND_KEYS = new Set<string>(['texture', 'intensity', 'speed', 'direction', 'effect', 'media', 'warmth', 'grain', 'scale', 'wash', 'kind', 'palette', 'color', 'opacity', 'fit'])
export const FONT_KEYS = new Set<string>(['body', 'heading', 'mono', 'scale', 'cjk', 'latin'])
export const LAYOUT_KEYS = new Set<string>(['density', 'gap', 'sidebarWidth', 'contentWidth', 'columns', 'tabStyle', ...LAYOUT_OPACITY_KEYS, 'tabAutoHide', 'orbDock', 'settingsTransition', 'detailTransition'])

export function validSettingsTransition(value: unknown): value is SettingsPageTransition {
  return value === 'slide' || value === 'fade' || value === 'none'
}

export function validDetailTransition(value: unknown): value is PluginDetailTransition {
  return value === 'pop' || value === 'card' || value === 'fade' || value === 'none'
}

export const SPLASH_KEYS = new Set<string>(['type', 'media', 'opacity', 'choreography'])

/** 编排参数只接受四个已定义键；未知键直接拒绝，避免主题塞进未实现的设定。 */
export const SPLASH_CHOREOGRAPHY_KEYS = new Set<string>(['markStyle', 'exitStyle', 'subtitle', 'tempo'])

export const BACKGROUND_KINDS = new Set(['none', 'gradient', 'color', 'image', 'video'])

export const NOTIFICATION_KEYS = new Set<string>(['layout', 'accent', 'radius', 'borderWidth', 'density', 'shadow'])

const NOTIFICATION_ENUMS = {
  layout: ['card', 'compact', 'banner'],
  accent: ['stripe', 'icon', 'none'],
  shadow: ['none', 'soft', 'raised'],
} as const

const TOKEN_NAME = /^--[A-Za-z0-9_-]{1,126}$/

/** 色板 ID 只来自内置列表和该主题包已通过校验的声明。 */
function paletteId(value: unknown, path: string, paletteIds: ReadonlySet<string>): string {
  const id = safeVariantId(value, path)
  return paletteIds.has(id) ? id : fail(`${path} is not a declared atmosphere preset`)
}

export function validateTokens(value: unknown, path: string): Record<string, string> {
  const bag = object(value, path)
  const result: Record<string, string> = {}
  if (Object.keys(bag).length > 128) fail(`${path} contains too many tokens`)
  for (const [key, raw] of Object.entries(bag)) {
    if (!TOKEN_NAME.test(key)) fail(`${path}.${key} is not a custom property`)
    if (!TOKEN_KEYS.has(key)) fail(`${path}.${key} is not a semantic appearance token`)
    if (typeof raw !== 'string' || !raw.trim() || raw.length > 200 || /[\u0000-\u001f\u007f<>\\;{}]/i.test(raw) ||
      /url\s*\(|expression\s*\(|javascript:|@import/i.test(raw) ||
      !/^[\p{L}\p{N}_ #%'"(),.\-]+$/u.test(raw)) fail(`${path}.${key} has an unsafe value`)
    result[key] = raw
  }
  return result
}

/** 亮暗模式复用同一组字段约束；媒体描述始终随声明方的来源校验。 */
export function validateThemeVariant(value: unknown, path: string, source: string, paletteIds: ReadonlySet<string>): ThemeVariant {
  const bag = exactObject(value, path, new Set(['tokens', 'fonts', 'components', 'background', 'layout', 'notifications', 'splash', 'animation']))
  const rawTokens = object(bag.tokens ?? {}, `${path}.tokens`)
  const tokens: Partial<Record<ThemeColorToken, string>> = {}
  for (const [key, raw] of Object.entries(rawTokens)) {
    if (!TOKEN_KEYS.has(key)) fail(`${path}.tokens.${key} is not a semantic token`)
    tokens[key as ThemeColorToken] = color(raw, `${path}.tokens.${key}`)
  }

  const fontsBag = exactObject(bag.fonts, `${path}.fonts`, FONT_KEYS)
  const fonts: AppearanceFonts = {
    body: fontStack(fontsBag.body, `${path}.fonts.body`),
    heading: fontStack(fontsBag.heading, `${path}.fonts.heading`),
    mono: fontStack(fontsBag.mono, `${path}.fonts.mono`),
    scale: numberInRange(fontsBag.scale, `${path}.fonts.scale`, 0.9, 1.3),
    cjk: fontsBag.cjk === undefined ? '' : fontStack(fontsBag.cjk, `${path}.fonts.cjk`),
    latin: fontsBag.latin === undefined ? '' : fontStack(fontsBag.latin, `${path}.fonts.latin`),
  }
  const componentsBag = exactObject(bag.components, `${path}.components`, new Set(Object.keys(HOST_BASE.light.components)))
  const components: AppearanceComponents = {
    controlRadius: numberInRange(componentsBag.controlRadius, `${path}.components.controlRadius`, 0, 24),
    cardRadius: numberInRange(componentsBag.cardRadius, `${path}.components.cardRadius`, 0, 32),
    panelRadius: numberInRange(componentsBag.panelRadius, `${path}.components.panelRadius`, 0, 40),
    borderWidth: numberInRange(componentsBag.borderWidth, `${path}.components.borderWidth`, 0, 6),
  }
  const backgroundBag = exactObject(bag.background, `${path}.background`, BACKGROUND_KEYS)
  const background: AppearanceBackground = {
    media: optionalBackground(backgroundBag.media, `${path}.background.media`, source),
    effect: text(backgroundBag.effect, `${path}.background.effect`, 96, MEDIA_EFFECT),
    texture: safeVariantId(backgroundBag.texture, `${path}.background.texture`),
    intensity: numberInRange(backgroundBag.intensity, `${path}.background.intensity`, 0, 1),
    speed: numberInRange(backgroundBag.speed, `${path}.background.speed`, 0.25, 2),
    direction: numberInRange(backgroundBag.direction, `${path}.background.direction`, 0, 360),
    warmth: backgroundBag.warmth === undefined ? 0.5 : numberInRange(backgroundBag.warmth, `${path}.background.warmth`, 0, 1),
    grain: backgroundBag.grain === undefined ? 0.12 : numberInRange(backgroundBag.grain, `${path}.background.grain`, 0, 1),
    scale: backgroundBag.scale === undefined ? 1 : numberInRange(backgroundBag.scale, `${path}.background.scale`, 0.25, 2),
    wash: backgroundBag.wash === undefined ? 0.35 : numberInRange(backgroundBag.wash, `${path}.background.wash`, 0, 1),
    ...(backgroundBag.kind === undefined ? {} : { kind: BACKGROUND_KINDS.has(String(backgroundBag.kind)) ? backgroundBag.kind as AppearanceBackground['kind'] : fail(`${path}.background.kind is invalid`) }),
    ...(backgroundBag.palette === undefined ? {} : { palette: paletteId(backgroundBag.palette, `${path}.background.palette`, paletteIds) }),
    ...(backgroundBag.color === undefined ? {} : { color: color(backgroundBag.color, `${path}.background.color`) }),
    ...(backgroundBag.opacity === undefined ? {} : { opacity: numberInRange(backgroundBag.opacity, `${path}.background.opacity`, 0, 1) }),
    ...(backgroundBag.fit === undefined ? {} : { fit: backgroundBag.fit === 'cover' || backgroundBag.fit === 'contain' ? backgroundBag.fit : fail(`${path}.background.fit is invalid`) }),
  }
  const layoutBag = exactObject(bag.layout, `${path}.layout`, new Set(['variant', ...LAYOUT_KEYS]))
  const opacity = (key: LayoutOpacityKey) => {
    const { slider } = LAYOUT_OPACITY[key]
    return layoutBag[key] === undefined ? slider.default : numberInRange(layoutBag[key], `${path}.layout.${key}`, slider.min, slider.max)
  }
  const layout: AppearanceLayout = {
    variant: safeVariantId(layoutBag.variant, `${path}.layout.variant`),
    tabStyle: layoutBag.tabStyle === undefined ? 'classic'
      : validTabStyle(layoutBag.tabStyle) ? layoutBag.tabStyle : fail(`${path}.layout.tabStyle is invalid`),
    ...(layoutBag.settingsTransition === undefined ? {} : { settingsTransition: validSettingsTransition(layoutBag.settingsTransition) ? layoutBag.settingsTransition : fail(`${path}.layout.settingsTransition is invalid`) }),
    ...(layoutBag.detailTransition === undefined ? {} : { detailTransition: validDetailTransition(layoutBag.detailTransition) ? layoutBag.detailTransition : fail(`${path}.layout.detailTransition is invalid`) }),
    tabOpacity: opacity('tabOpacity'),
    cardOpacity: layoutBag.cardOpacity === undefined ? HOST_BASE.light.layout.cardOpacity : opacity('cardOpacity'),
    marketCardOpacity: opacity('marketCardOpacity'),
    downloadOpacity: opacity('downloadOpacity'),
    tabAutoHide: layoutBag.tabAutoHide === undefined ? false
      : typeof layoutBag.tabAutoHide === 'boolean' ? layoutBag.tabAutoHide : fail(`${path}.layout.tabAutoHide must be boolean`),
    orbDock: layoutBag.orbDock === undefined ? 'left'
      : layoutBag.orbDock === 'left' || layoutBag.orbDock === 'right' ? layoutBag.orbDock : fail(`${path}.layout.orbDock must be "left" or "right"`),
    density: numberInRange(layoutBag.density, `${path}.layout.density`, 0.8, 1.2),
    gap: numberInRange(layoutBag.gap, `${path}.layout.gap`, 0, 32),
    sidebarWidth: numberInRange(layoutBag.sidebarWidth, `${path}.layout.sidebarWidth`, 220, 440),
    contentWidth: numberInRange(layoutBag.contentWidth, `${path}.layout.contentWidth`, 640, 1920),
    columns: numberInRange(layoutBag.columns, `${path}.layout.columns`, 1, 6),
  }
  const animation = ANIMATION_LEVELS.includes(bag.animation as AnimationLevel)
    ? bag.animation as AnimationLevel
    : fail(`${path}.animation is invalid`)
  const notifications = bag.notifications === undefined ? undefined : notificationStyle(bag.notifications, `${path}.notifications`)
  const splash = bag.splash === undefined ? undefined : splashStyle(bag.splash, `${path}.splash`, source)
  return { tokens, fonts, components, background, layout, ...(notifications ? { notifications } : {}), ...(splash ? { splash } : {}), animation }
}

function splashStyle(value: unknown, path: string, source: string): AppearanceSplash {
  const bag = exactObject(value, path, SPLASH_KEYS)
  if (!SPLASH_TYPES.has(String(bag.type))) fail(`${path}.type is invalid`)
  const media = optionalBackground(bag.media, `${path}.media`, source)
  if (media && media.type !== 'image') fail(`${path}.media must be an image`)
  const choreography = bag.choreography === undefined ? undefined : splashChoreography(bag.choreography, `${path}.choreography`)
  return {
    type: bag.type as AppearanceSplash['type'], media, opacity: numberInRange(bag.opacity, `${path}.opacity`, 0, 1),
    ...(choreography ? { choreography } : {})
  }
}

/** 编排参数校验：枚举值必须在白名单内，tempo 限区间，subtitle 限长度且不含控制字符。 */
function splashChoreography(value: unknown, path: string): SplashChoreography {
  const bag = exactObject(value, path, SPLASH_CHOREOGRAPHY_KEYS)
  const out: SplashChoreography = {}
  if (bag.markStyle !== undefined) {
    if (!SPLASH_MARK_STYLES.has(String(bag.markStyle))) fail(`${path}.markStyle is invalid`)
    out.markStyle = bag.markStyle as SplashChoreography['markStyle']
  }
  if (bag.exitStyle !== undefined) {
    if (!SPLASH_EXIT_STYLES.has(String(bag.exitStyle))) fail(`${path}.exitStyle is invalid`)
    out.exitStyle = bag.exitStyle as SplashChoreography['exitStyle']
  }
  if (bag.subtitle !== undefined) {
    if (typeof bag.subtitle !== 'string' || !bag.subtitle.trim() || bag.subtitle.length > SPLASH_SUBTITLE_MAX
      || /[\u0000-\u001f\u007f]/.test(bag.subtitle)) fail(`${path}.subtitle is invalid`)
    out.subtitle = bag.subtitle.trim()
  }
  if (bag.tempo !== undefined) out.tempo = numberInRange(bag.tempo, `${path}.tempo`, ...SPLASH_TEMPO_RANGE)
  return out
}

export function notificationValueAllowed(key: ThemeNotificationKey, value: unknown): boolean {
  if (key === 'layout' || key === 'accent' || key === 'shadow') {
    return typeof value === 'string' && (NOTIFICATION_ENUMS[key] as readonly string[]).includes(value)
  }
  const range = key === 'density' ? [0.8, 1.2] : key === 'radius' ? [0, 24] : [0, 6]
  return typeof value === 'number' && Number.isFinite(value) && value >= range[0] && value <= range[1]
}

function notificationStyle(value: unknown, path: string): ThemeNotificationStyle {
  const bag = exactObject(value, path, NOTIFICATION_KEYS)
  for (const key of NOTIFICATION_KEYS) {
    if (!notificationValueAllowed(key as ThemeNotificationKey, bag[key])) fail(`${path}.${key} is invalid`)
  }
  return { layout: bag.layout, accent: bag.accent, radius: bag.radius, borderWidth: bag.borderWidth, density: bag.density, shadow: bag.shadow } as ThemeNotificationStyle
}
