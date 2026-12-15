import type { PluginStorageOperation } from '@shared/types/storage'
import type { EnestPluginApi } from '@shared/types/pluginApi'
import { call } from './rpc'
import { subscribePluginEvent } from './events'

/** 按插件实例转发私有资源操作；KV 的提交回执不能替代文件流的结束回执。 */
export const storageApi = {
  deadlineTasks: {
    start: input => call('deadlineTasks.start', [input]),
    get: id => call('deadlineTasks.get', [id]),
    pause: id => call('deadlineTasks.pause', [id]),
    resume: id => call('deadlineTasks.resume', [id]),
    skip: id => call('deadlineTasks.skip', [id]),
    cancel: id => call('deadlineTasks.cancel', [id]),
    onChange: cb => subscribePluginEvent('deadline-task-change', cb)
  },
  storage: {
    files: {
      import: handleId => call('storage.files.import', [handleId]),
      list: options => call('storage.files.list', [options]),
      get: (id, options) => call('storage.files.get', [id, options]),
      remove: id => call('storage.files.remove', [id]),
      export: (id, options) => call('storage.files.export', [id, options]),
      reveal: id => call('storage.files.reveal', [id])
    },
    blobs: {
      put: input => call('storage.blobs.put', [input]),
      get: id => call('storage.blobs.get', [id]),
      remove: id => call('storage.blobs.remove', [id])
    },
    assets: {
      put: input => call('storage.assets.put', [input]),
      list: () => call('storage.assets.list', []),
      get: assetId => call('storage.assets.get', [assetId]),
      remove: assetId => call('storage.assets.remove', [assetId]),
      delete: assetId => call('storage.assets.delete', [assetId])
    },
    get: (key: string) => call<unknown>('storage.get', [key]),
    set: (key: string, value: unknown) => call<boolean>('storage.set', [key, value]),
    flush: () => call('storage.flush'),
    commit: (operations: PluginStorageOperation[]) => call('storage.commit', [operations]),
    remove: (key: string) => call<boolean>('storage.remove', [key]),
    clear: () => call<boolean>('storage.clear'),
    session: {
      get: (key: string) => call<unknown>('storage.session.get', [key]),
      set: (key: string, value: unknown) => call<boolean>('storage.session.set', [key, value]),
      remove: (key: string) => call<boolean>('storage.session.remove', [key]),
      clear: () => call<boolean>('storage.session.clear')
    }
  },
  background: {
    call: (method, args = [], options) => call('background.call', [method, args, options])
  },
  auxiliary: {
    open: options => call('auxiliary.open', [options]),
    send: (id, data, options) => call('auxiliary.send', [id, data, options]),
    close: id => call('auxiliary.close', [id]),
    list: () => call('auxiliary.list')
  },
  files: {
    stream: {
      open: options => call('files.stream.open', [options]),
      write: (id, sequence, bytes) => call('files.stream.write', [id, sequence, bytes]),
      finish: id => call('files.stream.finish', [id]),
      abort: id => call('files.stream.abort', [id])
    }
  }
} satisfies Pick<EnestPluginApi, 'deadlineTasks' | 'storage' | 'background' | 'auxiliary' | 'files'>
