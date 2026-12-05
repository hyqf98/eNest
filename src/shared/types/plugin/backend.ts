/** 宿主启动受信后端时提供的上下文；原生路径不经普通插件页的桥暴露。 */
export interface PluginBackendContext {
  protocolVersion: 1
  pluginId: string
  appDataPath: string
  allowLegacyHomeMigration?: boolean
  packagePath: string
  appExecPath: string
  pageOrigin: string | null
  extensionRoot: string
}
