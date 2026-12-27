/** 仅将宿主已解析的外观映射为样式，让独立窗口按需加载，省去主题注册、迁移和设置规则。 */
import type { ResolvedAppearance, ThemeNotificationStyle } from '@shared/types/appearance'
import { LAYOUT_OPACITY, LAYOUT_OPACITY_KEYS, layoutOpacityValue } from './layoutOpacity'

export const DEFAULT_NOTIFICATION_STYLE: Readonly<ThemeNotificationStyle> = Object.freeze({
  layout: 'card', accent: 'stripe', radius: 16, borderWidth: 1, density: 1, shadow: 'soft',
})

/** Shared by trusted shell, Home and opted-in plugin style adapters. */
export function appearanceStyleProperties(
  appearance: Pick<ResolvedAppearance, 'theme' | 'tokens' | 'fonts' | 'components' | 'background' | 'layout'> & Partial<Pick<ResolvedAppearance, 'notifications'>>,
  options: { baseFontSize?: 13 | 14 } = {},
): Record<string, string> {
  const notifications = appearance.notifications ?? DEFAULT_NOTIFICATION_STYLE
  return {
    ...appearance.tokens,
    '--font': appearance.fonts.body,
    '--font-heading': appearance.fonts.heading || appearance.fonts.body,
    '--font-mono': appearance.fonts.mono,
    '--mono': appearance.fonts.mono,
    '--font-size-base': `${Number(((options.baseFontSize ?? 14) * appearance.fonts.scale).toFixed(2))}px`,
    '--appearance-font-scale': String(appearance.fonts.scale),
    '--appearance-control-radius': `${appearance.components.controlRadius}px`,
    '--appearance-card-radius': `${appearance.components.cardRadius}px`,
    '--appearance-panel-radius': `${appearance.components.panelRadius}px`,
    '--appearance-border-width': `${appearance.components.borderWidth}px`,
    '--appearance-notification-radius': `${notifications.radius}px`,
    '--appearance-notification-border-width': `${notifications.borderWidth}px`,
    '--appearance-notification-density': String(notifications.density),
    '--appearance-density': String(appearance.layout.density),
    ...Object.fromEntries(LAYOUT_OPACITY_KEYS.map(key => [LAYOUT_OPACITY[key].property, String(layoutOpacityValue(key, appearance.layout[key]))])),
    '--appearance-tab-autohide': appearance.layout.tabAutoHide ? '1' : '0',
    '--appearance-orb-dock': appearance.layout.orbDock === 'right' ? 'right' : 'left',
    '--appearance-gap': `${appearance.layout.gap}px`,
    '--appearance-sidebar-width': `${appearance.layout.sidebarWidth}px`,
    '--appearance-content-width': `${appearance.layout.contentWidth}px`,
    '--appearance-columns': String(Math.round(appearance.layout.columns)),
    '--appearance-bg-effect': appearance.background.effect,
    '--appearance-bg-opacity': String(appearance.background.opacity ?? appearance.background.media?.opacity ?? 1),
    '--appearance-bg-texture': appearance.background.texture,
    '--appearance-bg-intensity': String(appearance.background.intensity),
    '--appearance-bg-speed': String(appearance.background.speed),
    '--appearance-bg-duration': `${40 - ((appearance.background.speed - 0.25) / 1.75) * 16}s`,
    '--appearance-bg-direction': `${appearance.background.direction}deg`,
    '--appearance-bg-warmth': String(appearance.background.warmth ?? 0.5),
    '--appearance-bg-grain': String(appearance.background.grain ?? 0.12),
    '--appearance-bg-scale': String(appearance.background.scale ?? 1),
    '--appearance-bg-wash': String(appearance.background.wash ?? 0.35),
  }
}
