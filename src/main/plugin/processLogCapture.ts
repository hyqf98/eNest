/**
 * 子进程输出的收集与限流：把插件后台、常驻服务的标准错误写进统一日志，并记录它们的异常退出。
 * 这个模块被测试用「遇到未知模块名即抛错」的方式加载其调用方，所以这里不能静态导入日志服务，
 * 只能在调用时动态导入，失败就放弃——日志永远不能拖垮业务。
 */
import type { LogEntry } from '@shared/types/logging'

/** 每个进程每秒最多写入的行数；超出的丢弃，结束时间歇后补一条「已丢弃 N 行」。 */
const LINES_PER_SECOND = 10
/** 单行上限；超长的一行截断，避免一条异常栈把文件撑大。 */
const MAX_LINE_CHARS = 4096
/** 输出流可能一次交出多行，也可能把一行拆成多次；缓冲上限防止无限增长。 */
const MAX_PENDING_CHARS = 64 * 1024

/** 延迟写一条日志。模块不可用时静默返回，调用方不必处理。 */
export function emitLog(entry: LogEntry): void {
  void import('@main/logs/logService').then(({ writeLog }) => writeLog(entry)).catch(() => {})
}

/** 记一次异常退出。带进程类型、插件与存活时长，写在 crash 类别里。 */
export function emitCrash(source: string, pluginId: string, message: string): void {
  emitLog({ kind: 'crash', level: 'error', source, pluginId, message })
}

/** 接住子进程的标准错误。没有输出流的实现（如测试里的桩）直接跳过。 */
export function captureProcessOutput(child: { stderr?: NodeJS.ReadableStream | null; stdout?: NodeJS.ReadableStream | null } | null | undefined,
  pluginId: string, source: string): void {
  if (!child?.stderr && !child?.stdout) return
  attachStream(child.stderr, pluginId, source, 'warn')
  attachStream(child.stdout, pluginId, source, 'info')
}

function attachStream(stream: NodeJS.ReadableStream | null | undefined, pluginId: string, source: string, level: 'info' | 'warn'): void {
  if (!stream || typeof (stream as { on?: unknown }).on !== 'function') return
  let windowStart = Date.now(), linesInWindow = 0, dropped = 0, pending = ''
  const flushDropped = () => {
    if (!dropped) return
    const count = dropped
    dropped = 0
    emitLog({ kind: 'plugin', level: 'warn', source: `${source}-output`, pluginId, message: `已丢弃 ${count} 行输出（超过每秒 ${LINES_PER_SECOND} 行）` })
  }
  const write = (raw: string) => {
    const now = Date.now()
    if (now - windowStart >= 1000) { flushDropped(); windowStart = now; linesInWindow = 0 }
    if (linesInWindow >= LINES_PER_SECOND) { dropped++; return }
    linesInWindow++
    const line = raw.length > MAX_LINE_CHARS ? raw.slice(0, MAX_LINE_CHARS) + '…[截断]' : raw
    emitLog({ kind: 'plugin', level, source, pluginId, message: line })
  }
  const consume = (chunk: Buffer | string) => {
    pending += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    if (pending.length > MAX_PENDING_CHARS) pending = pending.slice(-MAX_PENDING_CHARS)
    let index = pending.indexOf('\n')
    while (index >= 0) {
      const line = pending.slice(0, index).trimEnd()
      pending = pending.slice(index + 1)
      if (line) write(line)
      index = pending.indexOf('\n')
    }
  }
  ;(stream as unknown as { on(event: string, listener: (chunk: Buffer | string) => void): void }).on('data', consume)
  ;(stream as unknown as { on(event: string, listener: () => void): void }).on('end', () => {
    const rest = pending.trim()
    pending = ''
    if (rest) write(rest)
    flushDropped()
  })
}
