/** 主题模式：浅色 / 深色 / 跟随系统 */
export type ThemeMode = 'light' | 'dark' | 'system'

/** 背景类型：无 / 纯色 / 静态图 / 动效视频（mp4/webm，类 Wallpaper Engine） */
export type BackgroundType = 'none' | 'color' | 'image' | 'video'

export interface BackgroundConfig {
  type: BackgroundType
  /** color: hex；image/video: 本地绝对路径或 enest:// 资源 URL */
  value: string
  /** 0–1，视频/图片透明度 */
  opacity: number
  /** cover | contain */
  fit: 'cover' | 'contain'
}

/** 宿主提供的背景动效与启动 Logo 编排。插件不能注入脚本或 shader。 */
export type BackgroundEffectPreset = 'fold' | 'aurora' | 'orbit' | 'ripple' | 'tunnel'

export interface BackgroundEffectBase {
  /** 主题包内唯一的安全短 ID（字母开头，最多 48 字符）。 */
  id: string
  name: string
  description?: string
  /** 启动 Logo 的编排；未指定时由宿主按背景选择。 */
  logoStyle?: BackgroundEffectPreset
}

export type BackgroundEffectDefinition = BackgroundEffectBase & (
  | {
    renderer: 'preset'
    preset: BackgroundEffectPreset
    /** 三个六位 hex 颜色：背景主色、次色、高光色。 */
    colors?: [string, string, string]
    /** 速度倍率，0.25–2；缺省为 1。 */
    speed?: number
  }
  | {
    renderer: 'video'
    /** 仅允许本插件 enest://plugin/<id>/assets/... 的 mp4/webm。 */
    video: string
    /** 本插件的 png/jpeg/webp/avif/gif 静态封面。 */
    poster?: string
  }
)

/** 可由主题插件动态注册的主题包（V2 完整契约见 types/appearance.ts） */
export interface ThemePack {
  id: string
  name: string
  /** 来源插件 id，内置为 'enest.builtin' */
  source: string
  mode: ThemeMode
  tokens: Record<string, string>
  background?: BackgroundConfig
  /** 最多 8 个声明式动效；随主题包来源注册、禁用和卸载。 */
  backgroundEffects?: BackgroundEffectDefinition[]
}

export interface ThemePackV2Input extends Omit<import('./appearance').ThemePackV2, 'source' | 'mode'> {
  source?: string
  mode?: ThemeMode
}

export type ThemePackRegistrationInput =
  | Omit<ThemePack, 'source' | 'mode' | 'background'> & {
    mode?: ThemeMode
    source?: string
    background?: import('./appearance').ThemePackV2['background']
  }
  | ThemePackV2Input

export interface ThemeTokens {
  mode: ThemeMode
  overrides: Partial<Record<'light' | 'dark', Record<string, string>>>
  /** 当前激活的自定义主题包 id；空则用 mode + overrides */
  packId?: string
  background?: BackgroundConfig
  /** user 为用户自选；pack 从当前主题包派生。旧版未标记值保留，不能推定来源。 */
  backgroundSource?: 'user' | 'pack'
  /** 未显式选择时继承主题默认动效；none 关闭，插件项使用宿主生成的命名空间 ID。 */
  backgroundEffect?: string
}

/** Tab 呈现方式：classic 顶栏条 / orb 左侧悬浮圆形轨道 */
export type TabStyle = 'classic' | 'orb'

/** 动画效果强度：low 静态开屏（内置主题默认） / medium 标准动效 / high 加强动效 */
export type AnimationLevel = 'low' | 'medium' | 'high'

/** 自定义字体元数据（二进制另存：Electron 写 ~/.eNest/fonts/，mock 存 localStorage dataURL） */
export interface CustomFontMeta {
  id: string
  /** 显示名，通常取自文件名去掉扩展名 */
  name: string
  /** FontFace family 名（不含引号） */
  family: string
  /** 磁盘文件名（含扩展名）；mock 下与 id 对应的 localStorage 键后缀 */
  fileName: string
}
