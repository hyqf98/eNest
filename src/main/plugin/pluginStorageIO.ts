/** 写入后同步目录元数据以确认更新；Windows 不打开目录文件描述符。 */
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'

export async function syncDirectory(dir: string): Promise<void> {
  if (process.platform === 'win32') return
  const handle = await open(dir, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try { await handle.sync() } finally { await handle.close() }
}
