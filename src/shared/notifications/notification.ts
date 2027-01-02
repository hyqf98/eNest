import type { NotificationItem, PluginToastOptions } from '@shared/types/notification'
import { pluginErrorMessage } from '@shared/plugin/pluginErrorMessage'

export const NOTIFICATION_TITLE_LIMIT = 120
export const NOTIFICATION_BODY_LIMIT = 16000
export const NOTIFICATION_QUEUE_LIMIT = 8

/** 插件也可以只发标题。保留可读的业务标题，把单独的技术异常放进能换行的正文。 */
export function pluginErrorText(title: string, body: string, source?: string): { title: string; body: string } {
  if (!body.trim()) {
    const message = pluginErrorMessage(title)
    return message === title ? { title, body } : { title: '', body: message }
  }
  return {
    title: title && title !== source ? pluginErrorMessage(title, '操作失败') : title,
    body: pluginErrorMessage(body)
  }
}

/** 仅规范化传输字段与显示预算，富文本仍须在渲染边界清理。 */
export function normalizeNotification(raw: unknown): Omit<NotificationItem, 'id' | 'source'> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid notification')
  const input = raw as PluginToastOptions
  const title = input.title ?? ''
  const body = input.body ?? input.message ?? ''
  if (typeof title !== 'string' || typeof body !== 'string') throw new Error('notification title and body must be strings')
  if (!title.trim() && !body.trim()) throw new Error('toast message required')
  if (title.length > NOTIFICATION_TITLE_LIMIT || body.length > NOTIFICATION_BODY_LIMIT) throw new Error('notification content too long')
  const format = input.format ?? 'text'
  const position = input.position ?? 'bottom-right'
  const level = input.level ?? (['info', 'success', 'warn', 'error'].includes(input.type ?? '') ? input.type! : 'info')
  // 旧的 system:true 与新的 channel 等价；两者都给时以显式 channel 为准，避免旧字段悄悄改写新语义。
  const channel = input.channel ?? (input.system === true ? 'system' : 'in-app')
  if (!['text', 'html', 'markdown'].includes(format)) throw new Error('invalid notification format')
  if (!['top', 'center', 'bottom-right'].includes(position)) throw new Error('invalid notification position')
  if (!['info', 'success', 'warn', 'error'].includes(level)) throw new Error('invalid notification level')
  if (channel !== 'in-app' && channel !== 'system') throw new Error('invalid notification channel')
  const duration = input.duration ?? (body.length > 500 ? 0 : format === 'text' ? 3000 : 5000)
  if (typeof duration !== 'number' || !Number.isFinite(duration) || (duration !== 0 && (duration < 1500 || duration > 60000))) {
    throw new Error('notification duration must be 0 or 1500–60000 ms')
  }
  return { title: title.trim(), body, format, position, level, duration, channel }
}

/**
 * 系统通知只吃纯文本：主进程没有渲染层的 DOM 净化器，这里用保守的标签剥离。
 * 富文本的完整净化仍在渲染边界做（`sanitizeNotificationHtml`），两条路径不互相替代。
 */
export function systemNotificationText(body: string, format: 'text' | 'html' | 'markdown'): string {
  if (format === 'text') return body
  return body
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/&amp;/gi, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
    .slice(0, 500)
}

/** 只接受绝对网页或邮件链接，不允许凭据、控制字符或自定义协议。 */
export function safeNotificationLink(raw: string): string | undefined {  if (/[\u0000-\u0020\u007f]/.test(raw) || !/^(https?:\/\/|mailto:)/i.test(raw)) return undefined
  try {
    const url = new URL(raw)
    if (url.username || url.password || !['https:', 'http:', 'mailto:'].includes(url.protocol)) return undefined
    return url.href
  } catch { return undefined }
}
