/**
 * installQueue — 插件安装队列（并发上限 3）
 * 职责：接收来自拖拽 / IPC / 远程市场的安装请求，按 FIFO 调度；
 *       同时最多 3 个任务并行，其余进入等待列表；
 *       通过 shell:event 推送 install-progress / install-queue / install-result。
 * 为什么需要队列：同时拖入多个包时，无限并行会争抢磁盘 IO、
 *       让进度 UI 与日志顺序不可预期；上限 3 覆盖「多文件拖入」的常见峰值，
 *       又保证用户能同时关注到每条进度。
 * 仓库来源的任务要克隆、安装依赖并构建，占满 CPU、内存与磁盘的时间远长于解压一个包，
 *       因此单独限制为同一时刻 1 个，不与「多文件拖入」的 3 个并行名额抢资源。
 * 被 shellHandlers（ShellInstallPlugin / ShellInstallMarketPlugin）与首页安装入口调用；
 * 安装完成后仅重选该插件的已安装版本。
 * 关键依赖：PluginInstaller、PluginRegistry、marketClient（远程下载）、installSource（仓库来源）、
 * logService、sendShellEvent。
 */
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import type { InstallJobInfo, InstallPhase } from '@shared/types/ipc/install'
import { pluginErrorMessage } from '@shared/plugin/pluginErrorMessage'
import { logError, logInfo } from '@main/logs/logService'
import { getAppPaths } from '@main/paths/pathsService'
import { openDialogWithMemory } from '@main/settings/dialogMemory'
import { beginPluginInstall, installFromZip, installPluginFromPath, type InstallOperation, type InstallResult } from '@main/plugin/PluginInstaller'
import { parseInstallSource, runRepositoryInstall, type InstallSource, type InstallSourceKind } from '@main/plugin/installSource'
import { downloadPluginPackage, packageDownloadStep } from '@main/plugin/market/marketClient'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { refreshPluginBackgrounds } from '@main/plugin/pluginBackgroundRuntime'
import { getMainWindow, sendShellEvent } from '@main/window/createShellWindow'

/** 并行安装上限：见文件头「为什么需要队列」 */
export const MAX_PARALLEL_INSTALLS = 3
/** 仓库来源任务的并行上限：见文件头 */
const MAX_PARALLEL_REPOSITORY_INSTALLS = 1
/** 浮层展示的日志行数上限与单行长度上限；超出即丢弃最旧的行，避免长时间构建撑爆 IPC 载荷。 */
const MAX_LOG_LINES = 40
const MAX_LOG_LINE_LENGTH = 2048
const PACKAGE_EXTENSIONS = ['zip', 'enestplugin']

interface InstallJob extends InstallJobInfo {
  /** Assigned at enqueue time; uninstall also supersedes jobs still waiting to start. */
  operation: InstallOperation
  /** 本地路径安装 */
  sourcePath?: string
  /** 远程 URL 安装 */
  sourceUrl?: string
  expectedSha256?: string | null
  expectedIdentity?: { id: string; version: string }
  /** 仓库来源的解析结果；只有这类任务会克隆、安装依赖并构建 */
  repository?: Extract<InstallSource, { kind: 'repository' }>
  /** 仓库来源任务的取消句柄；拖入安装包的任务没有可取消的外部进程，不持有 */
  controller?: AbortController
  /** 安装完成后回填的插件 ID；本地来源入队时不知道是哪个插件。 */
  pluginId?: string
}

/** FIFO 等待 + 运行中任务；done/failed 会立刻出队（结果由安装面板保留）。 */
const queue: InstallJob[] = []
let activeCount = 0
let activeRepositoryCount = 0

