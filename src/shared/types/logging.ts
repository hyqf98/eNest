/** 统一日志的契约：类别、日志行、保留设置，以及设置页查看与导出诊断包用的数据形状。 */

/** 日志类别。每类写各自的文件，便于按用途查看和分别导出。 */
export type LogKind = 'runtime' | 'plugin' | 'performance' | 'crash'
export const LOG_KINDS: readonly LogKind[] = ['runtime', 'plugin', 'performance', 'crash']
/** 每类对应的文件名（不含日期文件夹与切分后缀）。 */
export const LOG_FILE_NAMES: Record<LogKind, string> = {
  runtime: 'runtime.log', plugin: 'plugin.log', performance: 'performance.log', crash: 'crash.log'
}
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'
export const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error']

/** 写入一条日志。`source` 是模块自取的分类名；`pluginId` 由宿主按调用者填入。 */
export interface LogEntry {
  kind: LogKind
  level: LogLevel
  source: string
  message: string
  pluginId?: string
  /** 产生日志的进程号；用于把同一进程的多条记录串起来。 */
  pid?: number
}

/** 文件里的一行（JSON），也是传给设置页的一条记录。 */
export interface LogRecord extends LogEntry {
  /** 毫秒时间戳。 */
  time: number
  /** 进程内自增的序号；同一毫秒内多条记录靠它区分与排序。 */
  seq: number
}

/** 保留天数可选值；设置页用下拉呈现。 */
export const LOG_RETENTION_DAYS_OPTIONS = [3, 7, 14, 30] as const
/** 「运行日志」卡片显示行数的常用档位；用户也可以手填其它值。 */
export const LOG_VISIBLE_LINES_OPTIONS = [200, 500, 1000, 2000, 5000] as const
/** 行数上下限：手填值必须落在 1–5000 之间。 */
export const LOG_VISIBLE_LINES_MIN = 1
export const LOG_VISIBLE_LINES_MAX = 5000
export const DEFAULT_LOGGING_SETTINGS: Readonly<LoggingSettings> = { retentionDays: 7, visibleLines: 500 }

export interface LoggingSettings {
  retentionDays: number
  /** 设置页日志卡片显示多少行，也是内存缓冲与单个文件的行数上限；1–5000。 */
  visibleLines: number
}

/** 把任意输入收敛成合法行数：非数字或小于 1 回落到默认，超过 5000 截到上限。 */
export function clampVisibleLines(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number) || number < LOG_VISIBLE_LINES_MIN) return DEFAULT_LOGGING_SETTINGS.visibleLines
  return Math.min(LOG_VISIBLE_LINES_MAX, Math.floor(number))
}

export function normalizeLoggingSettings(value?: Partial<LoggingSettings> | null): LoggingSettings {
  const days = value?.retentionDays
  const lines = value?.visibleLines
  return {
    retentionDays: typeof days === 'number' && (LOG_RETENTION_DAYS_OPTIONS as readonly number[]).includes(days)
      ? days : DEFAULT_LOGGING_SETTINGS.retentionDays,
    // 行数不再限定固定档位：接受 1–5000 的任意整数。
    visibleLines: typeof lines === 'number' && Number.isFinite(lines) && lines >= LOG_VISIBLE_LINES_MIN
      ? clampVisibleLines(lines) : DEFAULT_LOGGING_SETTINGS.visibleLines
  }
}

/** 日志目录概况：有哪些天的文件夹、各占多大。 */
export interface LogDaySummary { day: string; files: number; bytes: number }

/** 读取设置页当前显示的日志。 */
export interface LogQuery {
  kinds?: LogKind[]
  /** 最低级别；低于它的不返回。 */
  minLevel?: LogLevel
  /** 关键词，对分类名与正文做不区分大小写的子串匹配。 */
  search?: string
  /** 最多返回条数，上限由宿主规定。 */
  limit?: number
}

export interface LogClearResult { removedFiles: number }

/** 导出诊断包时，某个文件里发现的一处疑似敏感内容。 */
export type SensitiveKind = 'token' | 'jwt' | 'bearer' | 'private-key' | 'connection' | 'email' | 'home-path'
export interface LogSensitiveHit { file: string; line: number; kind: SensitiveKind }
export interface LogExportFile { path: string; lines: number; bytes: number }
/** 点「导出」后先返回这份预览，由用户确认再真正写文件。 */
export interface LogExportPreview {
  files: LogExportFile[]
  sensitive: LogSensitiveHit[]
  /** 预览的凭据；确认导出时原样带回，避免两次扫描之间内容变化。 */
  token: number
}
/** 导出结果：导出成单个 zip 文件，`archivePath` 是它的完整路径。 */
export interface LogExportResult { cancelled: boolean; archivePath?: string; files?: number }
