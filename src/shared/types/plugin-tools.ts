export type QuickInputAction = 'next' | 'previous' | 'submit' | 'clear'
export interface QuickInputConfig { placeholder: string; value: string }
export interface QuickInputState extends QuickInputConfig { pluginId: string; generation: number }
/** 输入消息须绑定插件 ID 和代次，旧文档的输入不得转发到新实例。 */
export type QuickInputMessage = { pluginId: string; generation: number } & (
  { type: 'change'; value: string } | { type: 'action'; action: QuickInputAction } | { type: 'escape' }
)
export type { PluginBlob, PluginAssetMeta, PluginAsset, PluginAssetPutInput, PluginAssetPutResult, PluginAssetGetResult } from './storage'
export interface PluginFileSaveResult { ok: boolean; path: string }
export interface ClipboardCapabilities {
  files: boolean; sourceApp: boolean; paste: boolean; permissionRequired: boolean; reason?: string
}
export interface ClipboardFileInspection { path: string; exists: boolean | null; directory?: boolean }