function publicView(job: InstallJob): InstallJobInfo {
  const view: InstallJobInfo = { id: job.id, name: job.name, progress: job.progress, status: job.status, step: job.step }
  if (job.phase) view.phase = job.phase
  // 只有持有取消句柄的任务才对外声明可中止，浮层据此决定是否显示「取消」。
  if (job.controller) view.cancellable = true
  // 日志只在有内容时携带；没有日志的任务（拖入的安装包）保持与引入日志前完全相同的载荷。
  if (job.log?.length) view.log = job.log
  // 图标只在知道插件 ID 时补：本地来源在读完清单前不知道是哪个插件。
  const pluginId = job.expectedIdentity?.id ?? job.pluginId
  if (pluginId) {
    view.pluginId = pluginId
    const icon = pluginRegistry.get(pluginId)?.icon
    if (icon) view.icon = icon
  }
  return view
}

function emitQueue(addedJobId?: string): void {
  const active: InstallJobInfo[] = []
  const waiting: InstallJobInfo[] = []
  for (const job of queue) {
    if (job.status === 'active') active.push(publicView(job))
    else if (job.status === 'queued') waiting.push(publicView(job))
  }
  sendShellEvent({ type: 'install-queue', active, waiting, ...(addedJobId ? { addedJobId } : {}) })
}

function reportProgress(job: InstallJob, progress: number, step?: string, phase?: InstallPhase): void {
  job.step = step ?? job.step
  if (phase) job.phase = phase
  job.progress = Math.max(0, Math.min(100, Math.round(progress)))
  sendShellEvent({
    type: 'install-progress',
    jobId: job.id,
    pluginId: job.expectedIdentity?.id,
    name: job.name,
    progress: job.progress,
    step,
    ...(phase ? { phase } : {}),
    ...(job.controller ? { cancellable: true } : {}),
    ...(job.log?.length ? { log: [...job.log] } : {})
  })
  emitQueue()
}

/** 追加一行任务输出；只保留最近若干行，单行超长时截断。 */
function appendLog(job: InstallJob, level: 'info' | 'warn', line: string): void {
  const text = line.length > MAX_LOG_LINE_LENGTH ? `${line.slice(0, MAX_LOG_LINE_LENGTH)}…` : line
  const log = job.log ?? (job.log = [])
  log.push(level === 'warn' ? `! ${text}` : text)
  while (log.length > MAX_LOG_LINES) log.shift()
}

/** 有空位则启动下一个 queued 任务；由 finally 与 enqueue 共同驱动。仓库任务另设并行上限。 */
function pump(): void {
  while (activeCount < MAX_PARALLEL_INSTALLS) {
    const next = queue.find(j => j.status === 'queued' && (!j.repository || activeRepositoryCount < MAX_PARALLEL_REPOSITORY_INSTALLS))
    if (!next) break
    void runJob(next)
  }
}

async function runLocalJob(job: InstallJob): Promise<InstallResult> {
  const destRoot = getAppPaths().plugins
  const sourcePath = job.sourcePath!
  logInfo('install-queue', `start ${job.name} ← ${sourcePath}`)
  return installPluginFromPath(sourcePath, destRoot, (p, step) => {
    reportProgress(job, p, step)
  }, job.operation, (result) => pluginRegistry.publishInstalledBuild(result), { kind: 'local' })
}

/**
 * 仓库来源：克隆 → 安装依赖 → 构建 → 安装，全部在宿主自己的临时目录内完成。
 * 取消、退出与超时都经 signal 传达；清理与失败收尾由 installSource 负责。
 */
async function runRepositoryJob(job: InstallJob): Promise<InstallResult> {
  const repository = job.repository!
  logInfo('install-queue', `start repository ${job.name} ← ${repository.url}${repository.ref ? `#${repository.ref}` : ''}`)
  return runRepositoryInstall(repository, getAppPaths().plugins, {
    progress: (p, step) => reportProgress(job, p, step, repositoryPhase(p)),
    log: (level, line) => appendLog(job, level, line),
    signal: job.controller!.signal,
    operation: job.operation,
    onPublished: (result) => pluginRegistry.publishInstalledBuild(result)
  })
}

/** 由进度区间反推阶段，与 installSource 的区间划分一一对应。 */
function repositoryPhase(progress: number): InstallPhase {
  if (progress < 25) return 'clone'
  if (progress < 65) return 'dependencies'
  if (progress < 85) return 'build'
  return 'install'
}

async function runRemoteJob(job: InstallJob): Promise<InstallResult> {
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
      reportProgress(job, Math.max(2, pct), packageDownloadStep(p))
    }
  })
  try {
    reportProgress(job, 72, '解压安装')
    const result = await installFromZip(pkg.path, destRoot, (p, step) => {
      reportProgress(job, 72 + Math.round(p * 0.28), step)
    }, job.operation, (published) => pluginRegistry.publishInstalledBuild(published), job.expectedIdentity, { kind: 'market' })
    return result
  } finally {
    await pkg.cleanup()
  }
}

