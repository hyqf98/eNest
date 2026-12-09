import type { QuickThemeAppearance } from './quickTheme'
import type { ThemeSettingPresentation } from './appearance'

export interface ThemeSettingsReference { version: 1; entry: string }
export interface ThemeSettingsConfig { key: string; url: string }
export type ThemeSettingsValue = string | number | boolean | null
export interface ThemeSettingsFieldDescriptor {
  /** 仅当前会话有效的不透明 ID，不编码设置键或文件目标。 */
  id: string
  label: string
  type: 'switch' | 'select' | 'number' | 'color'
  value: ThemeSettingsValue
  options?: Array<{ label: string; value: ThemeSettingsValue; description?: string }>
  min?: number
  max?: number
  step?: number
  /** 说明文本；与原生默认页展示的同一份文案。 */
  help?: string
  /** 字段级说明（比 help 更短，用于标题旁的补充）。 */
  description?: string
  /** 当前值被其它字段锁定时为 true；隔离页应把它渲染成不可编辑。 */
  disabled?: boolean
  /** 主题声明的呈现偏好；隔离页可自行选择是否采纳。 */
  presentation?: ThemeSettingPresentation
  /** Editing another plugin's preferences always requires a native confirmation. */
  confirmation?: boolean
}
export type NativeSettingsSection = 'general' | 'theme' | 'dev' | `p:${string}`
export interface ThemeSettingsSnapshot {
  version: 1
  revision: number
  locale: 'zh-CN' | 'en-US'
  appearance: QuickThemeAppearance
  /**
   * 布局与外观的只读投影，供主题自绘预览。
   * 只给语义值（不透明字段 ID 之外没有路径、账号或凭据）。
   */
  presentation?: {
    layout: { tabStyle: string; density: number; gap: number; contentWidth: number; columns: number; settingsTransition: string; detailTransition: string }
    splash: { type: string; opacity: number }
  }
  groups: Array<{ id: string; title: string; fields: ThemeSettingsFieldDescriptor[] }>
  nativeSections: Array<{ id: NativeSettingsSection; title: string }>
}
export type ThemeSettingsAction =
  | { type: 'set'; fieldId: string; value: ThemeSettingsValue }
  | { type: 'native'; section: NativeSettingsSection }
export interface ThemeSettingsActionResult { ok: boolean; error?: string; nativeSection?: NativeSettingsSection }
/** 隔离设置页只读宿主公布的字段描述并请求操作，不接触原始设置、授权或账号凭据。 */
export interface EnestSettingsApi {
  ready(): void
  getState(): Promise<ThemeSettingsSnapshot>
  onState(listener: (snapshot: ThemeSettingsSnapshot) => void): () => void
  action(action: ThemeSettingsAction): Promise<ThemeSettingsActionResult>
}
