// 插件管理只订阅安装状态。同一插件可以有多个任务，行内优先显示正在执行的任务。
import { useEffect, useState } from 'react'
import { t } from '@renderer/i18n'
import { notify } from '@renderer/features/notification/notifyService'
import { shellApi } from '@renderer/services/shellApi'
import { useShellStore } from '@renderer/stores/shellStore'
import type { InstallJobInfo } from '@shared/types/ipc/install'

export function usePluginInstallQueue() {
  const [queue, setQueue] = useState<ReadonlyMap<string, InstallJobInfo>>(() => new Map())
  const [pending, setPending] = useState(Boolean(shellApi.getInstallQueue))

  useEffect(() => {
    const jobs = new Map<string, InstallJobInfo>()
    const queuedIds = new Set<string>()
    const settling = new Map<string, InstallJobInfo>()
    let finishedDuringRead = shellApi.getInstallQueue ? new Set<string>() : null
    let rows = new Map<string, InstallJobInfo>()
    let timer: number | undefined
    let refreshing: Promise<void> | undefined

    function flush() {
      window.clearTimeout(timer)
      timer = undefined
      setQueue(rows)
    }

    function publish() {
      // 本地包在清单解析完成前没有插件标识，此时全量清理仍要等待。
      setPending(Boolean(finishedDuringRead || jobs.size || settling.size))
      const next = new Map<string, InstallJobInfo>()
      for (const job of jobs.values()) {
        if (!job.pluginId || next.get(job.pluginId)?.status === 'active') continue
        if (job.status === 'active' || !next.has(job.pluginId)) next.set(job.pluginId, job)
      }
      for (const [id, job] of settling) if (!next.has(id)) next.set(id, job)

      // 入队、开始和解锁即时生效。下载进度和紧随其后的重复快照合并显示。
      let changed = rows.size !== next.size
      let progressed = false
      for (const [id, job] of next) {
        const old = rows.get(id)
        if (!old || old.id !== job.id || old.status !== job.status) changed = true
        else if (old.progress !== job.progress || old.step !== job.step) progressed = true
      }
      rows = next
      if (changed) flush()
      else if (progressed) timer ??= window.setTimeout(flush, 100)
    }

    function replaceQueue(snapshot: { active: InstallJobInfo[]; waiting: InstallJobInfo[] }, ended?: Set<string>) {
      // 打开插件触发的自动安装只发进度和结果，队列快照只能移除它自己上次列出的任务。
      for (const id of queuedIds) jobs.delete(id)
      queuedIds.clear()
      for (const job of [...snapshot.active, ...snapshot.waiting]) {
        if (ended?.has(job.id) || (job.status !== 'active' && job.status !== 'queued')) continue
        queuedIds.add(job.id)
        const newer = ended && jobs.get(job.id)
        jobs.set(job.id, newer ? { ...job, ...newer, pluginId: newer.pluginId ?? job.pluginId } : job)
      }
      finishedDuringRead = null
      publish()
    }

    function refreshCatalog() {
      // 与主壳共享同一批目录读取。等待最新结果，避免旧请求提前释放新任务占用的行。
      const request = useShellStore.getState().refreshPlugins()
      if (request === refreshing) return
      refreshing = request
      const release = () => {
        if (refreshing !== request) return
        refreshing = undefined
        settling.clear()
        publish()
      }
      void request.then(release, () => {
        if (refreshing !== request) return
        // 目录服务不可用时保留手动重试入口。过期的操作仍会在宿主复核版本时被拒绝。
        release()
        notify.warn(t('settings.pluginData.refreshFailed'))
      })
    }

    const off = shellApi.onEvent(event => {
      if (event.type === 'install-queue') return replaceQueue(event)
      if (event.type !== 'install-progress' && event.type !== 'install-result') return
      const id = event.jobId
      const previous = jobs.get(id)
      const pluginId = event.pluginId ?? previous?.pluginId
      if (event.type === 'install-progress') {
        const { type, jobId, ...progress } = event
        jobs.set(id, { ...previous, ...progress, id, pluginId, status: 'active' })
      } else {
        finishedDuringRead?.add(id)
        jobs.delete(id)
        queuedIds.delete(id)
        if (pluginId && event.ok) {
          settling.set(pluginId, {
            id, pluginId, name: event.name, status: 'active',
            progress: 100, step: t('settings.pluginData.refreshing')
          })
          refreshCatalog()
        }
      }
      publish()
    })
    // 先订阅再补读。若已收到完整快照则丢弃迟到的回包，否则保留期间的进度和结束事件。
    void shellApi.getInstallQueue?.().then(snapshot => {
      if (finishedDuringRead) replaceQueue(snapshot, finishedDuringRead)
    }, () => {
      if (!finishedDuringRead) return
      finishedDuringRead = null
      publish()
    })

    return () => {
      finishedDuringRead = null
      refreshing = undefined
      off()
      window.clearTimeout(timer)
    }
  }, [])

  return { jobs: queue, pending }
}
