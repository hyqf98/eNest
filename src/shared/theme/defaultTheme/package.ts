/** 唯一内置主题随宿主编译，不从插件仓安装；浅色、深色共用身份和设置声明。 */
import type { ThemePackV2, ThemeSettingsField } from '@shared/types/appearance'
import type { PluginContributes } from '@shared/types/plugin/contributions'
import type { PluginManifest } from '@shared/types/plugin/manifest'
import { THEME_TOKEN_PRESETS } from '@shared/theme/presets'
import { DEFAULT_ANIMATION_LEVEL, DEFAULT_LOADING_RUNNER } from '@shared/theme/animationLevel'
import { BUILTIN_BACKGROUND_EFFECTS, DEFAULT_BACKGROUND_EFFECT } from '@shared/theme/backgroundEffects'
import { LAYOUT_OPACITY, type LayoutOpacityKey } from '@shared/theme/layoutOpacity'
import { DAYMIST_PALETTE, DAYMIST_SOLID_COLOR, DAYMIST_TOKENS, MACOS_GLASS_PALETTES } from './daymist'

export const DEFAULT_THEME_IDENTITY = Object.freeze({ source: 'enest.builtin', id: 'default' } as const)
export const DEFAULT_BODY_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
export const DEFAULT_MONO_FONT = '"SF Mono", "JetBrains Mono", ui-monospace, monospace'

const fonts = {
  body: DEFAULT_BODY_FONT, heading: DEFAULT_BODY_FONT, mono: DEFAULT_MONO_FONT,
  latin: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, sans-serif',
  cjk: '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  scale: 1,
}
const components = { controlRadius: 10, cardRadius: 18, panelRadius: 24, borderWidth: 1 }
const background = {
  media: null, effect: DEFAULT_BACKGROUND_EFFECT, texture: 'none', intensity: 1, speed: 1, direction: 0,
  warmth: 0.5, grain: 0.12, scale: 1, wash: 0.35,
  kind: 'gradient' as const, palette: 'macos-warm', color: DAYMIST_SOLID_COLOR, opacity: 0.85, fit: 'cover' as const,
}
const mediaBackground = [{ field: 'backgroundType', equals: 'image' }, { field: 'backgroundType', equals: 'video' }]
const layout = {
  variant: 'default', tabStyle: 'classic' as const, tabAutoHide: false, orbDock: 'left' as const,
  settingsTransition: 'none' as const, detailTransition: 'none' as const,
  density: 1, gap: 16, sidebarWidth: 280, contentWidth: 1520, columns: 6,
}
const notifications = { layout: 'card' as const, accent: 'stripe' as const, radius: 16, borderWidth: 1, density: 1, shadow: 'soft' as const }
const splash = { type: 'brand' as const, media: null, opacity: 0.55 }

/** 档案存不透明度。只有显式声明透明度的滑杆才反向显示百分比。 */
function transparency(key: LayoutOpacityKey, label: string, labelEn: string): ThemeSettingsField {
  return {
    key, label, labelEn, type: 'slider', presentation: 'transparency',
    ...LAYOUT_OPACITY[key].slider, binding: { target: 'layout', key },
  }
}

function defaultTokens(mode: 'light' | 'dark'): Record<string, string> {
  const tokens: Record<string, string> = { ...THEME_TOKEN_PRESETS[mode], ...DAYMIST_TOKENS[mode] }
  // Link color follows accent until a theme/profile explicitly overrides it.
  delete tokens['--link']
  return tokens
}

