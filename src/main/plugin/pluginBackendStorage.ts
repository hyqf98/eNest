/** 页面后端和常驻服务共用存储入口。插件标识由宿主绑定，异步加载后重新核对归属。 */
import type { PluginStorageOperation } from '@shared/types/storage'

export const backendStorageMethods = new Set(['storage.get', 'storage.set', 'storage.remove', 'storage.keys', 'storage.commit'])

export async function requestBackendStorage(id: string, method: string, params: Record<string, unknown>, assertCurrent: () => void) {
  const storage = await import('@main/db/pluginStorage')
  assertCurrent()
  if (method === 'storage.commit') return storage.commitPluginStorage(id, params.operations as PluginStorageOperation[])
  if (method === 'storage.keys') {
    const prefix = params.prefix ?? ''
    if (typeof prefix !== 'string' || Buffer.byteLength(prefix) > 1024 || prefix.includes('\0')) throw new Error('Invalid storage prefix')
    return [...storage.listPluginStorageKeys(id)].filter(key => key.startsWith(prefix))
  }
  const key = params.key
  if (typeof key !== 'string' || !key || Buffer.byteLength(key) > 1024 || key.includes('\0')) throw new Error('Invalid storage key')
  if (method === 'storage.get') return storage.getPluginStorageValue(id, key)
  if (method === 'storage.remove') storage.removePluginStorageValue(id, key)
  else if (method === 'storage.set') storage.setPluginStorageValue(id, key, params.value)
  else throw new Error('Unsupported storage method')
  return true
}
