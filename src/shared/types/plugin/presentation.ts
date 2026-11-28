/** 插件宿主 Chrome 模式：default 标准条 / minimal 细条 / none 无条（全幅内容） */
export type PluginChromeMode = 'default' | 'minimal' | 'none'

/** 插件页面背景：opaque 自绘底色 / transparent 透出壳子背景 */
export type PluginBackgroundMode = 'transparent' | 'opaque'

/** 插件偏好的配色：light/dark 强制，auto 跟随壳子主题 */
export type PluginPreferredColorScheme = 'light' | 'dark' | 'auto'

/**
 * plugin.json `ui` 段（全部可选，缺省见 DEFAULT_PLUGIN_UI）。
 * 插件可保留自有 HTML/CSS/Canvas/WebGL，壳子负责 chrome 高度、主题 token 与背景透明。
 */
export interface PluginUiConfig {
  chrome: PluginChromeMode
  /** 为 true 时壳子向插件页注入 CSS 变量并推送主题变更 */
  themeAware: boolean
  background: PluginBackgroundMode
  preferredColorScheme: PluginPreferredColorScheme
}

/** ui 缺省：chrome=none（全幅渲染，无插件名条）、themeAware=true、background=opaque、preferredColorScheme=auto */
export const DEFAULT_PLUGIN_UI: PluginUiConfig = {
  // 插件页完全由插件自身渲染；壳子不再叠「名称 + URL」顶栏（对齐 uTools）
  chrome: 'none',
  themeAware: true,
  background: 'opaque',
  preferredColorScheme: 'auto'
}

/** 将 manifest.ui（可缺省/可残缺）归一为完整 PluginUiConfig，非法值回退默认 */
export function resolvePluginUi(ui?: Partial<PluginUiConfig> | null): PluginUiConfig {
  return {
    // 壳子默认无顶栏；仅当显式 minimal 时保留细条（兼容历史插件）
    chrome: ui?.chrome === 'minimal' ? 'minimal' : 'none',
    themeAware: ui?.themeAware !== false,
    background:
      ui?.background === 'transparent' ? 'transparent' : DEFAULT_PLUGIN_UI.background,
    preferredColorScheme:
      ui?.preferredColorScheme === 'light' || ui?.preferredColorScheme === 'dark'
        ? ui.preferredColorScheme
        : DEFAULT_PLUGIN_UI.preferredColorScheme
  }
}

/**
 * 插件布局模式，与宿主窗口位置分离：
 * - quick：Quick 小窗内嵌，渲染在输入框下方（小窗适配样式）
 * - shell：主窗大窗 Tab / 独立窗口（桌面适配样式）
 * 不再有「大小插件」类型区分：同一插件多套入口样式并存，
 * 壳子启动时经 URL ?mode= / onEnter 载荷 / getLaunchMode() 传给插件，插件自选渲染样式。
 * 拖出独立窗口保留原模式；收回 Quick / 主窗时切换为接收位置的布局；
 * 普通启动未适配目标布局时回落 manifest views.default。
 */
export type PluginLaunchMode = 'quick' | 'shell'

/** 普通启动入口的原生目标。 */
export type PluginLaunchTarget = 'quick' | 'shell'

const ALL_LAUNCH_MODES: readonly PluginLaunchMode[] = ['quick', 'shell']

/**
 * plugin.json `views` 段（全部可选，缺省见 DEFAULT_PLUGIN_VIEWS）：
 * 声明插件适配了哪些布局、未适配入口回落到哪个默认视图。
 */
export interface PluginViewsConfig {
  /** 已适配的布局集合；普通启动未适配时用 default。 */
  layouts: PluginLaunchMode[]
  /** 默认视图：未适配布局的回退启动方式；归一后必属于 layouts。 */
  default: PluginLaunchMode
}

/**
 * views 缺省：历史插件 quick/shell 两种入口全部可用、默认桌面。
 */
export const DEFAULT_PLUGIN_VIEWS: PluginViewsConfig = { layouts: ['quick', 'shell'], default: 'shell' }

/** 将 manifest.views（可缺省/可残缺）归一为完整 PluginViewsConfig，非法值回退默认 */
export function resolvePluginViews(views?: Partial<PluginViewsConfig> | null): PluginViewsConfig {
  const declared = ALL_LAUNCH_MODES.filter(mode => views?.layouts?.includes(mode))
  const layouts = declared.length > 0 ? declared : DEFAULT_PLUGIN_VIEWS.layouts
  const requested = views?.default
  const fallback = requested && layouts.includes(requested) ? requested
    : layouts.includes('shell') ? 'shell' : layouts[0]
  return { layouts, default: fallback }
}

/**
 * 每插件「快捷启动」用户配置（settings.pluginLaunch[pluginId]）：
 * Quick 搜索启动方式覆盖项与自定义触发词。
 */
export interface PluginLaunchConfig {
  /**
   * 启动方式覆盖：quick 小窗启动 / shell 大窗启动；
   * 缺省 = 跟随入口（Quick 打开进小窗，主窗打开进大窗）。插件快捷键使用各自的 mode。
   */
  mode?: PluginLaunchTarget
  /** @deprecated 只读取旧数据迁移；新绑定保存在 pluginShortcuts。 */
  hotkey?: string
  /** 自定义触发词：并入 Quick 搜索索引，与 manifest features[].cmds 等权 */
  aliases?: string[]
}
