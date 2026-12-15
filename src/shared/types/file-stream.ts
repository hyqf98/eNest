/** 有序写入插件私有的临时输出，不接收调用方指定的文件路径。 */
export interface FileStreamOpen {
  /** 1..12 lowercase letters/digits; "part" is reserved for incomplete streams. */
  extension: string
}
export interface FileStreamResult {
  /** 完成后返回稳定的私有输出 ID，可交给 `storage.files`。 */
  id: string
  /** @deprecated 仅用于旧界面显示；读、删、导出用 `storage.files`。 */
  path: string
  size: number
}
export interface FileStreamsApi {
  open(options: FileStreamOpen): Promise<{ streamId: string }>
  write(streamId: string, sequence: number, bytes: ArrayBuffer): Promise<void>
  finish(streamId: string): Promise<FileStreamResult>
  abort(streamId: string): Promise<boolean>
}

export interface PluginStoredFile { id: string; extension: string; size: number; createdAt: number }
export interface ImportedPrivateFile { id: string; name: string; size: number; hash: string }
export interface PluginStoredFileListOptions { cursor?: string; limit?: number }
export interface PluginStoredFilePage { items: PluginStoredFile[]; nextCursor: string | null }
export interface PluginStoredFileReadOptions {
  /** Nonnegative safe integer. At or beyond EOF returns an empty buffer. */
  offset?: number
  /** 1..524288 bytes; defaults to 524288. Zero is not a valid read length. */
  length?: number
}
export interface PluginStoredFileChunk {
  file: PluginStoredFile
  offset: number
  bytes: ArrayBuffer
  nextOffset: number | null
}
export interface PluginStoredFileExportOptions { defaultName?: string }
export interface PluginStoredFileExportResult { ok: true; path: string; size: number }
export interface PluginStoredFilesApi {
  /** 从当代已授权的普通文件分片复制；不转移或修改原件。 */
  import(handleId: string): Promise<ImportedPrivateFile>
  /** UUID-ordered pages, default 100 and at most 200 entries. Pass nextCursor back unchanged. */
  list(options?: PluginStoredFileListOptions): Promise<PluginStoredFilePage>
  get(id: string, options?: PluginStoredFileReadOptions): Promise<PluginStoredFileChunk | null>
  /** Removes the completed private file and releases its storage quota. Missing IDs return false. */
  remove(id: string): Promise<boolean>
  /** 只向用户在原生保存对话框确认的目标导出；取消返回 `null`。 */
  export(id: string, options?: PluginStoredFileExportOptions): Promise<PluginStoredFileExportResult | null>
  /** 在系统文件管理器中定位已完成的私有文件；不返回路径，需亲手操作，不存在返回 `false`。 */
  reveal(id: string): Promise<boolean>
}
