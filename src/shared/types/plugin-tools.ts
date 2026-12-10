/**
 * `tab-next` / `tab-previous`：Quick 里按 Tab 把焦点交给插件，由插件决定含义
 * （如剪贴板在分类之间循环）。它不再表示「把插件分离成独立窗口」。
 */
export type QuickInputAction = 'next' | 'previous' | 'submit' | 'clear' | 'tab-next' | 'tab-previous'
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
