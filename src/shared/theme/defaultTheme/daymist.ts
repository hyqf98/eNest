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

/** 默认主题提供少量 macOS 风格预设，统一背景色、玻璃材质和页面层次。 */
export const MACOS_GLASS_PALETTES = [
  {
    id: 'macos-warm', name: '暖色玻璃', nameEn: 'Warm glass',
    css: 'radial-gradient(ellipse 82% 66% at 8% -6%, rgba(255, 202, 164, 0.56), transparent 70%), radial-gradient(ellipse 58% 48% at 92% 2%, rgba(255, 177, 205, 0.32), transparent 76%), linear-gradient(145deg, #f7f4f1 0%, #f1e9e7 54%, #e6edf5 100%)',
    swatch: 'linear-gradient(135deg, #ffd1ad, #f1e9e7 58%, #e6edf5)',
  },
  {
    id: 'macos-rose', name: '玫瑰晨光', nameEn: 'Rose dawn',
    css: 'radial-gradient(ellipse 76% 62% at 4% 0%, rgba(255, 221, 188, 0.62), transparent 72%), radial-gradient(ellipse 60% 54% at 98% 4%, rgba(244, 188, 218, 0.34), transparent 78%), linear-gradient(150deg, #fbf5f0 0%, #f5e9eb 55%, #ebeaf3 100%)',
    swatch: 'linear-gradient(135deg, #ffe0bc, #f5e9eb 58%, #ebeaf3)',
  },
  {
    id: 'macos-ice', name: '冰蓝玻璃', nameEn: 'Ice glass',
    css: 'radial-gradient(ellipse 78% 62% at 2% -8%, rgba(170, 215, 255, 0.55), transparent 70%), radial-gradient(ellipse 62% 48% at 96% 2%, rgba(204, 193, 255, 0.28), transparent 78%), linear-gradient(150deg, #f3f7fb 0%, #e8f0f7 54%, #eef0f6 100%)',
    swatch: 'linear-gradient(135deg, #b9ddff, #e8f0f7 58%, #eef0f6)',
  },
  {
    id: 'macos-graphite', name: '石墨玻璃', nameEn: 'Graphite glass',
    css: 'radial-gradient(ellipse 82% 62% at 4% -8%, rgba(98, 145, 196, 0.34), transparent 72%), radial-gradient(ellipse 62% 52% at 98% 0%, rgba(201, 145, 185, 0.18), transparent 78%), linear-gradient(150deg, #292b31 0%, #222328 58%, #1c1d21 100%)',
    swatch: 'linear-gradient(135deg, #607fa5, #292b31 58%, #1c1d21)',
  },
] as const satisfies ReadonlyArray<ThemeBackgroundPaletteDeclaration>

/** 切到纯色背景时保留晴雾原有的紫色起点，不跟随按钮强调色。 */
export const DAYMIST_SOLID_COLOR = '#7040ac'

/** 晴雾的彩色留给背景；主操作取品牌开屏的墨色与雾白，文字对比色由主题解析器派生。 */
export const DAYMIST_TOKENS = {
  light: {
    '--bg': '#f5f5f7', '--surface': '#ffffff', '--surface-2': '#eef0f5', '--surface-3': '#e5e7ed',
    '--text': '#1d1d1f', '--text-2': '#5f6066', '--text-3': '#86868b', '--accent': '#007aff',
    '--border': 'rgba(30,30,34,0.10)', '--border-strong': 'rgba(30,30,34,0.18)',
  },
  dark: {
    '--bg': '#1c1c1e', '--surface': '#2c2c2e', '--surface-2': '#363638', '--surface-3': '#444446',
    '--text': '#f5f5f7', '--text-2': '#b8b8bd', '--text-3': '#8e8e93', '--accent': '#0a84ff',
    '--border': 'rgba(255,255,255,0.12)', '--border-strong': 'rgba(255,255,255,0.20)',
  },
} as const
