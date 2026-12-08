// 统一关联类型、状态文案与输入归一；这些展示转换不改变宿主的映射和权限规则。
import { OPEN_WITH_EXT_RE, OPEN_WITH_SCHEME_RE, RESERVED_OPEN_WITH_SCHEMES, type OpenWithRow } from '@shared/types/openWith'

export type OpenWithProvider = OpenWithRow['providers'][number]
export type OpenWithKind = 'ext' | 'scheme'

export const copy = 'settings.openWith.'

/**
 * 常见文件类型：即使没有插件声明也列在候选里，让用户知道可以填哪些。
 * 选中后若没有插件声明，草稿行会提示「没有插件声明该类型」，而不是静默失败。
 * 顺序按使用频率排，靠前的更容易被看到。
 */
export const COMMON_FILE_TYPES = [
  'md', 'txt', 'json', 'pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg',
  'csv', 'html', 'xml', 'yaml', 'yml', 'sql', 'log', 'zip', 'mp4', 'mp3',
] as const

/** 保存结果：失败原因留在草稿行内展示，不走全局通知 */
export interface SaveOutcome {
  ok: boolean
  error?: string
}

export const statusLabel = (row: OpenWithRow, t: (k: string) => string): string => {
  switch (row.status) {
    case 'default': return t(copy + 'status.default')
    case 'candidate': return t(copy + 'status.candidate')
    case 'unregistered': return t(copy + 'status.unregistered')
    default: return t(copy + 'status.unknown')
  }
}

export const statusTone = (row: OpenWithRow): 'ok' | 'warn' | 'muted' => {
  if (row.status === 'default') return 'ok'
  if (row.status === 'unregistered') return 'muted'
  return 'warn'
}

export const formatType = (kind: OpenWithKind, value: string): string =>
  kind === 'ext' ? `.${value}` : `${value}://`

export const pluginGlyph = (provider: OpenWithProvider): string =>
  provider.glyph ?? Array.from(provider.pluginName)[0] ?? '?'

/** 归一化用户输入：扩展名去点、协议名去 `://`，统一小写 */
export function normalizeTypeValue(kind: OpenWithKind, raw: string): string {
  const value = raw.trim().toLowerCase()
  return kind === 'ext' ? value.replace(/^\.+/, '') : value.replace(/:\/\/$/, '')
}

/** 批量输入的稳定展示形式：去重后以「, 」连接（失焦回显用） */
export function joinParts(parts: string[]): string {
  return Array.from(new Set(parts)).join(', ')
}

export function shapeErrorOf(kind: OpenWithKind, value: string, t: (k: string, v?: Record<string, string>) => string): string | null {
  if (!value) return null
  if (kind === 'ext') {
    return OPEN_WITH_EXT_RE.test(value) ? null : t(copy + 'shapeExt')
  }
  if ((RESERVED_OPEN_WITH_SCHEMES as readonly string[]).includes(value)) {
    return t(copy + 'shapeReserved', { value })
  }
  return OPEN_WITH_SCHEME_RE.test(value) ? null : t(copy + 'shapeScheme')
}
