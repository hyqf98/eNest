import type { PluginStoredFilesApi } from '@shared/types/file-stream'

/** 插件私有存储使用不透明 ID 定位资源；文件系统路径不是访问凭据。 */
export interface PluginBlob { id: string; bytes: number }

export type PluginAssetMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

export interface PluginAssetMeta {
  /** Opaque identifier. Pass it back unchanged, including any existing suffix. */
  assetId: string
  name: string
  mime: string
  bytes: number
  createdAt: number
}

export type PluginAsset = PluginAssetMeta

/** Supply exactly one representation; data URLs carry their own MIME type. */
export type PluginAssetPutInput = { name?: string; assetId?: string } & (
  | { bytes: ArrayBuffer; mime: PluginAssetMime; dataUrl?: never }
  | { dataUrl: string; bytes?: never; mime?: never }
)

export interface PluginAssetPutResult extends PluginAsset {
  /** @deprecated Compatibility only. Render with assets.get(); this path grants no filesystem access. */
  path: string
}

export interface PluginAssetGetResult { dataUrl: string; mime: string; bytes: number }

export interface PluginAssetsApi {
  put(input: PluginAssetPutInput): Promise<PluginAssetPutResult>
  /** Includes this plugin's legacy attachments; no startup migration is required. */
  list(): Promise<PluginAsset[]>
  get(assetId: string): Promise<PluginAssetGetResult | null>
  remove(assetId: string): Promise<boolean>
  /** @deprecated Use remove(). This is an alias with identical behavior. */
  delete(assetId: string): Promise<boolean>
}

export interface PluginBlobsApi {
  put(input: { dataUrl: string; name?: string }): Promise<PluginBlob>
  get(id: string): Promise<{ dataUrl: string; bytes: number } | null>
  remove(id: string): Promise<boolean>
}

export interface PluginKeyValueStorageApi {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<boolean>
  remove(key: string): Promise<boolean>
  clear(): Promise<boolean>
}

export type PluginStorageOperation =
  | { op: 'set'; key: string; value: unknown }
  | { op: 'remove'; key: string; value?: never }

export interface PluginStorageCommitReceipt {
  /** 唯一提交回执，不是比较写入令牌，也不标记跨资源事务。 */
  commitId: string
  committedAt: number
  /** Distinct keys committed, including the plugin's previously queued changes. */
  committedKeys: number
}

export interface PluginStorageApi extends PluginKeyValueStorageApi {
  /** @deprecated Use assets. Compatibility adapter over the same private image service. */
  blobs: PluginBlobsApi
  assets: PluginAssetsApi
  /** Completed private outputs created by files.stream; no raw paths are accepted. */
  files: PluginStoredFilesApi
  /** 等待当前插件先前排队的 KV 写入通过 SQLite FULL WAL 同步持久化。 */
  flush(): Promise<PluginStorageCommitReceipt>
  /** 将 1–100 个不重复键的变更与此前排队的 KV 写入一并原子提交。 */
  commit(operations: PluginStorageOperation[]): Promise<PluginStorageCommitReceipt>
  /** Clears persistent KV only; images, settings, session data and secrets are not removed. */
  clear(): Promise<boolean>
  /** In-memory KV, cleared on explicit plugin close; hibernation may restore its snapshot. */
  session: PluginKeyValueStorageApi
}
