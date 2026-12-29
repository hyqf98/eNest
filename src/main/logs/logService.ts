/**
 * 日志入口：把宿主各处的文本日志转成结构化记录，交给 logStore 按天、按类别落盘。
 * 四个文本函数的签名保持不变——大量测试把它们替换成同名的空实现；带类别的结构化写入走 writeLog。
 * 文件写入由 logStore 完成，控制台镜像在这里输出；两者互不影响。
 * 分类名到类别的路由见 classifySource：只认几个固定前缀，其余一律是运行日志。
 * 被启动入口在数据目录就绪后初始化；数据根迁移后调用 resetLogsDir 跟随新根。
 */
import { applyLineLimit, applyRetention, clipMessage, getLogsDir as storeDir, initLogStore, resetLogStore, writeRecord } from './logStore'
import type { LogEntry, LogKind, LogLevel, LogRecord } from '@shared/types/logging'

export type { LogLevel }
export { flushLogs, flushLogsSync } from './logStore'

/** 这些分类名属于性能数据，而不是普通运行日志。 */
const PERFORMANCE_SOURCES = new Set(['performance-capture', 'plugin-memory'])
/** 插件后端与常驻服务上报的日志，分类名形如 plugin:<插件ID>:<来源>。 */
const PLUGIN_SOURCE = /^plugin:([^:]{1,160}):(.{0,64})$/

/** 分类名决定类别。插件上报的拆出插件 ID，避免插件在正文里冒充别的来源。 */
export function classifySource(source: string): { kind: LogKind; pluginId?: string } {
  if (PERFORMANCE_SOURCES.has(source)) return { kind: 'performance' }
  const plugin = PLUGIN_SOURCE.exec(source)
  if (plugin) return { kind: 'plugin', pluginId: plugin[1] }
  return { kind: 'runtime' }
}

/** 统一写入入口。补时间戳、序号与进程号后落盘；正文超长会被截断。 */
let sequence = 0
export function writeLog(entry: LogEntry): void {
  try {
    const record: LogRecord = {
      time: Date.now(), seq: ++sequence, kind: entry.kind, level: entry.level, source: String(entry.source).slice(0, 64),
      message: clipMessage(String(entry.message)), pid: process.pid,
      ...(entry.pluginId ? { pluginId: entry.pluginId } : {})
    }
    writeRecord(record, record.kind === 'crash' || record.level === 'error' ? 'immediate' : 'buffered')
  } catch { /* 日志不能拖垮业务 */ }
}

/** 写一条文本日志。签名与旧实现一致；类别由分类名推断。 */
export function log(level: LogLevel, source: string, message: string): void {
  const { kind, pluginId } = classifySource(source)
  try {
    writeLog({ kind, level, source, message, ...(pluginId ? { pluginId } : {}) })
  } catch { /* swallow: logging must never crash the app */ }
  // 控制台镜像：开发时在终端直接看；打包版 stdout 通常不可见，量小无碍。
  const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] [${source}] ${String(message).trimEnd()}`
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

export const logDebug = (source: string, message: string): void => log('debug', source, message)
export const logInfo = (source: string, message: string): void => log('info', source, message)
export const logWarn = (source: string, message: string): void => log('warn', source, message)
export const logError = (source: string, message: string): void => log('error', source, message)

/** 日志目录：{数据根}/logs。 */
export function getLogsDir(): string { return storeDir() }

/** 初始化；启动入口在数据目录就绪后调用。此时不清理过期，等保留天数生效后再清。 */
export function initLogService(): void { initLogStore() }

/** 数据根迁移后让日志目录跟随新根。 */
export function resetLogsDir(): void { resetLogStore() }

/** 应用保留天数并清一次过期。设置加载后与用户修改时各调用一次。 */
export function applyLogRetention(days: number): void { applyRetention(days) }

/** 应用显示行数：内存缓冲与文件行数上限都跟随。设置加载后与用户修改时各调用一次。 */
export function applyLogLineLimit(lines: number): void { applyLineLimit(lines) }
