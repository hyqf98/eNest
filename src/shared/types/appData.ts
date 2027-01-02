export interface AppPaths {
  root: string
  canChangeDataRoot: boolean
  plugins: string
  data: string
  themes: string
  settings: string
  database: string
  /** 运行日志目录；按天建子文件夹。 */
  logs: string
}

/** 设置 → 插件管理：单个类别的占用 */
export interface PluginDataCategory {
  bytes: number
  count: number
}

/** 设置 → 插件管理：某个已安装插件在数据根下的占用 */
export interface PluginDataUsageItem {
  pluginId: string
  /** KV 存储 + 私有文档 */
  data: PluginDataCategory
  /** 图片资源 + 私有图片 blob + 旧 attachments */
  images: PluginDataCategory
  /** 完成输出文件 */
  files: PluginDataCategory
  /** 密钥、插件自建目录、插件包本体 */
  other: PluginDataCategory
  total: number
  /** 插件包本体占用（含在 other 里，供「全部重置」时说明不删除的部分） */
  packageBytes: number
  /** 运行中（标签页或后台进程存活）；清理前会先自动关闭 */
  running: boolean
}

/** 对不上任何已安装插件的目录：已卸载插件的残留或插件自建目录 */
export interface OrphanDataItem {
  /** 数据根下的相对路径，如 data/plugin-assets/abc… */
  relativePath: string
  bytes: number
}

export interface PluginDataUsage {
  dataRoot: string
  /** 统计开始时的数据根和安装清单代次，用于复核用户确认的清理范围。 */
  revision: string
  plugins: PluginDataUsageItem[]
  orphans: OrphanDataItem[]
  /** 统计失败、无法读取的条目（不阻断整体统计） */
  unreadable: string[]
  scannedAt: number
}

export interface PluginDataClearResult {
  ok: boolean
  /** 成功清理的插件数 */
  cleared: number
  /** pluginId → 错误信息 */
  failed: Record<string, string>
  /** 实际释放的字节数 */
  releasedBytes: number
}

export interface OrphanDataClearResult {
  ok: boolean
  removed: number
  failed: string[]
}

/** 数据根迁移结果；成功后需重启才完全生效 */
export interface DataRootMigrationResult {
  ok: boolean
  error?: string
  fromRoot?: string
  toRoot?: string
  /** 搬运的文件数与字节数 */
  files?: number
  bytes?: number
}

/**
 * 插件数据导出结果。
 * 导出成单个 zip：用户选保存位置，宿主把每个选中插件的数据写进包。
 * 单个插件失败不影响其它插件，`failed` 里给出原因，界面逐条展示。
 */
export interface PluginDataExportResult {
  cancelled: boolean
  /** zip 的完整路径；取消或全部失败时没有。 */
  archivePath?: string
  /** 成功导出的插件 id。 */
  exported: string[]
  /** pluginId → 失败原因。 */
  failed: Record<string, string>
  /** 包内数据条目总数（KV 条数 + 文件数），用于结果说明。 */
  entries: number
}
