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
