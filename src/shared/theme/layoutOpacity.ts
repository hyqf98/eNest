/** 布局存储不透明度。声明、校验和预览共用同一范围，设置页才换算成透明度。 */
export const LAYOUT_OPACITY = {
  tabOpacity: { property: '--appearance-tab-opacity', slider: { default: 0, min: 0, max: 1, step: 0.05 } },
  cardOpacity: { property: '--appearance-card-opacity', slider: { default: 0.2, min: 0, max: 1, step: 0.05 } },
  marketCardOpacity: { property: '--market-card-opacity', slider: { default: 0.82, min: 0.6, max: 1, step: 0.01 } },
  downloadOpacity: { property: '--download-opacity', slider: { default: 0.92, min: 0.8, max: 1, step: 0.01 } },
} as const

export type LayoutOpacityKey = keyof typeof LAYOUT_OPACITY
export const LAYOUT_OPACITY_KEYS = Object.keys(LAYOUT_OPACITY) as LayoutOpacityKey[]

export function layoutOpacityValue(key: LayoutOpacityKey, value: unknown): number {
  const { slider } = LAYOUT_OPACITY[key]
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(slider.min, Math.min(slider.max, value)) : slider.default
}
