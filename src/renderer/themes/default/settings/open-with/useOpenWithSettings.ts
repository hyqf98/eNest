// 负责关联草稿与宿主列表的同步、提交和刷新；旧媒体类型和扩展名依统一模型校验。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OpenWithActionResult, OpenWithEntryRow, OpenWithKey, OpenWithListResult, OpenWithRow } from '@shared/types/openWith'
import type { useI18n } from '@renderer/hooks/useI18n'
import { notify } from '@renderer/features/notification/notifyService'
import { shellApi } from '@renderer/services/shellApi'
import { copy, type SaveOutcome } from './openWithModel'

export function useOpenWithSettings(t: ReturnType<typeof useI18n>['t']) {
  const [data, setData] = useState<OpenWithListResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  /** 会话内的关联勾选：候选集合由插件声明决定，这里只影响展示，不落库 */
  const [assoc, setAssoc] = useState<Record<string, string[]>>({})
  const [drafts, setDrafts] = useState<number[]>([])
  const draftSeq = useRef(0)

  const refresh = useCallback(async (key?: OpenWithKey): Promise<OpenWithListResult | null> => {
    if (!shellApi.getOpenWithList) {
      setError(t(copy + 'unavailable'))
      setLoading(false)
      return null
    }
    try {
      const list = await shellApi.getOpenWithList(key)
      setData(list)
      setError(null)
      return list
    } catch (err) {
      setError(err instanceof Error ? err.message : t(copy + 'readFailed'))
      return null
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void refresh()
    const off = shellApi.onEvent?.(payload => {
      if (payload.type === 'contributions-changed' && payload.slot === 'open-with') void refresh()
      if (payload.type === 'plugins-changed') void refresh()
    })
    return () => off?.()
  }, [refresh])

  const mappedRows = useMemo(() => (data?.rows ?? []).filter(row => !!row.routedPluginId), [data])
  const routedKeys = useMemo(() => new Set(mappedRows.map(row => row.key as string)), [mappedRows])

  /** 勾选默认取全部已启用声明者；勾选只作用于当前会话，落库始终是默认路由 */
  const selectedFor = useCallback((row: OpenWithRow): string[] =>
    assoc[row.key] ?? row.providers.filter(provider => provider.enabled).map(provider => provider.pluginId),
  [assoc])

  const toggleProvider = useCallback((row: OpenWithRow, pluginId: string) => {
    setAssoc(prev => {
      const current = prev[row.key] ?? row.providers.filter(p => p.enabled).map(p => p.pluginId)
      const next = current.includes(pluginId)
        ? current.filter(id => id !== pluginId)
        : [...current, pluginId]
      if (!next.length) return prev
      return { ...prev, [row.key]: next }
    })
  }, [])

  /**
   * 写默认路由：route 只落库；系统默认申请走 setOpenWithDefault（开发态或受限
   * 平台注册会返回失败），失败不回滚内部路由——用户在 eNest 内的选择依然生效。
   */
  const applyDefault = useCallback(async (
    key: OpenWithKey,
    pluginId: string
  ): Promise<{ ok: boolean; error?: string; hint?: string }> => {
    if (!shellApi.routeOpenWith) return { ok: false, error: t(copy + 'unavailable') }
    let result: OpenWithActionResult | undefined
    try {
      result = await shellApi.routeOpenWith(key, pluginId)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : t(copy + 'routeFailed') }
    }
    if (!result?.ok) return { ok: false, error: result?.error ?? t(copy + 'routeFailed') }
    // 路由已保存；顺手尝试系统默认申请（失败静默——那是可选增强，不阻塞关联）
    const system = await shellApi.setOpenWithDefault?.(key, pluginId).catch(() => undefined)
    await refresh()
    return { ok: true, hint: system && !system.ok ? undefined : system?.hint }
  }, [refresh, t])

  /** 设为默认同时确保该插件在关联集合里（默认必须是被关联的一个） */
  const setDefault = useCallback(async (row: OpenWithRow, pluginId: string, pluginName: string) => {
    if (busyKey) return
    setAssoc(prev => {
      const current = prev[row.key] ?? row.providers.filter(p => p.enabled).map(p => p.pluginId)
      return current.includes(pluginId) ? prev : { ...prev, [row.key]: [...current, pluginId] }
    })
    setBusyKey(row.key)
    try {
      const outcome = await applyDefault(row.key, pluginId)
      if (!outcome.ok) notify.error(outcome.error ?? t(copy + 'routeFailed'))
      else if (outcome.hint) notify.info(outcome.hint)
      else notify.success(t(copy + 'switchedTo', { name: pluginName }))
    } finally {
      setBusyKey(null)
    }
  }, [applyDefault, busyKey, t])

  const removeMapping = useCallback(async (key: OpenWithKey, label: string) => {
    if (busyKey || !shellApi.clearOpenWithDefault) return
    setBusyKey(key)
    try {
      const result = await shellApi.clearOpenWithDefault(key)
      if (!result.ok) notify.error(result.error ?? t(copy + 'removeFailed'))
      else notify.success(t(copy + 'removedFor', { type: label }))
      await refresh()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t(copy + 'removeFailed'))
    } finally {
      setBusyKey(null)
    }
  }, [busyKey, refresh, t])

  const openSystemSettings = useCallback(async () => {
    try { await shellApi.openOpenWithSystemSettings?.() } catch { /* 引导失败不打断 */ }
  }, [])

  const addDraft = useCallback(() => {
    draftSeq.current += 1
    setDrafts(prev => [...prev, draftSeq.current])
  }, [])

  const closeDraft = useCallback((id: number) => {
    setDrafts(prev => prev.filter(draft => draft !== id))
  }, [])

  const saveDraft = useCallback(async (
    draftId: number,
    key: OpenWithKey,
    pluginId: string
  ): Promise<SaveOutcome> => {
    if (busyKey) return { ok: false, error: t(copy + 'busy') }
    setBusyKey(key)
    try {
      const outcome = await applyDefault(key, pluginId)
      if (!outcome.ok) return { ok: false, error: outcome.error }
      if (outcome.hint) notify.info(outcome.hint)
      else notify.success(t(copy + 'addedDefault'))
      closeDraft(draftId)
      return { ok: true }
    } finally {
      setBusyKey(null)
    }
  }, [applyDefault, busyKey, closeDraft, t])

  /**
   * 声明项开关：先乐观更新再落库，失败回滚。关闭只影响 eNest 内候选，不发系统默认请求。
   * busyKey 复用为 `${pluginId}/${entryId}`，与映射行的 key（ext:/scheme:）不会冲突。
   */
  const toggleEntry = useCallback(async (entry: OpenWithEntryRow, enabled: boolean) => {
    const id = `${entry.pluginId}/${entry.entryId}`
    if (busyKey) return
    if (!shellApi.setOpenWithEnabled) {
      notify.error(t(copy + 'unavailable'))
      return
    }
    const previous = data
    setData(current => current && {
      ...current,
      entries: (current.entries ?? []).map(item => item.pluginId === entry.pluginId && item.entryId === entry.entryId ? { ...item, enabled } : item)
    })
    setBusyKey(id)
    try {
      const result = await shellApi.setOpenWithEnabled(entry.pluginId, entry.entryId, enabled)
      if (!result?.ok) throw new Error(result?.error ?? t(copy + 'entryToggleFailed'))
      await refresh()
    } catch (err) {
      if (previous) setData(previous)
      notify.error(err instanceof Error ? err.message : t(copy + 'entryToggleFailed'))
    } finally {
      setBusyKey(null)
    }
  }, [busyKey, data, refresh, t])

  return { data, loading, error, busyKey, drafts, mappedRows, routedKeys, refresh, selectedFor, toggleProvider,
    setDefault, removeMapping, openSystemSettings, addDraft, closeDraft, saveDraft, toggleEntry }
}
