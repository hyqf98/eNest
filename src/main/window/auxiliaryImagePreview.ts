/** 系统支持时将 HEIF/TIFF 生成有界 PNG 预览。外部解码器只接触已授权描述符的临时快照。 */
import { mkdtemp, open, rm, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { nativeImage } from 'electron'

let active = 0
export async function systemImagePreview(handle: FileHandle, extension: string, size: number, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  if (!['darwin', 'win32'].includes(process.platform) || !['heic', 'heif', 'tif', 'tiff'].includes(extension) || size > 96 * 1024 ** 2 || active >= 4) throw new Error('此图片暂不能由系统解码')
  active++
  let dir: string | undefined
  try {
    dir = await mkdtemp(join(tmpdir(), 'enest-preview-'))
    const path = join(dir, `image.${extension}`), copy = await open(path, 'wx', 0o600)
    try { await pipeline(handle.createReadStream(), copy.createWriteStream(), { signal }) } finally { await copy.close() }
    signal.throwIfAborted()
    const image = await nativeImage.createThumbnailFromPath(path, { width: 1400, height: 1400 }); signal.throwIfAborted()
    if (image.isEmpty()) throw new Error('当前系统没有对应的图片解码器')
    return new Uint8Array(image.toPNG())
  } finally { active--; if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {}) }
}
