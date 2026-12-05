/** 供可信壳按明确的本地路径打开目录或文件；插件仍必须使用自己获准的文件句柄。 */
import { shell } from 'electron'
import { resolveLocalUserPath } from './userPath'

export async function openLocalPath(input: string): Promise<void> {
  const path = resolveLocalUserPath(input, { baseDir: process.cwd() })
  const error = await shell.openPath(path)
  if (error) throw new Error(error)
}
