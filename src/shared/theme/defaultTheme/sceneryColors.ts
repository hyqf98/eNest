import type { AppearanceColorMode, ThemeVariant } from '@shared/types/appearance'
import type { ResolvedBackgroundEffect } from '@shared/theme/backgroundEffects'

type SceneryId = Extract<ResolvedBackgroundEffect, { renderer: 'scenery' }>['id']

/** 画景只提供色彩底稿，用户调色和强调色派生仍由统一外观解析器处理。 */
const SCENERY_COLORS: Record<SceneryId, Record<AppearanceColorMode, ThemeVariant['tokens']>> = {
  'ink-ferry': {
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
  },
  'qingming-bridge': {
    light: {
      '--bg': '#efe9dc', '--surface': '#faf7ef', '--surface-2': '#eee6d6', '--surface-3': '#e2d7c3',
      '--text': '#352e24', '--text-2': '#554a39', '--text-3': '#675946', '--accent': '#795a37',
      '--border': 'rgba(98,81,56,0.13)', '--border-strong': 'rgba(98,81,56,0.26)',
    },
    dark: {
      '--bg': '#211e1b', '--surface': '#2c2823', '--surface-2': '#39322a', '--surface-3': '#494035',
      '--text': '#f4ebdd', '--text-2': '#e0d2bb', '--text-3': '#cdbca4', '--accent': '#d7b483',
      '--border': 'rgba(218,198,164,0.14)', '--border-strong': 'rgba(218,198,164,0.27)',
    },
  },
  'rainy-alley': {
    light: {
      '--bg': '#e2ebe9', '--surface': '#f4f8f6', '--surface-2': '#e6eeeb', '--surface-3': '#d6e2df',
      '--text': '#203334', '--text-2': '#364e4e', '--text-3': '#496260', '--accent': '#356966',
      '--border': 'rgba(46,74,73,0.13)', '--border-strong': 'rgba(46,74,73,0.26)',
    },
    dark: {
      '--bg': '#152124', '--surface': '#1e2e30', '--surface-2': '#293b3d', '--surface-3': '#35494a',
      '--text': '#e7f1ed', '--text-2': '#c9ded8', '--text-3': '#b2cac4', '--accent': '#90c9bb',
      '--border': 'rgba(173,207,199,0.14)', '--border-strong': 'rgba(173,207,199,0.27)',
    },
  },
  'summer-coast': {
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
  },
  'cloud-whale': {
    light: {
      '--bg': '#e9eef5', '--surface': '#f8f6f7', '--surface-2': '#eeebf2', '--surface-3': '#e1deeb',
      '--text': '#303448', '--text-2': '#494d63', '--text-3': '#5a5c73', '--accent': '#585987',
      '--border': 'rgba(77,80,110,0.13)', '--border-strong': 'rgba(77,80,110,0.26)',
    },
    dark: {
      '--bg': '#1b1c2a', '--surface': '#272736', '--surface-2': '#333042', '--surface-3': '#413c51',
      '--text': '#f0ecf5', '--text-2': '#ddd6e8', '--text-3': '#c7bfd9', '--accent': '#c6b6e5',
      '--border': 'rgba(197,189,224,0.14)', '--border-strong': 'rgba(197,189,224,0.28)',
    },
  },
  'ring-horizon': {
    light: {
      '--bg': '#e4ebf3', '--surface': '#f4f7fa', '--surface-2': '#e4ebf3', '--surface-3': '#d3dfea',
      '--text': '#223347', '--text-2': '#3a5065', '--text-3': '#4c6379', '--accent': '#405b80',
      '--border': 'rgba(60,82,108,0.13)', '--border-strong': 'rgba(60,82,108,0.26)',
    },
    dark: {
      '--bg': '#151b28', '--surface': '#202737', '--surface-2': '#2b3344', '--surface-3': '#394255',
      '--text': '#efede7', '--text-2': '#dbd7cd', '--text-3': '#c5bfb4', '--accent': '#d8b888',
      '--border': 'rgba(182,192,217,0.14)', '--border-strong': 'rgba(182,192,217,0.27)',
    },
  },
  'firefly-forest': {
    light: {
      '--bg': '#e7ecdf', '--surface': '#f5f7ef', '--surface-2': '#e8eddd', '--surface-3': '#dbe3cc',
      '--text': '#2b3929', '--text-2': '#43533c', '--text-3': '#51624a', '--accent': '#506542',
      '--border': 'rgba(73,88,59,0.13)', '--border-strong': 'rgba(73,88,59,0.26)',
    },
    dark: {
      '--bg': '#17211e', '--surface': '#202e28', '--surface-2': '#2a3b33', '--surface-3': '#384a40',
      '--text': '#e9efe4', '--text-2': '#d0dfce', '--text-3': '#b8ccb9', '--accent': '#a4c9a9',
      '--border': 'rgba(175,207,182,0.14)', '--border-strong': 'rgba(175,207,182,0.28)',
    },
  },
}

export function sceneryColors(effect: string, mode: AppearanceColorMode): ThemeVariant['tokens'] | undefined {
  if (Object.hasOwn(SCENERY_COLORS, effect)) return SCENERY_COLORS[effect as SceneryId][mode]
}
