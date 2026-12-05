/**
 * installQueue — 插件安装队列（并发上限 3）
 * 职责：接收来自拖拽 / IPC / 远程市场的安装请求，按 FIFO 调度；
 *       同时最多 3 个任务并行，其余进入等待列表；
 *       通过 shell:event 推送 install-progress / install-queue / install-result。
 * 为什么需要队列：同时拖入多个包时，无限并行会争抢磁盘 IO、
 *       让进度 UI 与日志顺序不可预期；上限 3 覆盖「多文件拖入」的常见峰值，
 *       又保证用户能同时关注到每条进度。
 * 被 shellHandlers（ShellInstallPlugin / ShellInstallMarketPlugin）调用；
 * 安装完成后仅重选该插件的已安装版本。
 * 关键依赖：PluginInstaller、PluginRegistry、marketClient（远程下载）、
 * logService、sendShellEvent。
 */
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import type { InstallJobInfo } from '@shared/types/ipc/install'
import { logError, logInfo } from '@main/logs/logService'
import { getAppPaths } from '@main/paths/pathsService'
import { beginPluginInstall, installFromZip, installPluginFromPath, type InstallOperation } from '@main/plugin/PluginInstaller'
import { downloadPluginPackage } from '@main/plugin/market/marketClient'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { refreshPluginBackgrounds } from '@main/plugin/pluginBackgroundRuntime'
import { sendShellEvent } from '@main/window/createShellWindow'

/** 并行安装上限：见文件头「为什么需要队列」 */
export const MAX_PARALLEL_INSTALLS = 3

interface InstallJob extends InstallJobInfo {
  /** Assigned at enqueue time; uninstall also supersedes jobs still waiting to start. */
  operation: InstallOperation
  /** 本地路径安装 */
  sourcePath?: string
  /** 远程 URL 安装 */
  sourceUrl?: string
  expectedSha256?: string | null
  expectedIdentity?: { id: string; version: string }
}

/** FIFO 等待 + 运行中任务；done/failed 会立刻出队（结果由安装面板保留）。 */
const queue: InstallJob[] = []
let activeCount = 0

function publicView(job: InstallJob): InstallJobInfo {
  return { id: job.id, name: job.name, progress: job.progress, status: job.status, step: job.step }
}

function emitQueue(): void {
  const active: InstallJobInfo[] = []
  const waiting: InstallJobInfo[] = []
  for (const job of queue) {
    if (job.status === 'active') active.push(publicView(job))
    else if (job.status === 'queued') waiting.push(publicView(job))
  }
  sendShellEvent({ type: 'install-queue', active, waiting })
}

function reportProgress(job: InstallJob, progress: number, step?: string): void {
  job.step = step ?? job.step
  job.progress = Math.max(0, Math.min(100, Math.round(progress)))
  sendShellEvent({
    type: 'install-progress',
    jobId: job.id,
    name: job.name,
    progress: job.progress,
    step
  })
  emitQueue()
}

/** 有空位则启动下一个 queued 任务；由 finally 与 enqueue 共同驱动 */
function pump(): void {
  while (activeCount < MAX_PARALLEL_INSTALLS) {
    const next = queue.find((j) => j.status === 'queued')
    if (!next) break
    void runJob(next)
  }
}

async function runLocalJob(job: InstallJob): Promise<{ manifest: { id: string; version: string; name: string } }> {
  const destRoot = getAppPaths().plugins
  const sourcePath = job.sourcePath!
  logInfo('install-queue', `start ${job.name} ← ${sourcePath}`)
  return installPluginFromPath(sourcePath, destRoot, (p, step) => {
    reportProgress(job, p, step)
  }, job.operation, (result) => pluginRegistry.publishInstalledBuild(result))
}

