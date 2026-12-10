/** 逐级验证所有者根下的普通目录；仅缺失返回空，链接或跨边界组件视为错误。 */
import { lstat, realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'

/**
 * 大小写不敏感平台（macOS/Windows）上，realpath 返回的是磁盘上的真实大小写，
 * 可能与调用方拼出的名字不同（例如插件 id 里的 `eNest` 在磁盘上是 `enest`）。
 * 两者指向同一目录时必须视为合法，否则会把正常目录误判成「不安全」。
 * Linux 大小写敏感，保持严格比较。
 */
const caseInsensitiveFs = process.platform === 'darwin' || process.platform === 'win32'
function samePath(left: string, right: string): boolean {
  return caseInsensitiveFs ? left.toLowerCase() === right.toLowerCase() : left === right
}

export async function existingOwnedDirectory(root: string, ...children: string[]): Promise<string | null> {
  try {
    let directory = await realpath(root)
    for (const child of children) {
      if (!child || child === '.' || child === '..' || basename(child) !== child) throw new Error('Invalid directory component')
      const requested = join(directory, child)
      const actual = await realpath(requested)
      if (!(await lstat(requested)).isDirectory() || !samePath(actual, requested)) throw new Error(`Unsafe directory: ${requested}`)
      // 后续拼接沿用磁盘上的真实名字，避免逐级累加大小写偏差。
      directory = actual
    }
    return directory
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
