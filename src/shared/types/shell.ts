import type { PluginLaunchConfig } from '@shared/types/plugin/presentation'
import type { ProxyConfig } from '@shared/types/proxy'
import type { SettingsSectionContribution } from '@shared/types/plugin/contributions'
import type { ThemePack, ThemeTokens } from '@shared/types/appearanceRegistration'

export type ShellThemeResult = ThemeTokens & { packs: ThemePack[] }

export interface PluginLaunchSetResult {
  ok: boolean
  error?: string
  config?: PluginLaunchConfig | null
}

export interface ShellSettingsSection extends SettingsSectionContribution {
  pluginId: string
}

export interface PickFileOptions {
  filters?: 'image' | 'video' | 'media' | 'font'
}

export type HardwareRenderMode = 'gpu' | 'software' | 'unknown'

export interface HardwareAccelState {
  enabled: boolean
  /** 与本次启动采用的偏好比较，不受 Chromium 自动回退到软件渲染的影响。 */
  needRestart: boolean
  /** 当前进程实际使用的渲染方式，图形信息未就绪时缺省。 */
  rendering?: { compositing: HardwareRenderMode; rasterization: HardwareRenderMode }
}

export interface HardwareAccelSetResult extends HardwareAccelState {
  /** 偏好已经保存，但插件未确认保存或未能发起重启；均保留当前会话。 */
  restartIssue?: 'plugin-save' | 'manual-restart'
}

/**
 * 开机自启状态。enabled 是「系统实际注册结果」而非存储偏好——
 * 用户可在系统设置里手动禁用，读取时始终以系统为准并回写同步。
 * supported=false（如 Linux 无 XDG autostart 目录）时开关只读。
 */
export interface LoginItemState {
  supported: boolean
  enabled: boolean
  /** 注册/注销失败的原因（如 macOS 未签名导致静默失败）；成功时缺省 */
  error?: string
}

export interface LoginItemSetResult {
  ok: boolean
  enabled: boolean
  error?: string
}

export interface ProxySetResult {
  needRestart: boolean
  proxy: ProxyConfig
}
