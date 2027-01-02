// 插件管理复用主壳的已安装目录和安装队列。磁盘统计独立读取，失败时仍可管理插件。
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useI18n } from '@renderer/hooks/useI18n'
import { confirmAction } from '@renderer/features/modal/confirmAction'
import { notify } from '@renderer/features/notification/notifyService'
import { isMockShell, shellApi } from '@renderer/services/shellApi'
import { useShellStore } from '@renderer/stores/shellStore'
import { formatBytes } from '@shared/format/bytes'
import { pluginErrorMessage } from '@shared/plugin/pluginErrorMessage'
import type { PluginDataUsage, PluginDataUsageItem } from '@shared/types/appData'
import type { PluginSummary } from '@shared/types/plugin/market'
import { usePluginInstallQueue } from './usePluginInstallQueue'

type Operation = { type: 'export' | 'clear' | 'orphans' | 'update' | 'uninstall'; pluginId?: string }

/** 插件包也计入总占用，清理和导出时只计算插件自己的数据。 */
export function dataBytes(item: PluginDataUsageItem) {
  return Math.max(0, item.total - item.packageBytes)
}

export function hasUpgrade(plugin: PluginSummary) {
  return plugin.installed && !plugin.dev && Boolean(plugin.latestVersion) && plugin.latestVersion !== plugin.version
}

function usePluginUsage(paused: boolean) {
  const [usage, setUsage] = useState<PluginDataUsage>()
  const [loading, setLoading] = useState(!isMockShell)
  const [error, setReadError] = useState('')
  const [revision, refresh] = useReducer((value: number) => value + 1, 0)
  const pendingScan = useRef(false)
  const { t } = useI18n()

  const invalidate = useCallback(() => {
    pendingScan.current = false
    setLoading(true)
    refresh()
  }, [])

  // 安装和清理会连续改变目录，只合并这些通知。用户主动刷新、清理完成仍可立即更新占用。
  useEffect(() => {
    if (!paused && pendingScan.current) invalidate()
    return shellApi.onEvent(event => {
      if (event.type === 'plugins-changed') {
        if (paused) pendingScan.current = true
        else invalidate()
      }
      if (event.type === 'settings-changed' && event.generalKeys.includes('dataRoot')) {
        setUsage(undefined)
        invalidate()
      }
    })
  }, [paused, invalidate])

  useEffect(() => {
    const read = shellApi.getPluginDataUsage
    if (isMockShell || !read) return
    let current = true
    const timer = window.setTimeout(async () => {
      try {
        const next = await read()
        if (!current) return
        setUsage(next)
        setReadError('')
      } catch (reason) {
        if (current) setReadError(pluginErrorMessage(reason, t('settings.pluginData.usageFailed')))
      } finally {
        if (current) setLoading(false)
      }
    }, revision ? 180 : 0)
    return () => { current = false; window.clearTimeout(timer) }
  }, [revision, t])

  return { usage, loading, error, invalidate }
}