async function runJob(job: InstallJob): Promise<void> {
  activeCount++
  if (job.repository) activeRepositoryCount++
  job.status = 'active'
  reportProgress(job, 0, '开始安装')
  emitQueue()
  try {
    const result = job.repository ? await runRepositoryJob(job) : job.sourceUrl ? await runRemoteJob(job) : await runLocalJob(job)
    job.pluginId = result.manifest.id
    // 安装锁释放后重选本地版本，目标构建真正生效后才能报告市场任务成功。
    await pluginRegistry.refreshInstalledPlugin(job.pluginId)
    if (job.sourceUrl) pluginRegistry.requireActiveMarketBuild(result)
    job.status = 'done'
    job.progress = 100
    job.phase = undefined
    logInfo(
      'install-queue',
      `done ${result.manifest.id}@${result.manifest.version}`
    )
    // 结果事件带上图标：失败与已完成任务的卡片不会再收到队列快照，缺这一项就只剩空底框。
    const icon = pluginRegistry.get(result.manifest.id)?.icon
    sendShellEvent({
      type: 'install-result',
      jobId: job.id,
      name: result.manifest.name,
      ok: true,
      pluginId: result.manifest.id,
      ...(icon ? { icon } : {}),
      ...(job.log?.length ? { log: [...job.log] } : {})
    })
    sendShellEvent({ type: 'plugins-changed' })
    // 远程安装完成可能引入 clipboard.history 持有者，重算轮询
    refreshPluginBackgrounds()
  } catch (err) {
    job.status = 'failed'
    const message = err instanceof Error ? err.message : String(err)
    // 卡片给出处理办法，展开日志时仍能核对原始诊断。
    appendLog(job, 'warn', message)
    logError('install-queue', `fail ${job.name}: ${message}`)
    // 失败任务同样补图标：历史卡片按同一张脸显示，不能只有成功的有封面。
    const pluginId = job.pluginId ?? job.expectedIdentity?.id
    const icon = pluginId ? pluginRegistry.get(pluginId)?.icon : undefined
    sendShellEvent({
      type: 'install-result',
      jobId: job.id,
      name: job.name,
      ok: false,
      error: pluginErrorMessage(err, '安装失败，请在下载管理中查看日志。'),
      ...(pluginId ? { pluginId } : {}),
      ...(icon ? { icon } : {}),
      log: job.log ? [...job.log] : []
    })
    if (job.pluginId) sendShellEvent({ type: 'plugins-changed' })
  } finally {
    if (job.repository) activeRepositoryCount = Math.max(0, activeRepositoryCount - 1)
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
  // 多个窗口同时点更新时共用任务。版本不同的请求不能拿另一份安装包的成功回执。
  const identity = opts.identity
  if (identity) {
    const existing = queue.find(job => (job.status === 'queued' || job.status === 'active') && job.expectedIdentity?.id === identity.id)
    if (existing) {
      if (existing.expectedIdentity?.version !== identity.version || existing.expectedSha256 !== (opts.sha256 ?? null)) {
        throw new Error('这个插件正在安装其他版本，请等安装结束后重试。')
      }
      return publicView(existing)
    }
  }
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
  // 同批超过并发上限的任务尚未发出进度，首页也需要立即锁定对应的更新入口。
  if (job.status === 'queued') emitQueue(job.id)
  return publicView(job)
}

/**
 * 入队安装入口提交的来源。
 *
 * 信任边界：本地来源省略 source 时由宿主打开系统选择器，选中的目标即授权；
 * 调用方传入的路径字符串本身不构成授权，因此带 source 的本地路径只应来自宿主自己的选择器结果。
 * 选择器被取消或来源无法解析时返回 null，不产生任务。
 */
export async function enqueueInstallSource(
  kind: InstallSourceKind,
  source: string | undefined,
  onEnqueued?: (job: InstallJobInfo) => void
): Promise<InstallJobInfo | null> {
  let parsed: InstallSource | null
  try {
    parsed = parseInstallSource(kind, source)
    // 本地来源没有路径：由宿主打开选择器，选中目标才是授权来源。
    if (!parsed) parsed = await pickLocalSource(kind)
  } catch (error) {
    logError('install-queue', `reject install source: ${(error as Error).message}`)
    throw error
  }
  if (!parsed) return null
  const job: InstallJob = {
    operation: beginPluginInstall(),
    id: randomUUID(),
    name: parsed.kind === 'repository' ? parsed.label : basename(parsed.path).replace(/\.(?:enestplugin|zip)$/i, '') || parsed.path,
    progress: 0,
    status: 'queued',
    ...(parsed.kind === 'repository'
      ? { repository: parsed, controller: new AbortController() }
      : { sourcePath: parsed.path })
  }
  queue.push(job)
  onEnqueued?.(publicView(job))
  logInfo('install-queue', `enqueue ${job.name} ← ${parsed.kind === 'repository' ? parsed.url : parsed.path}`)
  pump()
  emitQueue()
  return publicView(job)
}

/** 宿主自己的系统选择器：文件夹或安装包。取消时返回 null，不产生任何任务。 */
async function pickLocalSource(kind: InstallSourceKind): Promise<InstallSource | null> {
  if (kind !== 'folder' && kind !== 'package') return null
  const options: Electron.OpenDialogOptions = kind === 'package'
    ? { properties: ['openFile'], filters: [{ name: '插件安装包', extensions: PACKAGE_EXTENSIONS }] }
    : { properties: ['openDirectory', 'createDirectory'] }
  const picked = await openInstallDialog(options)
  return picked ? { kind, path: picked } : null
}

async function openInstallDialog(options: Electron.OpenDialogOptions): Promise<string | null> {
  const win = getMainWindow()
  // 选择器挂到主窗上：既保证它出现在安装入口所在的窗口之上，也让用户取消时有明确的返回焦点。
  const picked = await openDialogWithMemory(options, win && !win.isDestroyed() ? win as never : undefined)
  return picked[0] ?? null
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

/**
 * 中止一个进行中或排队中的任务。
 * 只影响宿主尚未提交的安装：正在运行的克隆、依赖安装与构建进程被整树终止；
 * 已经落盘的安装不会被撤销，取消不代表已撤销业务副作用。
 * 返回 false 表示任务不存在或已结束。
 */
export function cancelInstallJob(jobId: string): boolean {
  const job = queue.find(j => j.id === jobId && (j.status === 'queued' || j.status === 'active'))
  if (!job) return false
  job.controller?.abort()
  // 排队中的任务尚未启动，没有 runJob 的 finally 替它收尾，这里直接出队并发布结果。
  if (job.status === 'queued') {
    const idx = queue.indexOf(job)
    if (idx >= 0) queue.splice(idx, 1)
    job.status = 'failed'
    logInfo('install-queue', `cancel queued ${job.name}`)
    sendShellEvent({ type: 'install-result', jobId: job.id, pluginId: job.expectedIdentity?.id, name: job.name, ok: false, error: '已取消安装' })
    emitQueue()
    pump()
  }
  return true
}

/** 应用退出：中止全部在途仓库任务并结束其子进程；拖入安装包的任务由安装器自己的工作线程回收。 */
export function disposeInstallSources(): void {
  for (const job of queue) job.controller?.abort()
}
