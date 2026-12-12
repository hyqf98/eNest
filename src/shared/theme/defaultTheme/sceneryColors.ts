import type { AppearanceColorMode, ThemeVariant } from '@shared/types/appearance'

/** 画景只提供色彩底稿，用户调色和强调色派生仍由统一外观解析器处理。 */
const river = {
  light: {
    '--bg': '#f2efe5', '--surface': '#fffef8', '--surface-2': '#eaece3', '--surface-3': '#dce3d9',
    '--text': '#172c29', '--text-2': '#334e49', '--text-3': '#49605a', '--accent': '#122420',
    '--border': 'rgba(38,69,61,0.13)', '--border-strong': 'rgba(38,69,61,0.28)',
  },
  dark: {
    '--bg': '#112128', '--surface': '#1a3036', '--surface-2': '#273f45', '--surface-3': '#354f54',
    '--text': '#f4f5ed', '--text-2': '#d3e2dc', '--text-3': '#b8cdc7', '--accent': '#e8f3ed',
    '--border': 'rgba(197,222,210,0.15)', '--border-strong': 'rgba(197,222,210,0.29)',
  },
} satisfies Record<AppearanceColorMode, ThemeVariant['tokens']>

const coast = {
  light: {
    '--bg': '#e2f2ff', '--surface': '#f9fcff', '--surface-2': '#e2effc', '--surface-3': '#cbdff4',
    '--text': '#0b2748', '--text-2': '#223f61', '--text-3': '#345371', '--accent': '#095ca7',
    '--border': 'rgba(26,83,138,0.14)', '--border-strong': 'rgba(26,83,138,0.3)',
  },
  dark: {
    '--bg': '#0a1934', '--surface': '#102342', '--surface-2': '#1d365a', '--surface-3': '#2b466a',
    '--text': '#f5faff', '--text-2': '#d4e7fc', '--text-3': '#bed3ef', '--accent': '#93d2ff',
    '--border': 'rgba(167,212,255,0.18)', '--border-strong': 'rgba(167,212,255,0.34)',
  },
} satisfies Record<AppearanceColorMode, ThemeVariant['tokens']>

export function sceneryColors(effect: string, mode: AppearanceColorMode): ThemeVariant['tokens'] | undefined {
  if (effect === 'ink-ferry') return river[mode]
  if (effect === 'summer-coast') return coast[mode]
}
