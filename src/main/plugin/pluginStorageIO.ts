/** 为插件存储提供原子替换与目录刷新。 */
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'

/** 只清理由本次调用独占创建的临时文件，安装与卸载共用的元数据不会出现半份内容。 */
export async function writePluginMetadata(file: string, value: object): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`
  const handle = await open(temporary, 'wx', 0o600)
  try {
    try { await handle.writeFile(JSON.stringify(value, null, 2)) }
    finally { await handle.close() }
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

/** 写入后同步目录元数据以确认更新，Windows 不打开目录文件描述符。 */
export async function syncDirectory(dir: string): Promise<void> {
  if (process.platform === 'win32') return
  const handle = await open(dir, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try { await handle.sync() } finally { await handle.close() }
}
