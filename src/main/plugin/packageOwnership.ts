/** 安装、升级或卸载前核对版本目录和 manifest 身份；与已登记源码重叠的路径不归安装管理。 */
import { lstat, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { existingOwnedDirectory } from '@main/paths/ownedDirectory'
import { isPackageId, isPackageVersion } from './packageIdentity'

function inside(parent: string, path: string): boolean {
  const rel = relative(parent, path)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/** 包和私有数据的递归回收都要避开已登记的开发目录，包括本次启动没能加载的源码。 */
export async function assertNoDevSourceOverlap(candidates: string[], sources: string[]): Promise<void> {
  if (!candidates.length) return
  // 多个开发插件共享同一批校验。分批解析避免串行等待每个路径，也限制磁盘并发。
  for (let index = 0; index < sources.length; index += 8) {
    await Promise.all(sources.slice(index, index + 8).map(async path => {
      const source = await realpath(path).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return path; throw error })
      if (candidates.some(candidate => inside(candidate, source) || inside(source, candidate))) {
        throw new Error('Plugin storage overlaps a development source directory')
      }
    }))
  }
}

async function matchesPackage(directory: string, id: string, version: string): Promise<boolean> {
  const file = join(directory, 'plugin.json')
  try {
    const info = await lstat(file)
    if (!info.isFile() || info.size > 256 * 1024) return false
    const manifest: unknown = JSON.parse(await readFile(file, 'utf8'))
    return !!manifest && typeof manifest === 'object' && Reflect.get(manifest, 'id') === id && Reflect.get(manifest, 'version') === version
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

export async function ownedPackageVersion(plugins: string, id: string, version: string, sources: string[], skipUnrelated = false): Promise<string | null> {
  if (!isPackageId(id) || !isPackageVersion(version)) throw new Error('Invalid package identity')
  const directory = await existingOwnedDirectory(dirname(plugins), basename(plugins), id, version)
  if (directory && !await matchesPackage(directory, id, version)) {
    if (skipUnrelated) return null
    throw new Error('Installed package identity changed')
  }
  const candidate = directory ?? join(await realpath(plugins), id, version)
  await assertNoDevSourceOverlap([candidate], sources)
  return directory
}
