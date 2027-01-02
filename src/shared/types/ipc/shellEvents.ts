import type { UserProfile } from '@shared/types/accountProfile'
import type { ResolvedAppearance } from '@shared/types/appearance'
import type { PluginInstallPrompt } from '@shared/types/githubSync'
import type { InstallJobInfo } from '@shared/types/ipc/install'
import type { UpdateStatePayload } from '@shared/types/ipc/update'
import type { NotificationOptions } from '@shared/types/notification'
import type { DevPluginKind } from '@shared/types/plugin/development'
import type { PluginLaunchConfig } from '@shared/types/plugin/presentation'
import type { QuickInputState } from '@shared/types/plugin-tools'
import type { QuickHostPluginPresentation, QuickPluginModeInfo } from '@shared/types/quick'
import type { ShellSettingsSection } from '@shared/types/shell'
import type { PluginShortcutsSnapshot } from '@shared/types/shortcuts'

/** 壳子 Toast 类型：info 默认样式，success/warn/error 带强调色 */
export type ToastKind = 'info' | 'success' | 'warn' | 'error'

/** 主窗标签和其他窗口共用同一组页面加载状态。 */
export type PluginTabStatus = 'queued' | 'loading' | 'ready' | 'error' | 'hibernated'

/** shell:event 负载类型 */
export type ShellEventPayload =
  | { type: 'launch-directory-changed'; revision: string }
  | { type: 'titlebar-native-hover'; inside: boolean }
  | { type: 'theme-chrome-status'; surface: 'classic'; ready: boolean }
  | { type: 'preview-splash' }
  | { type: 'home-status'; state: import('@shared/types/homeSurface').HomeSurfaceState }
  | { type: 'quick-input'; state: QuickInputState | null }
  | { type: 'plugin-open-settings'; pluginId: string }
  | { type: 'plugins-changed' }
  | { type: 'dev-runtime-changed'; pluginId: string; sourcePath: string; devUrl?: string; devKind?: DevPluginKind; devCommand?: string }
  | { type: 'market-changed' }
  | { type: 'market-settled' }
  | { type: 'plugin-ready'; pluginId: string; generation: number }
  | {
      type: 'plugin-tabs'
      revision: number
      tabs: Array<{ id: string; title: string; icon?: string | null; glyph?: string; color?: string; badge?: string; status: PluginTabStatus }>
      activeTabId: string | null
      /** 开发者页也要等小窗、独立窗或悬浮窗的页面就绪。 */
      otherDevPlugins?: Array<{ pluginId: string; status: PluginTabStatus }>
    }
  | { type: 'tab-closed'; tabId: string }
  | { type: 'plugin-error'; pluginId: string; message: string }
  | { type: 'settings-sections'; sections: ShellSettingsSection[] }
  | { type: 'theme-changed'; mode: 'light' | 'dark' | 'system' }
  /** 独立窗口按变更键重读设置，不携带插件私有设置或重复触发持久化。 */
  | { type: 'settings-changed'; generalKeys: string[] }
  | { type: 'plugin-settings-changed'; pluginId: string }
  | { type: 'locale-changed'; locale: 'zh-CN' | 'en-US' }
  | { type: 'theme-packs-changed' }
  | { type: 'appearance-changed'; revision: number; appearance: ResolvedAppearance }
  | { type: 'plugin-active'; tabId: string | null; revision?: number }
  | { type: 'plugin-title'; tabId: string; title: string }
  | { type: 'plugin-icon'; tabId: string; icon: string }
  | { type: 'plugin-badge'; tabId: string; badge: string | number }
  /** 插件请求壳子 Toast（由 useShellEvents → toastStore 渲染） */
  | { type: 'plugin-toast'; pluginId: string; message?: string; toastType?: ToastKind; notification?: NotificationOptions }
  | { type: 'install-progress'; jobId: string; pluginId?: string; name: string; progress: number; step?: string; phase?: import('./install').InstallPhase; cancellable?: boolean; log?: string[] }
  | { type: 'install-queue'; active: InstallJobInfo[]; waiting: InstallJobInfo[]; addedJobId?: string }
  | { type: 'install-result'; jobId: string; name: string; ok: boolean; error?: string; pluginId?: string; icon?: string; log?: string[] }
  /** 卸载结果：与 install-result 同级，壳子据此 toast + 刷新列表 */
  | { type: 'uninstall-result'; pluginId: string; name: string; ok: boolean; error?: string }
  /** 自动更新状态变更（检查 / 下载进度 / 就绪 / 错误） */
  | { type: 'update-status'; state: UpdateStatePayload }
  | { type: 'quick-update-version'; version: string | null }
  /** GitHub 个人资料变化（登录成功 / 启动刷新 / 退出）；轨道头像与设置页即时更新 */
  | { type: 'profile-changed'; profile: UserProfile | null }
  | { type: 'github-sync-progress'; accountId: number; repositoryId: number; done: number; total: number; pluginId: string }
  | { type: 'github-sync-finished'; accountId: number; repositoryId: number }
  /**
   * 恢复时遇到未安装的插件，请求界面确认是否自动安装。
   * 主进程等界面回复（githubSync.respondInstallPrompt），超时或没回按「不安装」处理。
   */
  | { type: 'github-sync-install-prompt'; request: PluginInstallPrompt }
  /** Provider-neutral account progress; retained GitHub event below supports older clients. */
  | { type: 'account-login-status'; providerId: string; phase: 'pending' | 'authorized' | 'error' | 'cancelled'; message?: string }
  /** 兼容 GitHub 登录进度 */
  | { type: 'github-login-status'; phase: 'pending' | 'authorized' | 'error' | 'cancelled'; message?: string }
  /** 悬浮窗请求主壳回首页 */
  | { type: 'go-home' }
  /** 悬浮窗请求主壳切换视图。工作区路由由宿主 HomeSurfaceManager 自行投影，不随事件下发。 */
  | { type: 'set-view'; view: 'home' | 'settings' | 'plugin'; sectionId?: string }
  /** 快捷键注册失败（至少部分占用） */
  | { type: 'quick-hotkey-failed'; failed: string[]; registered: string[] }
  | { type: 'quick-hotkey-used'; acc: string }
  /** 外部程序占用者识别完成（best-effort；渲染层刷新冲突提示文本） */
  | { type: 'system-hotkey-owner-identified'; accelerator: string; label: string; hint: string }
  /** 快捷启动配置变更 */
  | { type: 'quick-config-changed'; enabled: boolean; hotkeys: string[]; activeHotkey?: string }
  /** 某插件的快捷启动配置变更（启动方式/热键/触发词）；渲染层据此刷新命令面与详情 */
  | { type: 'plugin-launch-changed'; pluginId: string; config: PluginLaunchConfig | null }
  | { type: 'plugin-shortcuts-changed'; snapshot: PluginShortcutsSnapshot }
  /** 命令面要求壳子切换视图 */
  | { type: 'quick-open-view'; view: 'home' | 'settings' }
  /**
   * Quick 小窗插件态切换（主进程 → Quick 渲染层，经通用 shell:event 下发）：
   * 挂载 mini 插件 = { pluginId, title }；Esc 固定/收起回列表态 = null。
   * 注意：该事件对主壳渲染层无意义（payload 事件桥过滤），仅 Quick 表面消费。
   */
  | { type: 'quick-plugin-mode'; mode: QuickPluginModeInfo | null }
  | { type: 'quick-plugin-presentation'; pluginId: string; presentation: QuickHostPluginPresentation }
  | { type: 'quick-hidden' }
  | { type: 'quick-focus-search' }
  | { type: 'quick-file-search' }
  /**
   * 插件贡献点变更（注册/卸载/覆盖）：渲染层据此刷新对应插槽消费
   * （home-cards 区块、rail-entries、settings sections 等）。
   */
  | { type: 'contributions-changed'; slot: string; source: string }
  /** 托盘贡献变更或语言切换后菜单已重建；渲染层据此刷新设置页的托盘清单。 */
  | { type: 'tray-changed' }
  /** 外部打开无人接手或启动失败：渲染层提示用户（toast） */
  | { type: 'open-with-unhandled'; kind: 'ext' | 'scheme'; value: string; reason: 'no-provider' | 'launch-failed' }
