import type { AnimationLevel, BackgroundConfig, CustomFontMeta, TabStyle, ThemeMode, ThemePack, ThemeTokens } from '@shared/types/appearanceRegistration'
import type { SplashBackgroundConfig } from '@shared/types/splashAppearance'

/** 来源由宿主根据贡献归属确定，不采信插件请求里的同名字段。 */
export interface ThemeIdentity { source: string; id: string }
export type AppearanceColorMode = 'light' | 'dark'
export type ThemeSettingValue = string | number | boolean | BackgroundConfig | null
export type ThemeColorToken = '--bg' | '--surface' | '--surface-2' | '--surface-3' | '--text' | '--text-2' | '--text-3' | '--accent' | '--ok' | '--warning' | '--danger' | '--border' | '--border-strong' | '--link'
/** Options a theme can expose for the classic top tab strip. */
export type ThemeTabStripKey = 'tabOpacity' | 'tabAutoHide'
/** Which window edge the orb rail docks to. The native view bounds mirror this value. */
export type ThemeOrbKey = 'orbDock'
export type SettingsPageTransition = 'slide' | 'fade' | 'none'
export type PluginDetailTransition = 'pop' | 'card' | 'fade' | 'none'
export type ThemeLayoutKey = 'variant' | 'density' | 'gap' | 'sidebarWidth' | 'contentWidth' | 'columns' | 'tabStyle' | 'cardOpacity' | 'marketCardOpacity' | 'downloadOpacity' | 'settingsTransition' | 'detailTransition' | ThemeTabStripKey | ThemeOrbKey
export type ThemeBackgroundKind = 'none' | 'gradient' | 'color' | 'image' | 'video'
export type ThemeBackgroundPalette = 'theme' | 'dawn' | 'mint' | 'linen' | 'peach' | 'ocean' | 'forest' | 'ink'
/** A pack-declared atmosphere preset; both paints are validated before the pack is accepted. */
export interface ThemeBackgroundPaletteDeclaration {
  id: string
  name: string
  /** English label; the host falls back to `name` when absent. */
  nameEn?: string
  css: string
  swatch?: string
}
export type ThemeBackgroundKey = 'texture' | 'intensity' | 'speed' | 'direction' | 'effect' | 'media' | 'warmth' | 'grain' | 'scale' | 'wash' | 'kind' | 'palette' | 'color' | 'opacity' | 'fit'
export type ThemeComponentKey = 'controlRadius' | 'cardRadius' | 'panelRadius' | 'borderWidth'
export type ThemeFontKey = 'body' | 'heading' | 'mono' | 'scale' | 'cjk' | 'latin'
/**
 * 可作为主题设置绑定目标的 splash 键。
 * `choreography` 是整块编排对象，不是标量，因此不参与逐字段绑定。
 */
export type ThemeSplashKey = 'type' | 'media' | 'opacity'
export interface ThemeNotificationStyle {
  layout: 'card' | 'compact' | 'banner'
  accent: 'stripe' | 'icon' | 'none'
  radius: number
  borderWidth: number
  density: number
  shadow: 'none' | 'soft' | 'raised'
}
export type ThemeNotificationKey = keyof ThemeNotificationStyle

/** 页面加载与任务进度使用的角色标识。软件开屏由主题的 splash 配置控制。 */
export type LoadingRunner = 'sprout' | 'courier'
export interface AppearanceAnimation {
  requested: AnimationLevel
  effective: AnimationLevel
  continuous: boolean
  runner?: LoadingRunner
}

/** 绑定只能指向宿主定义的外观语义，不能携带 CSS 选择器或可执行表达式。 */
export type ThemeSettingBinding =
  | { target: 'token'; key: ThemeColorToken }
  | { target: 'layout'; key: ThemeLayoutKey }
  | { target: 'background'; key: ThemeBackgroundKey }
  | { target: 'component'; key: ThemeComponentKey }
  | { target: 'font'; key: ThemeFontKey }
  | { target: 'splash'; key: ThemeSplashKey }
  | { target: 'notification'; key: ThemeNotificationKey }
  | { target: 'animation'; key: 'level' | 'runner' }

/**
 * 主题包只声明控件呈现偏好；具体交互与样式由宿主负责，不支持时回退到标准控件。
 */
export type ThemeSettingPresentation = 'segmented' | 'cards' | 'dropdown' | 'slider-cluster' | 'transparency'

/** 选项缩略图仅接受已校验的色块或声明插件包内资源，不执行内容。 */
export type ThemeSettingOptionPreview =
  | { kind: 'swatch'; stops: [string, string] }
  | { kind: 'asset'; src: string }

export interface ThemeSettingOption {
  label: string
  /** English label; the host falls back to `label` when absent. */
  labelEn?: string
  value: string | number | boolean
  description?: string
  /** English description; falls back to `description` when absent. */
  descriptionEn?: string
  /** Host-rendered thumbnail; omitted options render a text-only card. */
  preview?: ThemeSettingOptionPreview
}

