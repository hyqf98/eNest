import type { AnimationLevel, CustomFontMeta, TabStyle } from './appearanceRegistration'
import type { PluginMemoryMonitorSettings } from './pluginMemory'
import type { LoggingSettings } from './logging'
import type { PluginWindowGeometry, SessionTabRef } from '@shared/types/plugin/session'
import type { ProxyConfig } from './proxy'
import type { QuickLauncherSettings } from './quickPreferences'
import type { SplashBackgroundConfig } from './splashAppearance'

/** 允许的界面字号档（相对基准 14px 的倍率） */
export const FONT_SIZE_SCALES = [0.9, 1.0, 1.15, 1.3] as const
export type FontSizeScale = (typeof FONT_SIZE_SCALES)[number]

/** 设置 → 通用（保持轻量） */
export interface GeneralSettings {
  fileSearch?: import('./fileSearch').FileSearchPreferences
  locale: 'zh-CN' | 'en-US'
  /** 关闭 GPU 加速；变更需重启生效 */
  hardwareAcceleration: boolean
  /** 开机自启偏好；系统实际注册状态以 shell:get-login-item 为准（变更即时生效） */
  launchAtLogin?: boolean
  /** 数据根目录，默认 ~/.eNest；可覆盖 */
  dataRoot?: string
  closeBehavior: 'minimize-tray' | 'quit'
  /** 消息通知默认位置（中间弹框 / 右下角）；变更对新消息即时生效 */
  notifyPosition?: 'center' | 'bottom-right'
  /** 水滴屏默认关闭。开启后有消息或活动时在屏幕顶部显示，空闲时自动隐藏。 */
  dropletEnabled?: boolean
  /** 插件内存监控任务及异常通知偏好。 */
  pluginMemoryMonitor?: PluginMemoryMonitorSettings
  /** 日志保留天数；缺省 7 天。 */
  logging?: LoggingSettings
  /** Tab 样式；变更即时生效 */
  tabStyle?: TabStyle
  /** 动画效果强度；变更即时生效 */
  animationLevel?: AnimationLevel
  /** 当前界面中文/默认字体 CSS font-family；空/缺省用 tokens.css 默认 --font 栈 */
  fontFamily?: string
  /** 英文/Latin 优先字体栈；有值时 --font = en + cjk 拼接。缺省行为与仅用 fontFamily 一致 */
  fontFamilyEn?: string
  /** 界面字号倍率（0.9 / 1.0 / 1.15 / 1.3）；缺省 1.0，写 --font-size-base */
  fontSizeScale?: number
  /** 已上传的自定义字体元数据列表 */
  customFonts?: CustomFontMeta[]
  /** 会话恢复：未关闭的主窗 Tab / 独立窗插件（不含壳子页和临时 Quick）。 */
  sessionTabs?: SessionTabRef[]
  /** 上次激活的插件 id，仅记录历史，不在启动时加载插件。 */
  sessionActivePluginId?: string
  /** 主窗口的普通位置、尺寸与最大化 / 最小化状态。 */
  mainWindowState?: PluginWindowGeometry
  /** 网络代理；缺省/none 为直连，变更经 session.setProxy 即时生效 */
  proxy?: ProxyConfig
  /** 快捷启动（Quick 小窗）配置 */
  quickLauncher?: QuickLauncherSettings
  /** 启动 Splash 背景；缺省 = brand 品牌色 */
  splashBackground?: SplashBackgroundConfig
}
