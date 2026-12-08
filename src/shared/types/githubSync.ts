export const DEFAULT_SYNC_REPOSITORY = 'enest-sync'
/** 单份插件同步快照的大小上限，单位为字节。 */
export const SYNC_SNAPSHOT_LIMIT = 16 * 1024 * 1024

/**
 * 插件是从哪里装的。同步恢复时据它决定能不能自动装回。
 * - market：官方市场（eNest_plugin 仓库）里的插件，可以按 id 直接装
 * - repository：从 GitHub 地址装的，地址带 ref 与子目录，可重放
 * - local：本地安装包或文件夹，没有可重放的地址，只能提示用户手动装
 * 旧版本没有记录来源的插件读出 null，按「来源未知」处理，不猜。
 */
export type PluginSourceRecord =
  | { kind: 'market'; installedAt?: number }
  | { kind: 'repository'; url: string; ref?: string; subdirectory?: string; installedAt?: number }
  | { kind: 'local'; installedAt?: number }

/** 快照里带的来源；只保留能重装的部分，本地来源不写路径。 */
export type SyncPluginSource = PluginSourceRecord

/**
 * 写入来源时的输入：没有 installedAt（由存储层补当前时间）。
 * 不能用 Omit<PluginSourceRecord,'installedAt'>：Omit 作用在联合类型上会丢掉各分支独有的字段，
 * 写 `{ kind: 'repository', url }` 时就认不出 url 了。
 */
export type PluginSourceInput =
  | { kind: 'market' }
  | { kind: 'repository'; url: string; ref?: string; subdirectory?: string }
  | { kind: 'local' }

export interface SyncRepository { id: number; name: string }
export interface CloudPlugin { pluginId: string; bytes: number; sha: string; source?: SyncPluginSource | null }
export type SyncDirection = 'upload' | 'restore'
export interface SyncConflict { local: string; remote: string | null }
export interface SyncOutcome {
  pluginId: string
  status: 'done' | 'unchanged' | 'conflict' | 'skipped' | 'error'
  /** 插件缺失但来源可识别，等用户确认是否自动安装；确认后这一项会被重新处理。 */
  missingSource?: SyncPluginSource | null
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

/**
 * 恢复时遇到未安装的插件，向界面发起的安装确认。
 * 主进程发事件、等界面回复；回复超时或界面关闭按「不安装」处理，不擅自装插件。
 */
export interface PluginInstallPrompt {
  /** 关联的同步批次，回复时带回。 */
  accountId: number
  repositoryId: number
  pluginId: string
  /** 插件显示名；界面拿不到市场信息时回退为 id。 */
  pluginName: string
  /** 来源；null 表示来源未知或本地安装，不能自动装。 */
  source: SyncPluginSource | null
}

/** 界面回复：装或不装。 */
export interface PluginInstallDecision {
  pluginId: string
  install: boolean
}