export interface ThemeSettingsField {
  key: string
  label: string
  /** English label; the host falls back to `label` when absent. */
  labelEn?: string
  type: 'color' | 'slider' | 'switch' | 'select' | 'font' | 'media' | 'token'
  default: ThemeSettingValue
  binding: ThemeSettingBinding
  min?: number
  max?: number
  step?: number
  options?: ThemeSettingOption[]
  /** Preferred widget shape; the host validates it against the field's type and binding. */
  presentation?: ThemeSettingPresentation
  help?: string
  /** English help text; falls back to `help` when absent. */
  helpEn?: string
  visibleWhen?: { field: string; equals: string | number | boolean }
  /**
   * Kept visible but not editable while any listed condition holds; stored values are preserved.
   * `not` inverts one condition, which is how mutually exclusive settings are declared.
   */
  disabledWhen?: ThemeFieldCondition | ThemeFieldCondition[]
}

export interface ThemeFieldCondition {
  field: string
  equals: string | number | boolean
  not?: boolean
}

export interface ThemeSettingsGroup {
  id: string
  title: string
  /** English title; the host falls back to `title` when absent. */
  titleEn?: string
  description?: string
  /** English description; falls back to `description` when absent. */
  descriptionEn?: string
  fields: ThemeSettingsField[]
}

export interface ThemeSettingsSchema {
  version: number
  groups: ThemeSettingsGroup[]
}

export interface HomePageContribution {
  id: string
  source: string
  version: number
  /** Package-relative HTML entry. No remote URLs or traversal. */
  entry: string
  variants: string[]
}

export interface ThemeHomeReference { source: string; id: string; variant: string }
export interface AppearanceFonts {
  body: string
  heading: string
  mono: string
  scale: number
  /** Latin precedes CJK in the composed body stack; empty slots use the authored body. */
  cjk?: string
  latin?: string
}
export interface AppearanceComponents { controlRadius: number; cardRadius: number; panelRadius: number; borderWidth: number }
export interface AppearanceLayout {
  /**
   * 主题的首页布局标识，经 `data-appearance-layout` 和首页外观快照透传。
   * 主题可用 select 字段绑定 variant，具体版式由各自的首页实现。
   */
  variant: string
  tabStyle?: TabStyle
  settingsTransition?: SettingsPageTransition
  detailTransition?: PluginDetailTransition
  /** Titlebar background opacity, 0–1; labels, icons and window controls stay opaque. */
  tabOpacity?: number
  /** Setting-card background opacity, 0–1; text and controls stay opaque. */
  cardOpacity?: number
  /** 首页插件卡片的背景不透明度，0.6–1，默认 0.82。 */
  marketCardOpacity?: number
  /** 下载管理面板的背景不透明度，0.8–1，默认 0.92。 */
  downloadOpacity?: number
  /** Classic titlebar collapses to an 8px host-owned reveal strip. */
  tabAutoHide?: boolean
  /** Window edge the orb rail docks to; the native overlay view mirrors this side. */
  orbDock?: 'left' | 'right'
  density: number
  gap: number
  /**
   * 侧栏宽度（px），以 `--appearance-sidebar-width` 下发并进入首页面快照。
   * 内置默认 Workspace 没有侧栏，不读它；第三方 `home` 提供者可以用。
   */
  sidebarWidth: number
  contentWidth: number
  columns: number
}
export interface AppearanceBackground {
  media: BackgroundConfig | null
  effect: string
  texture: string
  intensity: number
  speed: number
  direction: number
  /** Independent material controls; omitted V2 fields retain host defaults. */
  warmth?: number
  grain?: number
  scale?: number
  wash?: number
  kind?: ThemeBackgroundKind
  /** Built-in preset id, or an id the active pack declared in `ThemePackV2.palettes`. */
  palette?: ThemeBackgroundPalette | (string & {})
  color?: string
  opacity?: number
  fit?: 'cover' | 'contain'
}
/** 开屏标识的组装方式；`inherit` 表示沿用背景效果声明的 logoStyle 或宿主默认。 */
export type SplashMarkStyle = 'inherit' | 'fold' | 'aurora' | 'orbit' | 'ripple' | 'tunnel' | 'none'
/** 开屏退场方式：整屏淡出、横向擦除、轻微缩小后淡出。 */
export type SplashExitStyle = 'fade' | 'wipe' | 'scale'

/**
 * 开屏编排参数：只描述「怎么播」，不携带可执行代码或外部页面。
 *
 * 开屏是启动第一屏，若允许主题加载自己的 HTML，启动就要多一层原生表面和握手，
 * 首屏变慢的风险直接转成白屏风险。所以这里做成纯参数：主题决定标识怎么组装、
 * 副标题写什么、退场怎么走，渲染仍由壳完成，启动路径不增加任何加载。
 */
