/**
 * theme presets — light/dark 内置 Token 预设（单一事实来源）
 * 与 tokens.css 的 :root / [data-theme="dark"] 保持一致；
 * 由统一 appearance 解析器补齐语义 Token；启动前 CSS 使用同名回退值。
 * 修改基础色值时同步 tokens.css；默认主题配色在 builtinThemes.ts 中声明。
 */
import { compositeThemeColor, parseThemeColor } from '@shared/theme/colors'

export const THEME_TOKEN_PRESETS: Record<'light' | 'dark', Record<string, string>> = {
  light: {
    '--bg': '#f5f5f7',
    '--surface': '#ffffff',
    '--surface-2': '#eef0f5',
    '--surface-3': '#e5e7ed',
    '--border': 'rgba(30,30,34,0.10)',
    '--border-strong': 'rgba(30,30,34,0.18)',
    '--text': '#1d1d1f',
    '--text-2': '#5f6066',
    '--text-3': '#86868b',
    '--accent': '#007aff',
    '--ok': '#34c759',
    '--warning': '#ff9f0a',
    '--danger': '#ff3b30',
    '--link': '#007aff'
  },
  dark: {
    '--bg': '#1c1c1e',
    '--surface': '#2c2c2e',
    '--surface-2': '#363638',
    '--surface-3': '#444446',
    '--border': 'rgba(255,255,255,0.12)',
    '--border-strong': 'rgba(255,255,255,0.20)',
    '--text': '#f5f5f7',
    '--text-2': '#b8b8bd',
    '--text-3': '#8e8e93',
    '--accent': '#0a84ff',
    '--ok': '#30d158',
    '--warning': '#ff9f0a',
    '--danger': '#ff453a',
    '--link': '#0a84ff'
  }
}

function luminance(channels: number[]): number {
  const linear = channels.slice(0, 3).map((channel) => {
    const value = Math.max(0, Math.min(255, channel)) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722
}

/** 与主题允许的颜色语法一致；半透明强调色先叠到底色上再计算对比度。 */
function accentContrast(tokens: Record<string, string>, mode: 'light' | 'dark'): string {
  const accent = parseThemeColor(tokens['--accent'])
  if (!accent) return mode === 'light' ? '#ffffff' : '#292c2e'
  const presetBg = parseThemeColor(THEME_TOKEN_PRESETS[mode]['--bg'])!
  const background = compositeThemeColor(parseThemeColor(tokens['--bg']) ?? presetBg, presetBg)
  const surface = compositeThemeColor(parseThemeColor(tokens['--surface']) ?? background, background)
  const value = luminance(compositeThemeColor(accent, surface))
  const whiteContrast = 1.05 / (value + 0.05)
  const charcoalContrast = (value + 0.05) / (luminance([41, 44, 46]) + 0.05)
  return whiteContrast >= charcoalContrast ? '#ffffff' : '#292c2e'
}

/** 派生色与当前 Token 同步；主题包和用户显式提供的派生色仍然优先。 */
export function resolveThemePalette(
  mode: 'light' | 'dark',
  overrides: Record<string, string> = {},
  packTokens: Record<string, string> = {}
): Record<string, string> {
  const explicit = { ...packTokens, ...overrides }
  const tokens = { ...THEME_TOKEN_PRESETS[mode], ...explicit }
  const soft = mode === 'light' ? 12 : 16
  const derived = {
    '--accent-contrast': accentContrast(tokens, mode),
    '--accent-soft': `color-mix(in srgb, ${tokens['--accent']} ${soft}%, transparent)`,
    '--ok-soft': `color-mix(in srgb, ${tokens['--ok']} ${soft}%, transparent)`,
    '--warning-soft': `color-mix(in srgb, ${tokens['--warning']} ${soft}%, transparent)`,
    '--danger-soft': `color-mix(in srgb, ${tokens['--danger']} ${soft}%, transparent)`,
    '--link': tokens['--accent'],
    '--glow-color': tokens['--accent'],
    '--bg-dot': `color-mix(in srgb, ${tokens['--text']} 5%, transparent)`,
    '--border-dashed': tokens['--border-strong'],
  }
  return { ...tokens, ...derived, ...explicit }
}
