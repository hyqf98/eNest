import type { PluginLaunchTarget } from '@shared/types/plugin/presentation'

/** 用户持有的全局启动快捷键；注册不会创建或唤醒插件实例。 */
export interface PluginShortcutBinding {
  id: string
  pluginId: string
  accelerator: string
  mode: PluginLaunchTarget
  enabled: boolean
  /**
   * The user confirmed taking this chord over with the low-level keyboard hook (Windows).
   * It is an authorization, not a promise: normal registration is still tried first on every restore.
   */
  forced?: boolean
  /**
   * Feature code to enter after the shortcut fires; absent opens the plugin's default entry.
   * Only manifest-originated bindings carry this — user-created bindings launch by id.
   */
  code?: string
  /**
   * `manifest` means the declaration owns this binding: the settings page can toggle it
   * but never deletes it, because the next registry scan would seed it again.
   */
  origin?: 'manifest'
  /** 取流类型变化后需重新启用，防止把普通快捷键静默改成全屏录制。 */
  streamMode?: 'select-stream' | 'stream'
}

/**
 * `forced` is deliberately absent: only the main process may grant it, after an explicit `force`
 * request actually took the chord over. Otherwise a caller could forge the authorization.
 * `origin` and `code` are absent for the same reason: both come from the manifest, and letting
 * a page supply them would let it claim ownership of a binding it cannot prove.
 */
export type PluginShortcutInput = Omit<PluginShortcutBinding, 'id' | 'forced' | 'origin' | 'code' | 'streamMode'> & {
  id?: string
  overrideToken?: string
  /** The user explicitly asked to take an externally occupied chord over with the keyboard hook. */
  force?: boolean
}

export interface PluginShortcutState {
  id: string
  label?: string
  direct?: boolean
  status: 'registered' | 'pending-system' | 'disabled' | 'plugin-disabled' | 'plugin-missing' | 'conflict' | 'suspended' | 'forced'
  error?: string
}

/** A shortcut a plugin registered at runtime through `enest.hotkey.register`. Read-only for settings. */
export interface HotkeyRuntimeEntry {
  pluginId: string
  accelerator: string
  /** Feature name the plugin supplied; absent when it registered without one. */
  label?: string
}

export interface PluginShortcutsSnapshot {
  bindings: PluginShortcutBinding[]
  states: PluginShortcutState[]
  /** Currently registered plugin runtime shortcuts; lifecycle belongs to each plugin. */
  runtime: HotkeyRuntimeEntry[]
}

export interface ShortcutProbeResult {
  accelerator: string
  status: 'free' | 'system' | 'quick' | 'shortcut' | 'runtime' | 'invalid'
  ownerBindingId?: string
  ownerPluginId?: string
  ownerLabel?: string
  hint?: string
  /** system 占用是否可强制接管（Windows 低级键盘钩子；系统保留键不可） */
  forceable?: boolean
  /** Short-lived confirmation for replacing this exact user-owned conflict. Never supplied for OS/runtime keys. */
  overrideToken?: string
}

export interface PluginShortcutMutationResult {
  ok: boolean
  error?: string
  probe?: ShortcutProbeResult
  snapshot?: PluginShortcutsSnapshot
  binding?: PluginShortcutBinding
}

export interface PluginShortcutLaunchResult {
  ok: boolean
  error?: string
  cancelled?: boolean
}
