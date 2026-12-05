export const DEFAULT_SYNC_REPOSITORY = 'enest-sync'
/** 单份插件同步快照的大小上限，单位为字节。 */
export const SYNC_SNAPSHOT_LIMIT = 16 * 1024 * 1024

export interface SyncRepository { id: number; name: string }
export interface CloudPlugin { pluginId: string; bytes: number; sha: string }
export type SyncDirection = 'upload' | 'restore'
export interface SyncConflict { local: string; remote: string | null }
export interface SyncOutcome {
  pluginId: string
  status: 'done' | 'unchanged' | 'conflict' | 'skipped' | 'error'
  message?: string
  conflict?: SyncConflict
}
export interface SyncReport { direction: SyncDirection; completedAt: number; items: SyncOutcome[]; cancelled?: boolean }
export interface SyncProgress { done: number; total: number; pluginId: string }
export interface GithubSyncState {
  repository: SyncRepository | null
  autoRestore: boolean
  installationUrl: string
  cloud: CloudPlugin[]
  report: SyncReport | null
  progress: SyncProgress | null
  error?: string
}
/** 同步目标由账号和已连接的仓库标识；确认冲突时带回被确认的版本。 */
export interface SyncTransfer {
  accountId: number
  repositoryId: number
  direction: SyncDirection
  pluginIds: string[]
  resolve?: SyncConflict
}
