// 附件读取绑定当前 Quick 会话；关闭或上下文代次改变后，即使异步返回也不能再恢复旧缩略图。
import { useCallback, useRef, useState } from 'react'
import type { QuickImageContext, QuickInputContextRequest } from '@shared/types/quick'
import type { QuickThemeActionResult } from '@shared/types/quickTheme'
import { shellApi } from '@renderer/services/shellApi'

export function useQuickAttachmentContext(onChange: () => void, onError: (error: string) => void) {
  const [inputContext, setInputContext] = useState<QuickImageContext[]>([])
  const contextRef = useRef(inputContext)
  contextRef.current = inputContext
  const contextEpoch = useRef(0)
  const contextReadRevision = useRef(0)

  const applyContext = useCallback((items: QuickImageContext[] | undefined) => {
    const next = Array.isArray(items) ? items.slice(0, 12) : []
    if (next.length === contextRef.current.length && next.every((item, index) => item.id === contextRef.current[index].id)) return
    contextRef.current = next
    setInputContext(next)
    onChange()
  }, [onChange])
  const retireContext = useCallback(() => {
    contextEpoch.current++
    contextReadRevision.current++
  }, [])
  const resetContext = useCallback(() => {
    retireContext()
    applyContext([])
  }, [applyContext, retireContext])
  const refreshContext = useCallback(async (epoch = contextEpoch.current) => {
    const revision = ++contextReadRevision.current
    const result = await shellApi.quickInputContext?.({ operation: 'list' })
    if (epoch !== contextEpoch.current || revision !== contextReadRevision.current) return
    if (!result?.ok) throw new Error('Quick context unavailable')
    applyContext(result.items)
  }, [applyContext])
  const mutateContext = useCallback(async (request: QuickInputContextRequest): Promise<QuickThemeActionResult> => {
    const epoch = contextEpoch.current
    contextReadRevision.current++
    try {
      const result = await shellApi.quickInputContext?.(request)
      if (epoch !== contextEpoch.current) return { ok: false }
      if (!result?.ok) throw new Error('Quick context unavailable')
      // 粘贴与清空的回执可能乱序，重新读取宿主现值，避免较早的回执盖掉新缩略图。
      await refreshContext(epoch)
      return { ok: true }
    } catch {
      const error = request.operation === 'read-clipboard' ? '无法读取剪贴板内容。' : '无法移除粘贴内容，请重试。'
      if (epoch === contextEpoch.current) onError(error)
      return { ok: false, error }
    }
  }, [onError, refreshContext])
  const captureContext = useCallback(() => {
    const epoch = contextEpoch.current, revision = contextReadRevision.current
    return () => epoch === contextEpoch.current && revision === contextReadRevision.current
  }, [])

  return { inputContext, contextRef, applyContext, captureContext, retireContext, resetContext, refreshContext, mutateContext }
}
