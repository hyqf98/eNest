import type { ThemeBackgroundPaletteDeclaration } from '@shared/types/appearance'

/** 晴雾只属于默认主题。色带由左向右交叠，上下留出纸面；透明色在深浅底上自然合成。 */
export const DAYMIST_PALETTE = {
  id: 'daymist', name: '晴雾', nameEn: 'Daymist',
  css: [
    'radial-gradient(ellipse 57% 60% at 3% 59%, rgba(65,182,249,0.48), transparent 85%)',
    'radial-gradient(ellipse 48% 46% at 31% 39%, rgba(154,112,245,0.43), transparent 86%)',
    'radial-gradient(ellipse 47% 43% at 64% 48%, rgba(247,141,199,0.46), transparent 87%)',
    'radial-gradient(ellipse 50% 64% at 98% 60%, rgba(255,169,91,0.42), transparent 88%)',
  ].join(', '),
  swatch: 'linear-gradient(105deg, #abe0fa, #c9b9f4 36%, #f3c5df 64%, #ffdab8)',
} as const satisfies ThemeBackgroundPaletteDeclaration

/** 切到纯色背景时保留晴雾原有的紫色起点，不跟随按钮强调色。 */
export const DAYMIST_SOLID_COLOR = '#7040ac'

/** 晴雾的彩色留给背景；主操作取品牌开屏的墨色与雾白，文字对比色由主题解析器派生。 */
export const DAYMIST_TOKENS = {
  light: {
    '--bg': '#fbfafc', '--surface': '#ffffff', '--surface-2': '#f2f0f6', '--surface-3': '#e9e6ef',
    '--text': '#211e2b', '--text-2': '#544e61', '--text-3': '#696273', '--accent': '#122420',
    '--border': 'rgba(41,32,58,0.10)', '--border-strong': 'rgba(41,32,58,0.21)',
  },
  dark: {
    '--bg': '#191721', '--surface': '#24212d', '--surface-2': '#2e2a39', '--surface-3': '#393444',
    '--text': '#f6f3fa', '--text-2': '#ccc4d8', '--text-3': '#b1a7c0', '--accent': '#e8f3ed',
    '--border': 'rgba(239,232,249,0.11)', '--border-strong': 'rgba(239,232,249,0.22)',
  },
} as const
