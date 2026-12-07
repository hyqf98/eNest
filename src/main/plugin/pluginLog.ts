/**
 * 插件日志的统一写入口：校验级别、截断超长内容、按插件限流、补上宿主认定的插件 ID。
 * 渲染进程的 log.write 与后端/常驻服务的 log.write 都经这里落盘，规则只有一份。
 * 插件 ID 一律取自宿主的调用上下文，正文里的内容不能改变归属。
 * 级别非法才报错；分类名与正文超长按原有约定截断，不拒绝——已在用的大段日志不能因此丢失。
 */
import { writeLog } from '@main/logs/logService'
import type { LogLevel } from '@shared/types/logging'

/** 每个插件每秒最多写入的条数；超出的丢弃，窗口结束时间歇后补一条提示。 */
const RATE_PER_SECOND = 30
/** 分类名与正文的上限。 */
const MAX_SOURCE_CHARS = 64
const MAX_MESSAGE_CHARS = 16 * 1024
const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error']

interface RateWindow { startedAt: number; count: number; dropped: number; timer: ReturnType<typeof setTimeout> | undefined }
const windows = new Map<string, RateWindow>()

/** 当前限流窗口；每满一秒重置计数。 */
function windowFor(pluginId: string): RateWindow {
  let window = windows.get(pluginId)
  if (!window) { window = { startedAt: Date.now(), count: 0, dropped: 0, timer: undefined }; windows.set(pluginId, window) }
  if (Date.now() - window.startedAt >= 1000) { window.startedAt = Date.now(); window.count = 0 }
  return window
}

/** 窗口结束后补一条「已丢弃 N 条」，让读日志的人知道这里被限流过。同一窗口只排一次。 */
function reportDroppedLater(pluginId: string): void {
  const window = windows.get(pluginId)
  if (!window || window.timer) return
  window.timer = setTimeout(() => {
    window.timer = undefined
    if (!window.dropped) return
    const dropped = window.dropped
    window.dropped = 0
    writeLog({ kind: 'plugin', level: 'warn', source: 'rate-limit', pluginId, message: `已丢弃 ${dropped} 条日志（超过每秒 ${RATE_PER_SECOND} 条）` })
  }, 1000)
  window.timer.unref?.()
}

/** 写入一条插件日志。级别非法时抛错，由调用方转成给插件的错误回执。 */
export function writePluginLog(pluginId: string, raw: unknown): void {
  const params = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const level = String(params.level ?? '')
  if (!(LEVELS as readonly string[]).includes(level)) throw new Error('Invalid log level')
  const source = String(params.source ?? '').slice(0, MAX_SOURCE_CHARS)
  const message = String(params.message ?? '').slice(0, MAX_MESSAGE_CHARS)
  const window = windowFor(pluginId)
  if (window.count >= RATE_PER_SECOND) { window.dropped++; reportDroppedLater(pluginId); return }
  window.count++
  writeLog({ kind: 'plugin', level: level as LogLevel, source, pluginId, message })
}
