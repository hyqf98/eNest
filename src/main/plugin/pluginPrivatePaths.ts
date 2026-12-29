/** 为插件私有文档、后端和扩展目录生成稳定命名空间；计算路径本身不构成访问授权。 */
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { getAppPaths } from '@main/paths/pathsService'
import { DATA_SUBDIR } from '@shared/shell/application'

export const PRIVATE_DOCUMENTS_DIR = 'plugin-documents'
export const PRIVATE_EXTENSIONS_DIR = 'extensions'
export const PRIVATE_BACKEND_DIR = 'backend'
export const LOCAL_INBOX_GRANTS_DIR = 'local-inbox-grants'
/** 持续目录授权记录；和图片收件目录授权分开存放，互不影响。 */
export const DIRECTORY_GRANTS_DIR = 'directory-grants'

export function pluginPrivateNamespace(pluginId: string): string {
  return createHash('sha256').update(pluginId).digest('hex')
}

/** This namespace calculation does not grant access or create directories. */
export function pluginDataDir(pluginId: string, dataRoot = getAppPaths().data): string {
  return join(dataRoot, PRIVATE_DOCUMENTS_DIR, pluginPrivateNamespace(pluginId))
}

function ensurePrivateDirectory(parent: string, name: string): string {
  const directory = join(parent, name)
  try { mkdirSync(directory, { mode: 0o700 }) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  if (!lstatSync(directory).isDirectory() || realpathSync(directory) !== directory) throw new Error('Unsafe private plugin directory')
  return directory
}

/** 两类后端共享同一归属，逐级拒绝软链接和目录联接，避免沿外部路径写入。 */
export function ensurePluginBackendPaths(pluginId: string) {
  const root = [DATA_SUBDIR, PRIVATE_DOCUMENTS_DIR, pluginPrivateNamespace(pluginId)]
    .reduce(ensurePrivateDirectory, realpathSync(getAppPaths().root))
  return {
    extensionRoot: ensurePrivateDirectory(root, PRIVATE_EXTENSIONS_DIR),
    pluginDataPath: ensurePrivateDirectory(root, PRIVATE_BACKEND_DIR)
  }
}