async function runRemoteJob(job: InstallJob): Promise<{ manifest: { id: string; version: string; name: string } }> {
  const destRoot = getAppPaths().plugins
  const url = job.sourceUrl!
  logInfo('install-queue', `start remote ${job.name} ← ${url}`)
  reportProgress(job, 2, '下载安装包')
  const pkg = await downloadPluginPackage(url, {
    pluginId: job.expectedIdentity?.id,
    expectedSha256: job.expectedSha256,
    fileName: job.expectedIdentity ? `${job.expectedIdentity.id}@${job.expectedIdentity.version}.enestplugin` : `${job.name}.enestplugin`,
    onProgress: (p) => {
      const pct = Math.round(p.percent * 0.7)
      reportProgress(job, Math.max(2, pct), p.total ? `下载中 ${pct}%` : '下载中…')
    }
  })
  try {
    reportProgress(job, 72, '解压安装')
    const result = await installFromZip(pkg.path, destRoot, (p, step) => {
      reportProgress(job, 72 + Math.round(p * 0.28), step)
    }, job.operation, (published) => pluginRegistry.publishInstalledBuild(published), job.expectedIdentity)
    return result
  } finally {
    await pkg.cleanup()
  }
}

async function runJob(job: InstallJob): Promise<void> {
  activeCount++
  job.status = 'active'
  reportProgress(job, 0, '开始安装')
  emitQueue()
  try {
    const result = job.sourceUrl ? await runRemoteJob(job) : await runLocalJob(job)
    // The installer has released its same-id lock; reconcile retained versions without scanning other plugins.
    await pluginRegistry.refreshInstalledPlugin(result.manifest.id)
    job.status = 'done'
    job.progress = 100
    logInfo(
      'install-queue',
      `done ${result.manifest.id}@${result.manifest.version}`
    )
    sendShellEvent({
      type: 'install-result',
      jobId: job.id,
      name: result.manifest.name,
      ok: true
    })
    sendShellEvent({ type: 'plugins-changed' })
    // 远程安装完成可能引入 clipboard.history 持有者，重算轮询
    refreshPluginBackgrounds()
  } catch (err) {
    job.status = 'failed'
    const message = (err as Error).message || String(err)
    logError('install-queue', `fail ${job.name}: ${message}`)
    sendShellEvent({
      type: 'install-result',
      jobId: job.id,
      name: job.name,
      ok: false,
      error: message
    })
  } finally {
    activeCount = Math.max(0, activeCount - 1)
    const idx = queue.indexOf(job)
    if (idx >= 0) queue.splice(idx, 1)
    emitQueue()
    pump()
  }
}

/**
 * 入队安装。sourcePath 为标准发布目录、.zip 或 .enestplugin 绝对路径。
 * 立即返回任务摘要；实际安装异步进行，进度经 shell:event 推送。
 */
export function enqueueInstall(sourcePath: string, onEnqueued?: (job: InstallJobInfo) => void): InstallJobInfo {
  const display =
    basename(sourcePath).replace(/\.(?:enestplugin|zip)$/i, '') || sourcePath
  const job: InstallJob = {
    operation: beginPluginInstall(),
    id: randomUUID(),
    name: display,
    progress: 0,
    status: 'queued',
    sourcePath
  }
  queue.push(job)
  onEnqueued?.(publicView(job))
  logInfo('install-queue', `enqueue ${job.name} ← ${sourcePath}`)
  pump()
  emitQueue()
  return publicView(job)
}

/**
 * 入队远程 URL 安装（市场资产）。
 * 下载 + 解压安装共用同一进度通道 install-progress。
 */
export function enqueueInstallFromUrl(
  url: string,
  opts: { name: string; sha256?: string | null; identity?: { id: string; version: string } }
): InstallJobInfo {
  const job: InstallJob = {
    operation: beginPluginInstall(),
    id: randomUUID(),
    name: opts.name || url.split('/').pop() || 'plugin',
    progress: 0,
    status: 'queued',
    sourceUrl: url,
    expectedSha256: opts.sha256 ?? null,
    expectedIdentity: opts.identity
  }
  queue.push(job)
  logInfo('install-queue', `enqueue remote ${job.name} ← ${url}`)
  pump()
  emitQueue()
  return publicView(job)
}

/** 当前队列快照（active / waiting），供 IPC 查询 */
export function getInstallQueueState(): {
  active: InstallJobInfo[]
  waiting: InstallJobInfo[]
} {
  return {
    active: queue.filter((j) => j.status === 'active').map(publicView),
    waiting: queue.filter((j) => j.status === 'queued').map(publicView)
  }
}
