import { isAbsolute } from 'node:path'
import { resolveLocalUserPath } from './userPath'

let startupRoot: string | undefined

export const FIXED_DATA_ROOT_ERROR = '当前环境使用固定的数据目录，不能更改或迁移。'

export function fixStartupDataRoot(root: string): void {
  if (!isAbsolute(root) || startupRoot !== undefined) throw new Error('无法初始化隔离数据目录')
  startupRoot = root
}

export function getFixedDataRoot(): string | undefined {
  if (startupRoot !== undefined) return startupRoot
  const override = process.env.ENEST_TEST_DATA_ROOT
  return override ? resolveLocalUserPath(override, { baseDir: process.cwd() }) : undefined
}
