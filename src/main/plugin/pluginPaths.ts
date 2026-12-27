/** 将插件资源相对路径解析到受限的包根；源码预览另用固定映射，不公开工具链或依赖目录。 */
import type { Stats } from 'node:fs'
import { lstat, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { isPluginAssetPath } from '@shared/plugin/contract'

function within(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel !== '..' && !rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) && !isAbsolute(rel)
}

function mapPluginFile(path: string, source: boolean): string | null {
  if (!isPluginAssetPath(path)) return null
  if (source) {
    if (path.startsWith('assets/')) return `public/${path}`
    else if (path !== 'index.html' && !path.startsWith('src/')) return null
  } else if (path !== 'index.html' && !path.startsWith('assets/')) return null
  return path
}

export interface ResolvedPluginFile { path: string; info: Stats }

/** 同一资源请求复用最后一次文件校验的结果；跨请求只复用挂载根，不缓存文件状态。 */
export function createPluginAssetResolver(root: string, source = false) {
  let rootPath: Promise<string> | undefined
  return async (path: string): Promise<ResolvedPluginFile | null> => {
    const mapped = mapPluginFile(path, source)
    if (!mapped) return null
    try {
      const canonicalRoot = await (rootPath ??= realpath(root))
      let partPath = canonicalRoot
      for (const part of mapped.split('/')) {
        partPath = resolve(partPath, part)
        if ((await lstat(partPath)).isSymbolicLink()) return null
      }
      const file = await realpath(partPath)
      if (!within(canonicalRoot, file)) return null
      const info = await stat(file)
      return info.isFile() ? { path: file, info } : null
    } catch { return null }
  }
}

export function createPluginFileResolver(root: string, source = false) {
  const resolveAsset = createPluginAssetResolver(root, source)
  return async (path: string): Promise<string | null> => (await resolveAsset(path))?.path ?? null
}

/** Source preview exposes a fixed virtual root; secrets, tooling and dependencies are never served. */
export function resolvePluginFile(root: string, path: string, source = false): Promise<string | null> {
  return createPluginFileResolver(root, source)(path)
}
