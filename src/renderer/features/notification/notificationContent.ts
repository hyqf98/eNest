// 通知 HTML 在展示和复制前都走同一裁剪与净化入口，系统提示只取转换后的纯文本。
import { NOTIFICATION_BODY_LIMIT } from '@shared/notifications/notification'
import { safeRichText } from '@renderer/services/safeRichText'

const notificationContent = (source: string) => safeRichText(source.slice(0, NOTIFICATION_BODY_LIMIT), 1500)

export function sanitizeNotificationHtml(source: string): string {
  return notificationContent(source).innerHTML
}

export function notificationPlainText(body: string, format: 'text' | 'html' | 'markdown'): string {
  return format === 'html' ? notificationContent(body).textContent ?? '' : body
}