const lightTokens = defaultTokens('light')
const pack: ThemePackV2 = {
  id: 'default', name: 'eNest 默认主题', nameEn: 'eNest Default', source: DEFAULT_THEME_IDENTITY.source, mode: 'system', version: 5,
  description: '3 种首页布局，背景与配色自由搭配。',
  descriptionEn: 'Three home layouts with independent backgrounds and colors.',
  schemaVersion: 2, tokens: {}, palettes: [DAYMIST_PALETTE, ...MACOS_GLASS_PALETTES],
  /*
   * 内置主题不声明 quick / settingsPage / chrome.classic：
   * 这三条路径的选择器都会对 `enest.builtin` 直接返回 null（来源被保留给壳内实现），
   * 声明了也不会被加载，只会让读包的人以为存在一个 `index.html`——而它并不存在。
   * chrome 只保留 rail / dock，它们指向真实存在的 orb-overlay.html。
   */
  variants: {
    light: { tokens: lightTokens, fonts: { ...fonts }, components: { ...components }, background: { ...background }, layout: { ...layout }, notifications: { ...notifications }, splash: { ...splash }, animation: DEFAULT_ANIMATION_LEVEL },
    dark: { tokens: defaultTokens('dark'), fonts: { ...fonts }, components: { ...components }, background: { ...background }, layout: { ...layout }, notifications: { ...notifications }, splash: { ...splash }, animation: DEFAULT_ANIMATION_LEVEL },
  },
  settings: {
    version: 10,
    groups: [
      {
        id: 'layout', title: '首页与导航', titleEn: 'Home and navigation', fields: [
          {
            key: 'homeLayout', label: '首页布局', labelEn: 'Home layout', type: 'select', presentation: 'cards',
            default: layout.variant, binding: { target: 'layout', key: 'variant' },
            options: [
              { value: 'default', label: '空间悬浮桌面', labelEn: 'Floating desktop' },
              { value: 'toy', label: '立体玩具桌面', labelEn: 'Toy desktop' },
              { value: 'cinema', label: '沉浸大屏', labelEn: 'Immersive display' },
            ],
          },
          {
            key: 'motion', label: '动画强度', labelEn: 'Motion', type: 'select', default: DEFAULT_ANIMATION_LEVEL,
            help: '中、高档开启首页视差和动态画景。', helpEn: 'Medium and High enable parallax and animated scenes.',
            options: [{ label: '低', labelEn: 'Low', value: 'low' }, { label: '中', labelEn: 'Medium', value: 'medium' }, { label: '高', labelEn: 'High', value: 'high' }],
            binding: { target: 'animation', key: 'level' },
          },
          {
            key: 'loadingRunner', label: '加载动画', labelEn: 'Loading animation', type: 'select', presentation: 'cards',
            default: DEFAULT_LOADING_RUNNER, binding: { target: 'animation', key: 'runner' },
            options: [
              { value: 'sprout', label: '小黄人', labelEn: 'Minion' },
              { value: 'courier', label: '蓝色信使', labelEn: 'Blue Courier' },
            ],
          },
          {
            key: 'tabStyle', label: '标签栏样式', labelEn: 'Tab bar', type: 'select', default: layout.tabStyle,
            options: [{ label: '经典顶栏', labelEn: 'Top tabs', value: 'classic' }, { label: '悬浮圆轨', labelEn: 'Orb rail', value: 'orb' }],
            binding: { target: 'layout', key: 'tabStyle' },
          },
          {
            key: 'tabAutoHide', label: '自动隐藏标题栏', labelEn: 'Auto-hide titlebar', type: 'switch', default: layout.tabAutoHide,
            help: '移到窗口顶部展开。', helpEn: 'Move to the top edge to reveal it.',
            binding: { target: 'layout', key: 'tabAutoHide' }, visibleWhen: { field: 'tabStyle', equals: 'classic' },
          },
          {
            key: 'orbDock', label: '圆轨停靠', labelEn: 'Orb rail position', type: 'select', default: layout.orbDock,
            options: [{ label: '左侧', labelEn: 'Left', value: 'left' }, { label: '右侧', labelEn: 'Right', value: 'right' }],
            help: '可拖动把手换边。', helpEn: 'Drag the handle to switch sides.',
            binding: { target: 'layout', key: 'orbDock' }, visibleWhen: { field: 'tabStyle', equals: 'orb' },
          },
        ],
      },
      {
        id: 'background', title: '背景与配色', titleEn: 'Background and colors', fields: [
          {
            key: 'backgroundType', label: '背景类型', labelEn: 'Background type', type: 'select', presentation: 'dropdown',
            default: background.kind, binding: { target: 'background', key: 'kind' },
            options: [
              { label: '无', labelEn: 'None', value: 'none' }, { label: '渐变氛围', labelEn: 'Gradient', value: 'gradient' },
              { label: '图片', labelEn: 'Image', value: 'image' }, { label: '视频', labelEn: 'Video', value: 'video' },
            ],
          },
          {
            key: 'visualPreset', label: '外观预设', labelEn: 'Appearance preset', type: 'select', default: background.palette,
            presentation: 'cards',
            options: [
              // 通用色板的缩略图会继承当前强调色，这里预览切回系统蓝后的颜色。
              { label: '系统蓝玻璃', labelEn: 'System blue glass', value: 'theme',
                preview: { kind: 'swatch', stops: ['color-mix(in srgb, var(--bg) 84%, #348ef2)', 'var(--surface-2)'] } },
              { label: '暖色玻璃', labelEn: 'Warm glass', value: 'macos-warm' },
              { label: '玫瑰晨光', labelEn: 'Rose dawn', value: 'macos-rose' },
              { label: '冰蓝玻璃', labelEn: 'Ice glass', value: 'macos-ice' },
              { label: '石墨玻璃', labelEn: 'Graphite glass', value: 'macos-graphite' },
            ],
            binding: { target: 'background', key: 'palette' },
          },
          { key: 'backgroundEffect', label: '背景动效', labelEn: 'Background effect', type: 'select', default: background.effect,
            help: '浅色看日景，深色看夜景。', helpEn: 'Light mode shows day scenes, dark mode shows night scenes.',
            options: [
              { label: '关闭', labelEn: 'Off', value: DEFAULT_BACKGROUND_EFFECT },
              ...BUILTIN_BACKGROUND_EFFECTS.map(effect => ({ label: effect.name, labelEn: effect.nameEn, value: effect.id })),
            ],
            binding: { target: 'background', key: 'effect' },
            disabledWhen: mediaBackground,
          },
          { key: 'backgroundSpeed', label: '画景速度', labelEn: 'Scene speed', type: 'slider',
            default: background.speed, min: 0.25, max: 2, step: 0.05, binding: { target: 'background', key: 'speed' },
          },
          { key: 'backgroundOpacity', label: '背景不透明度', labelEn: 'Background opacity', type: 'slider', default: background.opacity, min: 0, max: 1, step: 0.01, binding: { target: 'background', key: 'opacity' } },
          // 选取文件会同步切换背景类型。使用媒体时暂停画景，仍可替换文件。
          { key: 'media', label: '背景图片或视频', labelEn: 'Background image or video', type: 'media', default: null, binding: { target: 'background', key: 'media' } },
          {
            key: 'backgroundFit', label: '图片与视频填充', labelEn: 'Media fit', type: 'select', default: background.fit,
            options: [{ label: '填满', labelEn: 'Fill', value: 'cover' }, { label: '完整显示', labelEn: 'Fit', value: 'contain' }],
            binding: { target: 'background', key: 'fit' },
          },
        ],
      },
      {
        id: 'transparency', title: '背景透明度', titleEn: 'Background transparency', fields: [
          transparency('marketCardOpacity', '首页插件卡片', 'Plugin cards'),
          transparency('cardOpacity', '设置卡片', 'Settings cards'),
          transparency('tabOpacity', '标题栏', 'Titlebar'),
          transparency('downloadOpacity', '下载管理', 'Downloads'),
        ],
      },
      {
        id: 'transitions', title: '过渡与启动', titleEn: 'Transitions and startup', fields: [
          {
            key: 'detailTransition', label: '插件详情弹出', labelEn: 'Plugin details', type: 'select', presentation: 'dropdown',
            default: layout.detailTransition, binding: { target: 'layout', key: 'detailTransition' },
            options: [
              { label: '轻弹', labelEn: 'Pop', value: 'pop' }, { label: '卡片展开', labelEn: 'From card', value: 'card' },
              { label: '淡入淡出', labelEn: 'Fade', value: 'fade' }, { label: '无动画', labelEn: 'None', value: 'none' },
            ],
          },
          { key: 'settingsTransition', label: '设置页切换', labelEn: 'Settings page transition', type: 'select', presentation: 'dropdown', default: layout.settingsTransition,
            options: [{ label: '边缘渐入', labelEn: 'Edge reveal', value: 'slide' }, { label: '交叉淡化', labelEn: 'Crossfade', value: 'fade' }, { label: '无动画', labelEn: 'None', value: 'none' }], binding: { target: 'layout', key: 'settingsTransition' } },
          { key: 'splashType', label: '启动画面', labelEn: 'Splash screen', type: 'select', presentation: 'dropdown', default: splash.type, options: [
            { label: '品牌色', labelEn: 'Brand', value: 'brand' },
            { label: '主题色', labelEn: 'Theme', value: 'none' },
            { label: '自定义图片', labelEn: 'Image', value: 'image' },
          ], binding: { target: 'splash', key: 'type' } },
          { key: 'splashMedia', label: '启动背景图片', labelEn: 'Splash background image', type: 'media', default: null, binding: { target: 'splash', key: 'media' }, visibleWhen: { field: 'splashType', equals: 'image' } },
          { key: 'splashOpacity', label: '启动图片不透明度', labelEn: 'Splash image opacity', type: 'slider', default: splash.opacity, min: 0, max: 1, step: 0.05, binding: { target: 'splash', key: 'opacity' }, visibleWhen: { field: 'splashType', equals: 'image' } },
        ],
      },
      {
        id: 'typography', title: '字体与字号', titleEn: 'Fonts and sizing', fields: [
          { key: 'fontScale', label: '字号比例', labelEn: 'Font scale', type: 'slider', default: fonts.scale, min: 0.9, max: 1.3, step: 0.05, binding: { target: 'font', key: 'scale' } },
          { key: 'fontFamily', label: '中文字体', labelEn: 'CJK font', type: 'font', default: '', binding: { target: 'font', key: 'cjk' }, options: [
            { label: '默认', labelEn: 'Default', value: '' },
            { label: '系统默认', labelEn: 'System default', value: '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif' },
            { label: '思源黑体 SC', labelEn: 'Source Han Sans SC', value: '"Source Han Sans SC", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif' },
            { label: '霞鹜文楷', labelEn: 'LXGW WenKai', value: '"LXGW WenKai", "LXGW WenKai Screen", "Kaiti SC", "STKaiti", serif' },
            { label: '更纱黑体', labelEn: 'Sarasa Gothic SC', value: '"Sarasa Gothic SC", "Sarasa UI SC", "PingFang SC", sans-serif' },
          ] },
          { key: 'fontFamilyEn', label: '英文字体', labelEn: 'Latin font', type: 'font', default: '', binding: { target: 'font', key: 'latin' }, options: [
            { label: '默认', labelEn: 'Default', value: '' },
            { label: 'Inter / SF', value: '"Inter", "SF Pro Text", "SF Pro Display", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
            { label: 'Georgia 衬线', labelEn: 'Georgia serif', value: 'Georgia, "Times New Roman", serif' },
            { label: 'JetBrains Mono', value: '"JetBrains Mono", "SF Mono", "Cascadia Code", ui-monospace, monospace' },
          ] },
          { key: 'monoFont', label: '代码与数字', labelEn: 'Code and numbers', type: 'font', default: DEFAULT_MONO_FONT, binding: { target: 'font', key: 'mono' } },
        ],
      },
      {
        id: 'surfaces', title: '尺寸与间距', titleEn: 'Sizing and spacing', fields: [
          { key: 'contentWidth', label: '内容宽度', labelEn: 'Content width', type: 'slider', default: layout.contentWidth, min: 640, max: 1920, step: 10, binding: { target: 'layout', key: 'contentWidth' } },
          { key: 'columns', label: '市场最多列数', labelEn: 'Column limit', type: 'slider', default: layout.columns, min: 1, max: 6, step: 1,
            help: '窄窗口自动减少列数。', helpEn: 'Narrow windows use fewer columns.',
            binding: { target: 'layout', key: 'columns' } },
          { key: 'density', label: '内容密度', labelEn: 'Content density', type: 'slider', default: layout.density, min: 0.8, max: 1.2, step: 0.01, binding: { target: 'layout', key: 'density' } },
          { key: 'gap', label: '内容间距', labelEn: 'Content gap', type: 'slider', default: layout.gap, min: 0, max: 32, step: 1, binding: { target: 'layout', key: 'gap' } },
          { key: 'radius', label: '控件圆角', labelEn: 'Control radius', type: 'slider', default: components.controlRadius, min: 0, max: 24, step: 1, binding: { target: 'component', key: 'controlRadius' } },
          { key: 'cardRadius', label: '卡片圆角', labelEn: 'Card radius', type: 'slider', default: components.cardRadius, min: 0, max: 32, step: 1, binding: { target: 'component', key: 'cardRadius' } },
          { key: 'panelRadius', label: '面板圆角', labelEn: 'Panel radius', type: 'slider', default: components.panelRadius, min: 0, max: 40, step: 1, binding: { target: 'component', key: 'panelRadius' } },
          { key: 'borderWidth', label: '边框宽度', labelEn: 'Border width', type: 'slider', default: components.borderWidth, min: 0, max: 6, step: 0.1, binding: { target: 'component', key: 'borderWidth' } },
        ],
      },
      {
        id: 'notifications', title: '通知样式', titleEn: 'Notifications', fields: [
          {
            key: 'notificationLayout', label: '通知布局', labelEn: 'Notification layout', type: 'select', presentation: 'dropdown',
            default: notifications.layout, binding: { target: 'notification', key: 'layout' },
            options: [{ label: '标准卡片', labelEn: 'Standard card', value: 'card' }, { label: '紧凑', labelEn: 'Compact', value: 'compact' }, { label: '横幅', labelEn: 'Banner', value: 'banner' }],
          },
          {
            key: 'notificationAccent', label: '通知强调', labelEn: 'Notification accent', type: 'select', presentation: 'dropdown',
            default: notifications.accent, binding: { target: 'notification', key: 'accent' },
            options: [{ label: '侧边色条', labelEn: 'Side stripe', value: 'stripe' }, { label: '级别图标', labelEn: 'Level icon', value: 'icon' }, { label: '无', labelEn: 'None', value: 'none' }],
          },
          {
            key: 'notificationShadow', label: '通知阴影', labelEn: 'Notification shadow', type: 'select', presentation: 'dropdown',
            default: notifications.shadow, binding: { target: 'notification', key: 'shadow' },
            options: [{ label: '无', labelEn: 'None', value: 'none' }, { label: '轻阴影', labelEn: 'Soft', value: 'soft' }, { label: '浮起', labelEn: 'Raised', value: 'raised' }],
          },
          { key: 'notificationRadius', label: '通知圆角', labelEn: 'Notification radius', type: 'slider', default: notifications.radius, min: 0, max: 24, step: 1, binding: { target: 'notification', key: 'radius' } },
          { key: 'notificationBorderWidth', label: '通知边框', labelEn: 'Notification border', type: 'slider', default: notifications.borderWidth, min: 0, max: 6, step: 0.1, binding: { target: 'notification', key: 'borderWidth' } },
          { key: 'notificationDensity', label: '通知密度', labelEn: 'Notification density', type: 'slider', default: notifications.density, min: 0.8, max: 1.2, step: 0.01, binding: { target: 'notification', key: 'density' } },
        ],
      },
    ],
  },
  home: { source: DEFAULT_THEME_IDENTITY.source, id: 'home', variant: 'default' },
  // The classic entry is embedded in the shell document to avoid an extra renderer.
  // Both implementations consume ThemeChromeApi; only native geometry stays in main.
  // 只声明真实存在的入口；`classic` 由壳内 TabStrip 实现，没有可加载的 HTML。
  chrome: { version: 1, rail: { entry: 'orb-overlay.html' }, dock: { entry: 'orb-overlay.html' } },
}

function deepFreeze<T>(value: T): T {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
  return value
}

export const DEFAULT_THEME_PACKAGE = deepFreeze({
  id: DEFAULT_THEME_IDENTITY.source,
  name: 'eNest 默认主题',
  version: '3.2.0',
  contributes: {
    themePacks: [pack],
    homePages: [{ source: DEFAULT_THEME_IDENTITY.source, id: 'home', version: 1, entry: 'home.html', variants: ['default'] }],
  },
} satisfies Pick<PluginManifest, 'id' | 'name' | 'version'> & {
  contributes: Required<Pick<PluginContributes, 'themePacks' | 'homePages'>>
})
