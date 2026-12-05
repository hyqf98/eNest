/** 已启用插件可声明隔离的事件驱动后台页，不依赖前台视图存活。 */
export interface PluginBackgroundManifest {
  entry: string
  events?: string[]
  /** Event-to-plugin-switch binding; the host treats both names as opaque declarations. */
  eventSettings?: Record<string, string>
  quickSearch?: boolean
}

export interface PluginBackgroundBlob {
  id: string
  bytes: number
}

export interface PluginBackgroundLegacyDocument {
  /** Opaque source identity. Commit must reject a changed source. */
  token: string
  document: string
}

export interface PluginBackgroundSearchItem {
  id: string
  title: string
  subtitle?: string
  code?: string
  payload?: unknown
}

export interface PluginBackgroundHost {
  private: {
    readDocument(key: string): Promise<unknown | null>
    /** 原子替换私有文档；成功表示已持久化，而非仅进入写入队列。 */
    writeDocument(key: string, value: unknown): Promise<void>
    getBlob(id: string): Promise<{ dataUrl: string; bytes: number } | null>
    /** Optional stable ID makes interrupted imports retryable without duplicating blobs. */
    putBlob(input: { id?: string; dataUrl: string }): Promise<PluginBackgroundBlob>
    removeBlob(id: string): Promise<boolean>
  }
  settings: {
    get(): Promise<Record<string, unknown>>
  }
  /** Event is delivered only to the same plugin's live UI. It does not wake another background. */
  emit(event: string, data?: unknown): Promise<void>
  legacy: {
    /** `source` 只能引用宿主固定的迁移入口，不能是插件任意提供的路径。 */
    read(source: string): Promise<PluginBackgroundLegacyDocument | null>
    getBlob(source: string, token: string, name: string): Promise<{ dataUrl: string; bytes: number } | null>
    /** Writes a one-way marker after the plugin has durably committed its private document. */
    commit(source: string, token: string): Promise<void>
  }
}

export interface PluginBackgroundHandlers {
  onEvent?(event: string, data: unknown): void | Promise<void>
  call(method: string, args: unknown[]): unknown | Promise<unknown>
  search?(query: string, limit: number, context: PluginBackgroundSearchContext): PluginBackgroundSearchItem[] | Promise<PluginBackgroundSearchItem[]>
}

export interface PluginBackgroundSearchContext {
  requestId: number
  deadlineAt: number
  signal: {
    isAborted(): boolean
    throwIfAborted(): void
    onAbort(callback: () => void): () => void
  }
  onCancel(callback: () => void): () => void
}

export interface PluginBackgroundBridge {
  host: PluginBackgroundHost
  /** 每个文档只注册一次；处理器完成或失败后才会发送操作回执。 */
  register(handlers: PluginBackgroundHandlers): void
}

export interface ClipboardNativeSnapshot {
  revision: number
  capturedAt: number
  type: 'text' | 'image' | 'files'
  text?: string
  dataUrl?: string
  width?: number
  height?: number
  files?: Array<{ path: string; name: string }>
  sourceApp?: { name: string; id?: string; evidence: 'owner' }
}
