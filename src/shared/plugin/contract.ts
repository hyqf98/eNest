/** 插件公开目录契约以运行包根目录为基准，不指向源码工程。 */
export const PLUGIN_ENTRY = 'index.html'
export const PLUGIN_ICON = 'assets/market/icon.svg'
export const PLUGIN_README = 'assets/market/README.md'
export const PLUGIN_SCREENSHOTS = 'assets/market/screenshots/'

/** 清单使用未编码的包内文件名；只有对外生成资源 URL 时才编码。 */
export function isPluginAssetPath(value: unknown): value is string {
  if (typeof value !== 'string' || !value || /[\\\u0000-\u001f\u007f?#%:]/.test(value)) return false
  const parts = value.split('/')
  return parts.every(part => !!part && part !== '.' && part !== '..' && !part.startsWith('.'))
}

/** 后端运行时按文件名解析而非按 URL 解析，合法 npm 模块路径可以包含 `#`。 */
export function isPluginBackendPath(value: unknown): value is string {
  if (typeof value !== 'string' || !value || /[\\\u0000-\u001f\u007f?:*<>|]/.test(value)) return false
  return value.split('/').every(part => !!part && !part.startsWith('.'))
}

/** 开发地址可指向局域网，但必须是显式且不携带凭据或片段的 HTTP(S) URL。 */
export function normalizePluginDevUrl(value: unknown): string | undefined {
  if (value === undefined || value === '') return undefined
  if (typeof value !== 'string') throw new Error('开发地址必须是 HTTP(S) URL')
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error('开发地址必须是无凭据、无片段的 HTTP(S) URL')
  }
  return url.href
}
