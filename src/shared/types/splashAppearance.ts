/** 启动 Splash 背景类型：brand 品牌色 / none 主题色 / image 自定义图 */
export type SplashBackgroundType = 'brand' | 'none' | 'image'

/** 启动 Splash 背景配置 */
export interface SplashBackgroundConfig {
  type: SplashBackgroundType
  /** image：本地绝对路径或 enest:// 资源 URL */
  value?: string
  /** 0–1，自定义图透明度 */
  opacity?: number
}
