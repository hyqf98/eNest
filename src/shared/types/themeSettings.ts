import type { QuickThemeAppearance } from './quickTheme'

export interface ThemeSettingsReference { version: 1; entry: string }
export interface ThemeSettingsConfig { key: string; url: string }
export type ThemeSettingsValue = string | number | boolean | null
export interface ThemeSettingsFieldDescriptor {
  /** 仅当前会话有效的不透明 ID，不编码设置键或文件目标。 */
  id: string
  label: string
  type: 'switch' | 'select' | 'number' | 'color'
  value: ThemeSettingsValue
  options?: Array<{ label: string; value: ThemeSettingsValue }>
  min?: number
  max?: number
  step?: number
  /** Editing another plugin's preferences always requires a native confirmation. */
  confirmation?: boolean
}
export type NativeSettingsSection = 'general' | 'theme' | 'dev' | `p:${string}`
export interface ThemeSettingsSnapshot {
  version: 1
  revision: number
  locale: 'zh-CN' | 'en-US'
  appearance: QuickThemeAppearance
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
