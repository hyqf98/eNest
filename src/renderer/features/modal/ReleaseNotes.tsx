// 发布说明的 HTML 经过共享净化器，其他内容进入 Markdown 呈现，均不直接挂载原始节点。
import { useMemo, type ReactNode } from 'react'
import { safeRichText } from '@renderer/services/safeRichText'
import { MarkdownView } from '@renderer/components/MarkdownView'

const HTML_NOTES = /^(?:<!--[\s\S]*?-->\s*)*<(?:p|br|h[1-6]|ul|ol|li|div|a|strong|em|pre|code|blockquote|table|details|section)\b/i

/** 空说明或净化后无正文时返回空值，由所在页面决定是否显示整个详情区。 */
export function useReleaseNotes(source?: string) {
  return useMemo(() => {
    const notes = source?.slice(0, 256 * 1024).trim()
    if (!notes) return null
    if (!HTML_NOTES.test(notes)) return <MarkdownView source={notes} />
    const safe = safeRichText(notes, 12000)
    return safe.textContent?.trim()
      ? <div className="markdown-body release-notes-html" dangerouslySetInnerHTML={{ __html: safe.innerHTML }} /> : null
  }, [source])
}

export function ReleaseNotes({ source, fallback }: { source?: string; fallback: ReactNode }) {
  const content = useReleaseNotes(source)
  return <>{content ?? fallback}</>
}