export interface SplashChoreography {
  /** 标识组装方式；缺省 inherit。 */
  markStyle?: SplashMarkStyle
  /** 退场方式；缺省 fade。 */
  exitStyle?: SplashExitStyle
  /** 标题下方一行说明，最长 40 字；缺省不显示。 */
  subtitle?: string
  /** 整段编排时长倍率（0.6–1.6）；缺省 1。 */
  tempo?: number
}

export interface AppearanceSplash {
  type: 'brand' | 'none' | 'image' | 'paper'
  media: BackgroundConfig | null
  opacity: number
  /** 主题声明的编排参数；缺省全部走宿主默认。 */
  choreography?: SplashChoreography
}
export interface ThemeVariant {
  tokens: Partial<Record<ThemeColorToken, string>>
  fonts: AppearanceFonts
  components: AppearanceComponents
  background: AppearanceBackground
  layout: AppearanceLayout
  /** Host-authored notification structure; omission retains host defaults. */
  notifications?: ThemeNotificationStyle
  /** Independent startup fallback, after any shared effect/atmosphere precedence. */
  splash?: AppearanceSplash
  animation: AnimationLevel
}

/** V2 以各模式和设置声明为准；保留 V1 字段供旧消费者读取。 */
export interface ThemePackV2 extends ThemePack {
  schemaVersion: 2
  version: number
  description?: string
  /** English pack name; the host falls back to `name` when absent. */
  nameEn?: string
  /** English pack description; falls back to `description` when absent. */
  descriptionEn?: string
  variants: Record<AppearanceColorMode, ThemeVariant>
  settings: ThemeSettingsSchema
  /** Extra atmosphere presets usable from `background.palette`; ids never shadow host presets. */
  palettes?: ThemeBackgroundPaletteDeclaration[]
  /** Omission uses the built-in workspace; a supplied provider must support Workspace V1. */
  home?: ThemeHomeReference
  /** Isolated Quick presentation. Omission keeps the host's built-in launcher. */
  quick?: import('./quickTheme').ThemeQuickReference
  /** Optional sandboxed navigation renderers. The host retains geometry and lifecycle. */
  chrome?: import('./themeChrome').ThemeChromeReference
  /** Optional isolated settings presentation; protected actions stay native. */
  settingsPage?: import('./themeSettings').ThemeSettingsReference
}

export interface ThemeProfile {
  identity: ThemeIdentity
  schemaVersion: number
  values: Record<string, ThemeSettingValue>
  colors: Partial<Record<AppearanceColorMode, Partial<Record<ThemeColorToken, string>>>>
  /** 被删除或已不合法的值留在隔离区供恢复，不参与外观解析。 */
  quarantined: Record<string, { value: unknown; reason: string; schemaVersion: number }>
}

export interface LegacyAppearanceBackup {
  theme: ThemeTokens
  general: {
    tabStyle?: TabStyle
    fontFamily?: string
    fontFamilyEn?: string
    fontSizeScale?: number
    animationLevel?: AnimationLevel
    splashBackground?: SplashBackgroundConfig
  }
}

export interface AppearanceSettings {
  version: 2
  revision: number
  mode: ThemeMode
  active: ThemeIdentity
  profiles: Record<string, ThemeProfile>
  /** Immutable migration input; removed theme profiles remain available for recovery. */
  legacyBackup?: LegacyAppearanceBackup
  legacy: LegacyAppearanceBackup
  /** Failed paired activation is retained for explicit recovery/retry. */
  recovery?: { theme: ThemeIdentity; reason: string }
}

export interface AppearanceDiagnostic { path: string; code: string; message: string }
export interface ResolvedAppearance {
  version: 2
  revision: number
  theme: ThemeIdentity & { name: string; version: number; legacy: boolean }
  requestedMode: ThemeMode
  mode: AppearanceColorMode
  tokens: Record<string, string>
  fonts: AppearanceFonts
  components: AppearanceComponents
  background: AppearanceBackground
  splash: AppearanceSplash
  layout: AppearanceLayout
  notifications: ThemeNotificationStyle
  animation: AppearanceAnimation
  home: ThemeHomeReference
  quick?: import('./quickTheme').ThemeQuickReference
  chrome?: import('./themeChrome').ThemeChromeReference
  settingsPage?: import('./themeSettings').ThemeSettingsReference
  diagnostics: AppearanceDiagnostic[]
  /** Host-owned public font handles; no local paths or custom-font metadata. */
  resources?: { fonts: Array<{ family: string; url: string }> }
}

/** One patch addresses one source/theme. It cannot replace another window's profile bag. */
export interface ThemeProfilePatch {
  theme: ThemeIdentity
  values?: Record<string, ThemeSettingValue>
  colors?: Partial<Record<AppearanceColorMode, Partial<Record<ThemeColorToken, string | null>>>>
  reset?: boolean
}

export interface AppearanceSnapshot {
  appearance: ResolvedAppearance
  profile: ThemeProfile
  packs: ThemePackV2[]
  customFonts: CustomFontMeta[]
}
