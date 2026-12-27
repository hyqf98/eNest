/** 将当前目录版本的插件图标解析成启动器可展示的结果，不把包内路径直接交给调用方。 */
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { createPluginAssetResolver } from '@main/plugin/pluginPaths'
import { catalogResourceKey, catalogResourceMime, validCatalogImage, type CatalogResource } from '@main/plugin/market/catalogResources'

const MAX_ICON_BYTES = 512 * 1_024
const cache = new Map<string, string>()
const pending = new Map<string, Promise<string | undefined>>()

/** Publish only the current enabled package's declared icon, never a caller-selected resource path. */
export async function getCatalogPluginIcon(pluginId: string): Promise<string | undefined> {
  if (!pluginRegistry.isEnabled(pluginId)) return undefined
  const resource = pluginRegistry.getCatalogResources(pluginId).icon
  if (!resource || resource.source === 'remote') return undefined
  const mime = catalogResourceMime(resource.path, 'image')
  if (!mime) return undefined
  const identity = catalogResourceKey(resource), revision = pluginRegistry.getBuildRevision(pluginId)
  const key = JSON.stringify([identity, revision])
  const cached = cache.get(key)
  if (cached) return cached
  // 同一插件的多个搜索结果共用一次读取和校验。新构建或换目录会生成独立的键。
  const loading = pending.get(key)
  if (loading) return loading
  const read = readIcon(resource, mime, identity, revision, key)
  if (pending.size >= 256) return read
  pending.set(key, read)
  try { return await read } finally { pending.delete(key) }
}

async function readIcon(
  resource: Exclude<CatalogResource, { source: 'remote' }>, mime: string, identity: string, revision: string, key: string
): Promise<string | undefined> {
  const { pluginId } = resource
  try {
    const resolveIcon = () => createPluginAssetResolver(resource.rootPath, resource.devSource)(resource.path)
    const asset = await resolveIcon()
    if (!asset || asset.info.size > MAX_ICON_BYTES) return undefined
    const { path, info: expected } = asset
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    let bytes: Buffer
    try {
      const before = await file.stat()
      if (!before.isFile() || before.size !== expected.size || before.dev !== expected.dev || before.ino !== expected.ino) return undefined
      bytes = Buffer.alloc(before.size + 1)
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
      const after = await file.stat(), current = await resolveIcon()
      if (bytesRead !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs
        || current?.path !== path || current.info.dev !== before.dev || current.info.ino !== before.ino) return undefined
      bytes = bytes.subarray(0, bytesRead)
    } finally { await file.close() }
    const current = pluginRegistry.getCatalogResources(pluginId).icon
    if (!current || catalogResourceKey(current) !== identity || !pluginRegistry.isEnabled(pluginId) || pluginRegistry.getBuildRevision(pluginId) !== revision || !validCatalogImage(bytes, mime)) return undefined
    const icon = `data:${mime};base64,${bytes.toString('base64')}`
    if (cache.size >= 256) cache.delete(cache.keys().next().value!)
    cache.set(key, icon)
    return icon
  } catch { return undefined }
}