export function usePluginManagement() {
  const { t, locale } = useI18n()
  const plugins = useShellStore(state => state.plugins)
  const installed = useMemo(() => plugins.filter(plugin => plugin.installed), [plugins])
  const { jobs, pending } = usePluginInstallQueue()
  const [operation, setOperation] = useState<Operation | null>(null)
  const [actionError, setActionError] = useState('')
  const [checking, setChecking] = useState(true)
  const [marketMessage, setMarketMessage] = useState('')
  const locked = useRef(false)
  const catalogRequest = useRef(0)
  const storage = usePluginUsage(pending || operation?.type === 'clear' || operation?.type === 'uninstall')
  const size = (bytes: number) => formatBytes(bytes, locale)
  const nameOf = (id: string) => installed.find(plugin => plugin.id === id)?.name || id
  const items = storage.usage?.plugins ?? []
  const orphans = storage.usage?.orphans ?? []
  const orphanBytes = orphans.reduce((total, item) => total + item.bytes, 0)

  const checkUpdates = useCallback(async (manual = true) => {
    const revision = ++catalogRequest.current
    setChecking(true)
    if (manual) {
      setActionError('')
      storage.invalidate()
    }
    try {
      // 市场内容相同时没有变更通知，仍需读取当前实际安装版本。
      const market = await shellApi.getMarketStatus(manual)
      await useShellStore.getState().refreshPlugins()
      if (revision !== catalogRequest.current) return
      setMarketMessage(market.state === 'offline' ? t(market.catalogCount ? 'market.showingCache' : 'market.loadFailed') : '')
      if (manual && market.state === 'ready') {
        const count = useShellStore.getState().plugins.filter(hasUpgrade).length
        notify.info(count ? t('settings.pluginData.upgradeCount', { count }) : t('settings.pluginData.noUpdates'))
      }
    } catch (reason) {
      if (revision === catalogRequest.current) setMarketMessage(pluginErrorMessage(reason, t('market.loadFailed')))
    } finally {
      if (revision === catalogRequest.current) setChecking(false)
    }
  }, [storage.invalidate, t])

  useEffect(() => {
    void checkUpdates(false)
    return () => { catalogRequest.current++ }
  }, [checkUpdates])

  // 只锁定正在确认或提交的操作。下载开始后交给队列逐行锁定，其余插件仍能操作。
  const run = async (next: Operation, action: () => Promise<void>) => {
    if (locked.current) return
    locked.current = true
    setOperation(next)
    setActionError('')
    try {
      await action()
    } catch (reason) {
      setActionError(pluginErrorMessage(reason, t('settings.pluginData.actionFailed')))
    } finally {
      locked.current = false
      setOperation(null)
    }
  }

  const upgrade = (targets: PluginSummary[]) => run({ type: 'update', pluginId: targets.length === 1 ? targets[0].id : undefined }, async () => {
    const install = shellApi.installMarketPlugin
    if (!install || !targets.length) return
    const single = targets.length === 1
    const first = targets[0]
    const repair = single && first.broken && first.version === first.latestVersion
    const names = targets.slice(0, 5).map(plugin => plugin.name.slice(0, 60)).join(locale === 'en-US' ? ', ' : '、') + (targets.length > 5 ? '…' : '')
    const title = repair ? t('settings.pluginData.repair') : single ? t('settings.pluginData.upgrade') : t('settings.pluginData.batchConfirm', { count: targets.length })
    const message = repair ? t('settings.pluginData.repairMessage', { name: names, version: first.version })
      : t('settings.pluginData.upgradeMessage', { names: single ? `${names}  ${first.version} → ${first.latestVersion}` : names })
    if (!await confirmAction({ title, message, confirmLabel: repair ? title : t('settings.pluginData.upgrade') })) return

    // 这里的回执只代表已入队。下载、校验、重载由同一安装队列管理，每项独立结算。
    const results = await Promise.allSettled(targets.map(async plugin => {
      if (!plugin.latestVersion) throw new Error(t('settings.pluginData.noUpdates'))
      const result = await install(plugin.id, {
        force: true, expected: { installedVersion: plugin.version, targetVersion: plugin.latestVersion }
      })
      if (!result.ok || result.mode !== 'remote' || !result.jobId) throw new Error(result.error || t('settings.pluginData.queueFailed'))
    }))
    const failures = results.flatMap((result, index) => result.status === 'rejected'
      ? [{ name: targets[index].name, reason: result.reason }] : [])
    if (failures.length) {
      const failure = failures[0]
      setActionError(t('settings.pluginData.upgradePartial', {
        count: failures.length, name: failure.name, error: pluginErrorMessage(failure.reason, t('settings.pluginData.queueFailed'))
      }))
      await useShellStore.getState().refreshPlugins()
    }
  })

  const uninstall = (plugin: PluginSummary) => run({ type: 'uninstall', pluginId: plugin.id }, async () => {
    const name = plugin.name || plugin.id
    if (plugin.dev) {
      const title = t('devConsole.remove')
      if (!await confirmAction({ title, message: t('devConsole.removeConfirm', { name }), confirmLabel: title })) return
      await useShellStore.getState().removeDevPlugin(plugin.id)
      return
    }
    if (!shellApi.uninstallPlugin || !await confirmAction({
      title: t('settings.pluginData.uninstallConfirm', { name: name.slice(0, 80) }),
      message: t('settings.pluginData.uninstallMessage'), confirmLabel: t('plugin.uninstall'), danger: true
    })) return
    try {
      await shellApi.uninstallPlugin(plugin.id, plugin.version)
    } finally {
      await useShellStore.getState().refreshPlugins()
    }
  })

  const exportData = (item?: PluginDataUsageItem) => run({ type: 'export', pluginId: item?.pluginId }, async () => {
    if (!shellApi.exportPluginData) return
    const ids = item ? [item.pluginId] : items.filter(row => dataBytes(row) > 0).map(row => row.pluginId)
    if (!ids.length) return
    const result = await shellApi.exportPluginData(ids)
    if (result.cancelled) return
    const failed = Object.values(result.failed)
    const reason = pluginErrorMessage(failed[0], t('settings.pluginData.actionFailed'))
    if (!result.exported.length) {
      notify.error(t('settings.pluginData.exportFailed', { error: reason }))
      return
    }
    notify.success(t('settings.pluginData.exportDone', { count: result.exported.length, path: result.archivePath ?? '' }))
    if (failed.length) notify.warn(t('settings.pluginData.exportPartial', { count: failed.length, reason }))
  })

  const clearData = (item?: PluginDataUsageItem) => run({ type: 'clear', pluginId: item?.pluginId }, async () => {
    if (!shellApi.clearPluginData || !storage.usage) return
    const name = item ? nameOf(item.pluginId) : ''
    const confirmed = await confirmAction({
      title: item ? t('settings.pluginData.clearOneConfirm', { name: name.slice(0, 80) }) : t('settings.pluginData.clearAllConfirm'),
      message: item ? t('settings.pluginData.clearOneConfirmMessage', { size: size(dataBytes(item)) })
        : t('settings.pluginData.clearAllConfirmMessage', { count: items.length }),
      confirmLabel: t(item ? 'settings.pluginData.clearOne' : 'settings.pluginData.clearAll'), danger: true
    })
    if (!confirmed) return
    const result = await shellApi.clearPluginData(item?.pluginId, storage.usage.revision).finally(storage.invalidate)
    const failed = Object.entries(result.failed)
    if (result.cleared) notify.success(t(item ? 'settings.pluginData.clearDoneOne' : 'settings.pluginData.clearDone', {
      name, count: result.cleared, size: size(result.releasedBytes)
    }))
    if (failed.length) {
      const [id, reason] = failed[0]
      const error = pluginErrorMessage(reason, t('settings.pluginData.actionFailed'))
      if (item) notify.error(t('settings.pluginData.clearFailed', { error }))
      else notify.warn(t('settings.pluginData.clearPartial', { failed: failed.length, name: nameOf(id), error }))
    }
  })

  const clearOrphans = () => run({ type: 'orphans' }, async () => {
    if (!shellApi.clearOrphanData || !storage.usage || !await confirmAction({
      title: t('settings.pluginData.clearOrphansConfirm'),
      message: t('settings.pluginData.clearOrphansConfirmMessage', { count: orphans.length, size: size(orphanBytes) }),
      confirmLabel: t('settings.pluginData.clearOrphans'), danger: true
    })) return
    const result = await shellApi.clearOrphanData(storage.usage.revision).finally(storage.invalidate)
    if (result.ok) notify.success(t('settings.pluginData.orphansCleared', { count: result.removed }))
    else notify.error(t('settings.pluginData.clearFailed', { error: pluginErrorMessage(result.failed[0]) }))
  })

  return {
    installed, jobs, pending, storage, operation, checking, actionError, marketMessage, orphans, orphanBytes,
    checkUpdates, upgrade, uninstall, exportData, clearData, clearOrphans
  }
}
