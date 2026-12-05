/** 在本地绝对路径与剪贴板文件 URI 列表之间转换；只认本机文件地址，不解释为 shell 文本。 */
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isAbsolute } from 'node:path'

/** URI lists are newline-separated file URLs, never shell-escaped paths. */
export function parseFileUris(value: string): string[] {
  return [...new Set(value.split(/\r?\n/).flatMap(line => {
    if (!line || line.startsWith('#') || line === 'copy' || line === 'cut') return []
    try { const url = new URL(line.trim()); return url.protocol === 'file:' && (!url.hostname || url.hostname === 'localhost') ? [fileURLToPath(url)] : [] } catch { return [] }
  }))].filter(path => isAbsolute(path) && !path.includes('\0')).slice(0, 1000)
}
export function formatFileUris(paths: string[]): string {
  return paths.filter(path => isAbsolute(path) && !path.includes('\0')).map(path => pathToFileURL(path).href).join('\r\n') + '\r\n'
}
