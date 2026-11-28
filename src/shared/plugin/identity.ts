import { PROTOCOL } from '@shared/shell/application'

export const PLUGIN_PARTITION_PREFIX = 'persist:plugin-'

/** 为插件生成独立的 session partition，隔离 cookie/localStorage 等数据 */
export function pluginPartition(pluginId: string): string {
  return `${PLUGIN_PARTITION_PREFIX}${pluginId}`
}

/** partition 对应的磁盘目录名（{userData}/Partitions/ 下，无 persist: 前缀），卸载时清理残壳用 */
export function pluginPartitionDirName(pluginId: string): string {
  return pluginPartition(pluginId).replace(/^persist:/, '')
}

/** 构造 enest://plugin/{pluginId}/{filePath} 协议 URL */
export function pluginProtocolUrl(pluginId: string, filePath = 'index.html'): string {
  return `${PROTOCOL}://plugin/${pluginId}/${filePath}`
}

/** Renderer tab id format: t-{pluginId} */
export function toTabId(pluginId: string): string {
  return pluginId.startsWith('t-') ? pluginId : `t-${pluginId}`
}

/** tabId → pluginId，兼容已带 t- 前缀的输入 */
export function toPluginId(tabId: string): string {
  return tabId.startsWith('t-') ? tabId.slice(2) : tabId
}
