import type { ThemeBackgroundPaletteDeclaration } from '@shared/types/appearance'

/** 晴雾只属于默认主题。色带由左向右交叠，上下留出纸面；透明色在深浅底上自然合成。 */
export const DAYMIST_PALETTE = {
  id: 'daymist', name: '晴雾', nameEn: 'Daymist',
  css: [
    'radial-gradient(ellipse 58% 64% at 4% 54%, rgba(79,170,255,0.34), transparent 84%)',
    'radial-gradient(ellipse 48% 46% at 30% 32%, rgba(138,125,246,0.24), transparent 86%)',
    'radial-gradient(ellipse 50% 46% at 66% 48%, rgba(255,165,205,0.26), transparent 88%)',
    'radial-gradient(ellipse 54% 66% at 98% 64%, rgba(255,196,130,0.22), transparent 88%)',
  ].join(', '),
  swatch: 'linear-gradient(105deg, #b9e3ff, #d8d0fa 36%, #f6d5e7 64%, #ffe1c1)',
} as const satisfies ThemeBackgroundPaletteDeclaration

/** 使用主题底色调出玻璃渐变，预设缩略图和实际画面同步跟随明暗模式。 */
function glassPaint(left: string, right: string, base: string) {
  return [
    `radial-gradient(ellipse 78% 70% at 4% -6%, ${left}, transparent 73%)`,
    `radial-gradient(ellipse 64% 56% at 98% 2%, ${right}, transparent 80%)`,
    `linear-gradient(148deg, var(--bg), color-mix(in srgb, var(--bg) 91%, ${base}) 56%, var(--surface-2))`
  ].join(', ')
}

export const MACOS_GLASS_PALETTES = [
  {
    id: 'macos-warm', name: '暖色玻璃', nameEn: 'Warm glass',
    css: glassPaint('rgba(255, 150, 64, .21)', 'rgba(247, 123, 177, .16)', '#dc916d'),
  },
  {
    id: 'macos-rose', name: '玫瑰晨光', nameEn: 'Rose dawn',
    css: glassPaint('rgba(246, 104, 147, .22)', 'rgba(188, 125, 233, .17)', '#df75aa'),
  },
  {
    id: 'macos-ice', name: '冰蓝玻璃', nameEn: 'Ice glass',
    css: glassPaint('rgba(52, 158, 255, .21)', 'rgba(122, 104, 252, .16)', '#6797ef'),
  },
  {
    id: 'macos-graphite', name: '石墨玻璃', nameEn: 'Graphite glass',
    css: glassPaint('rgba(82, 122, 168, .26)', 'rgba(121, 114, 144, .18)', '#677893'),
  },
] as const satisfies ReadonlyArray<ThemeBackgroundPaletteDeclaration>

/** 同一预设在浅底使用浓色按钮和白字，在深底使用明亮按钮和墨色字。用户自选色由外观解析器优先应用。 */
export function glassAccent(palette: string | undefined, mode: 'light' | 'dark'): string | undefined {
  switch (palette) {
    case 'macos-rose': return mode === 'light' ? '#a63269' : '#ff9bbc'
    case 'macos-ice': return mode === 'light' ? '#3657c6' : '#a0b7ff'
    case 'macos-graphite': return mode === 'light' ? '#31568e' : '#91bbf9'
    case 'macos-warm': return mode === 'light' ? '#065dc7' : '#68b8ff'
    default: return undefined
  }
}

/** 切到纯色背景时保留晴雾原有的紫色起点，不跟随按钮强调色。 */
export const DAYMIST_SOLID_COLOR = '#7040ac'

/** 默认正文和次要文字在半透明卡片上也需要足够的明暗差。 */
export const DAYMIST_TOKENS = {
  light: {
    '--bg': '#f5f5f7', '--surface': '#ffffff', '--surface-2': '#eef0f5', '--surface-3': '#e5e7ed',
    '--text': '#1c1d22', '--text-2': '#494e59', '--text-3': '#59606c', '--accent': '#005dcb',
    '--ok': '#096b3a', '--warning': '#954800', '--danger': '#ae1f30',
    '--border': 'rgba(30,30,34,0.10)', '--border-strong': 'rgba(30,30,34,0.18)',
  },
  dark: {
    '--bg': '#1c1c1e', '--surface': '#2c2c2e', '--surface-2': '#363638', '--surface-3': '#444446',
    '--text': '#f7f7fa', '--text-2': '#d5d6dd', '--text-3': '#b7b9c4', '--accent': '#5eb3ff',
    '--ok': '#61e59b', '--warning': '#ffbf66', '--danger': '#ffa19b',
    '--border': 'rgba(255,255,255,0.12)', '--border-strong': 'rgba(255,255,255,0.20)',
  },
} as const
