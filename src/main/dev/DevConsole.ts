/** 编排开发插件的源码登记、恢复和运行准备；登记与安装独立，实际打开时才准备运行入口。 */
import { access } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { openDialogWithMemory } from '@main/settings/dialogMemory'
import { resolveLocalUserPath } from '@main/paths/userPath'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { withInstallLock } from '@main/plugin/PluginInstaller'
import type { DevDebugStartResult, DevPluginLoadOptions } from '@shared/types/plugin/development'
import type { PluginSummary } from '@shared/types/plugin/market'
import { resolvePluginUi } from '@shared/types/plugin/presentation'
import { pluginCategoryColor } from '@shared/plugin/marketPresentation'
import { logInfo, logWarn } from '@main/logs/logService'
import { dropDevPluginRecord, lastDevPluginParentDir, readDevPluginRecords, upsertDevPluginRecord } from './devPluginsStore'
import { devRegistrationEntry, inspectDevPluginEntry, type InspectedDevSource, type ResolvedDevEntry } from './devPluginEntry'
import type { DevLockfileCache } from './devCommandResolver'
import { forgetDevServer, stopDevServerAndWait, type DevServerEnsureOptions } from './devServerManager'
import { cancelDevPluginPreparation, forgetDevPluginSource, getDevPluginSource, isDevPluginSourceCurrent,
  prepareRegisteredDevPlugin, registerDevPluginSource } from './devPluginRuntime'
import { sendShellEvent } from '@main/window/createShellWindow'
import { startDevRegistrationWatch, stopDevRegistrationWatch, stopDevWatch } from './devPluginWatcher'

/** 自动拉起开发服务是默认开发体验；显式 url 覆盖时不影响其语义。 */
const DEFAULT_DEV_OPTIONS: DevPluginLoadOptions = { autoStartServer: true }
let changeRevision = 0
const devChanges = new Map<string, number>()

/** Retire the previous in-flight sequence and release both watchers for this id. */
function beginDevChange(id: string, revision = ++changeRevision): () => boolean {
  devChanges.set(id, revision)
  cancelDevPluginPreparation(id)
  stopDevRegistrationWatch(id)
  stopDevWatch(id)
  return () => devChanges.get(id) === revision
}

function watchRegistration(summary: PluginSummary, outputPath: string): void {
  if (summary.sourcePath) startDevRegistrationWatch(summary.id, summary.sourcePath, outputPath)
  else stopDevRegistrationWatch(summary.id)
}

async function publishDevSource(id: string, isCurrent: () => boolean): Promise<void> {
  await pluginRegistry.waitForThemeContributions(id)
  if (!isCurrent()) return
  const { appearanceService } = await import('@main/theme/appearanceService')
  if (!isCurrent()) return
  appearanceService.invalidate()
  const { homeSurfaceManager } = await import('@main/home/HomeSurfaceManager')
  if (!isCurrent()) return
  await homeSurfaceManager.reloadDevSource(id)
}

function describeDevPlugin(sourcePath: string, entry: ResolvedDevEntry) {
  const { rootPath, manifest, devUrl, devSource, devKind, plan, outputPath } = entry
  const category = manifest.category ?? '开发'
  const summary: PluginSummary = {
    id: manifest.id, name: manifest.name, version: manifest.version,
    description: manifest.description ?? '', author: manifest.author ?? '', category,
    installs: 'dev', color: pluginCategoryColor(category), glyph: manifest.name.slice(0, 1),
    installed: true,
    rootPath, sourcePath, devUrl, devSource, dev: true, devOutputPath: outputPath,
    devKind, devCommand: devKind === 'build' ? plan.build?.label : devUrl ? plan.start?.label : undefined,
    ui: resolvePluginUi(manifest.ui)
  }
  return { summary, manifest, outputPath }
}

/** Dormant watchers only refresh local metadata; live reloads may prepare the service. */
export async function prepareDevPluginReload(
  plugin: PluginSummary,
  isCurrent: () => boolean = () => true,
  registrationOnly = false,
  retry = true
) {
  if (!plugin.dev || !plugin.sourcePath || !isCurrent()) return null
  const revision = devChanges.get(plugin.id)
  const previous = getDevPluginSource(plugin.id)
  const options = previous?.source.options ?? { ...DEFAULT_DEV_OPTIONS,
    url: (await readDevPluginRecords()).find(record => record.id === plugin.id)?.url }
  const valid = () => isCurrent() && devChanges.get(plugin.id) === revision
    && pluginRegistry.getDevSourcePath(plugin.id) === plugin.sourcePath
  if (!valid()) return null
  const source = await inspectDevPluginEntry(plugin.sourcePath, options)
  if (!valid() || getDevPluginSource(plugin.id) !== previous) return null
  if (source.manifest.id !== plugin.id) throw new Error('插件源码的 id 已变化，请重新加载该目录')
  // 写入新目录前先更新监听范围，避免把本次编译的输出当成下一次保存。
  if (source.outputPath !== previous?.source.outputPath) startDevRegistrationWatch(plugin.id, source.sourcePath, source.outputPath)
  // 编译型源码的普通文件保存不会改动配置签名。让本次重载重新构建，休眠时推迟到下次打开。
  const registration = registerDevPluginSource(source, source.plan.preview === 'build')
  const current = () => valid() && isDevPluginSourceCurrent(plugin.id, registration)
  const serverChanged = !!previous && (previous.source.declaredUrl !== source.declaredUrl
    || !isDeepStrictEqual(previous.source.plan.start, source.plan.start))
  if (serverChanged) {
    // 同一地址的新命令也需要重新启动。只回收宿主管理的进程，外部服务由原启动者管理。
    await stopDevServerAndWait(plugin.id)
    if (!current()) return null
  }
  // 新服务在旧视图关闭后由打开入口启动，避免刚创建就被旧实例的清理逻辑回收。
  const metadataOnly = registrationOnly || !pluginRegistry.isEnabled(plugin.id) || serverChanged && !!source.declaredUrl
  const entry = metadataOnly ? devRegistrationEntry(source) : await prepareRegisteredDevPlugin(plugin.id, {
    isCurrent: () => current() && pluginRegistry.isEnabled(plugin.id), reason: retry ? 'reload' : 'source-change', retry
  })
  if (!current()) return null
  return { ...describeDevPlugin(plugin.sourcePath, entry), isCurrent: current, registration, serverChanged }
}

/** The common open path calls this before configuring a session, backend or native View. */
export async function prepareDevPluginRuntime(pluginId: string, isCurrent: () => boolean, reason = 'open',
  onStarted?: DevServerEnsureOptions['onStarted'], signal?: AbortSignal): Promise<PluginSummary> {
  const registration = getDevPluginSource(pluginId)
  if (!registration) throw new Error('开发插件源码尚未登记，请重新加载该目录')
  const current = () => isCurrent() && isDevPluginSourceCurrent(pluginId, registration)
    && pluginRegistry.isEnabled(pluginId) && pluginRegistry.getDevSourcePath(pluginId) === registration.source.sourcePath
  const entry = await prepareRegisteredDevPlugin(pluginId, {
    isCurrent: current, reason, onStarted, signal, retry: reason === 'load' || reason === 'open' || reason === 'quick'
  })
  if (!current()) throw new Error('开发插件启动已取消')
  const prepared = describeDevPlugin(registration.source.sourcePath, entry)
  const previous = pluginRegistry.get(pluginId)
  const sameSource = previous && previous.rootPath === prepared.summary.rootPath
    && previous.devSource === prepared.summary.devSource
    && previous.devOutputPath === prepared.summary.devOutputPath
  if (sameSource && previous.devUrl === prepared.summary.devUrl
    && previous.devKind === prepared.summary.devKind && previous.devCommand === prepared.summary.devCommand) return previous
  // The validated source manifest remains authoritative; only the runtime transport is selected.
  const registered = pluginRegistry.updateDevRuntime(pluginId, prepared.summary)
  if (!current()) throw new Error('开发插件启动已取消')
  // 只切换开发服务时，开发列表按源码目录合并这一行，避免每次开窗重读整个插件目录。
  if (sameSource) {
    sendShellEvent({ type: 'dev-runtime-changed', pluginId, sourcePath: registration.source.sourcePath,
      devUrl: registered.devUrl, devKind: registered.devKind, devCommand: registered.devCommand })
  } else sendShellEvent({ type: 'plugins-changed' })
  return registered
}

/** 调试只为当前源码登记准备后台标签。多个插件各自准备页面，不竞争前台导航，也不能回退到安装版。 */
export async function openDevPluginTab(pluginId: string): Promise<DevDebugStartResult> {
  const registration = getDevPluginSource(pluginId)
  if (!registration || !pluginRegistry.isDevPlugin(pluginId)) throw new Error('开发插件已移出，请重新加载源码目录')
  const revision = pluginRegistry.getBuildRevision(pluginId)
  const current = () => isDevPluginSourceCurrent(pluginId, registration) && pluginRegistry.isEnabled(pluginId)
    && pluginRegistry.getBuildRevision(pluginId) === revision
  const { pluginHost } = await import('@main/plugin/PluginHost')
  if (!current()) throw new Error('开发插件已停用或重新加载，请检查开发列表')
  return pluginHost.queueDebugTab(pluginId, async signal => {
    const valid = () => !signal.aborted && current()
    if (!valid()) throw new Error('开发插件已停用或重新加载，请检查开发列表')
    if (registration.source.manifest.activation) {
      const { invokePluginActivation } = await import('@main/launcher/pluginActivation')
      await invokePluginActivation(pluginId, 'prepare-view', { reason: 'settings', signal, guard: valid })
    }
    await pluginHost.openPlugin(pluginId, undefined, { backgroundTab: true, trustedUserNavigation: true, guard: valid, signal })
  })
}

/** 只读检查可以并发。先记下请求次序，慢目录返回时仍须服从期间发生的移除或重新加载。 */
async function inspectSource(dirPath: string, options: DevPluginLoadOptions, lockfiles?: DevLockfileCache) {
  const revision = ++changeRevision
  const sourcePath = resolveLocalUserPath(dirPath, { baseDir: process.cwd() })
  const source = await inspectDevPluginEntry(sourcePath, { ...DEFAULT_DEV_OPTIONS, ...options }, lockfiles)
  return { revision, source }
}

export async function loadDevPlugin(dirPath: string, options: DevPluginLoadOptions = {}, persist = true,
  restore?: { expectedId: string }): Promise<PluginSummary> {
  const { source, revision } = await inspectSource(dirPath, options)
  return registerSource(source, revision, persist, restore)
}

async function registerSource(source: InspectedDevSource, revision: number, persist: boolean,
  restore?: { expectedId: string; startup?: boolean }): Promise<PluginSummary> {
  const registrationOnly = restore !== undefined
  const { sourcePath, options, manifest } = source
  if (restore && manifest.id !== restore.expectedId) throw new Error('插件源码的 id 已变化，请重新加载该目录')
  if ((devChanges.get(manifest.id) ?? 0) > revision) throw new Error('开发插件加载已取消')
  const isCurrent = beginDevChange(manifest.id, revision)
  return withInstallLock(manifest.id, async () => {
    if (!isCurrent()) throw new Error('开发插件加载已取消')
    const { pluginHost } = await import('@main/plugin/PluginHost')
    if (!isCurrent()) throw new Error('开发插件加载已取消')
    const unblock = registrationOnly ? () => {} : pluginHost.blockPlugin(manifest.id, 'development source registration')
    try {
      if (!registrationOnly && (pluginRegistry.isDevPlugin(manifest.id) || pluginHost.isOpen(manifest.id))) {
        await pluginHost.closePlugin(manifest.id, 'tab-close')
        if (!isCurrent()) throw new Error('开发插件加载已取消')
        forgetDevServer(manifest.id)
      }
      const registration = registerDevPluginSource(source, true)
      const current = () => isCurrent() && isDevPluginSourceCurrent(manifest.id, registration)
      const { summary, outputPath } = describeDevPlugin(sourcePath, devRegistrationEntry(source))
      const registered = pluginRegistry.addDevPlugin(summary, manifest)
      if (persist) await upsertDevPluginRecord(manifest.id, sourcePath, options)
      if (!current()) throw new Error('开发插件加载已取消')
      watchRegistration(summary, outputPath)
      // 首窗尚未创建时只等本插件的主题登记完成。批量恢复结束后统一刷新外观。
      if (restore?.startup) await pluginRegistry.waitForThemeContributions(manifest.id)
      else await publishDevSource(manifest.id, current)
      if (!current()) throw new Error('开发插件加载已取消')
      // 加载只做登记：开发服务、依赖安装与构建在用户点「启动调试」时才准备。
      // 原来在这里顺带准备运行入口，会让「＋」一直转到服务就绪甚至依赖装完（最长 10 分钟），
      // 与「加载后停留本页、点启动调试再运行」的约定相反。
      logInfo('dev', `${registrationOnly ? 'registered' : 'loaded'} ${manifest.id}: ${summary.rootPath} (${summary.devKind ?? 'static'}${registrationOnly && source.declaredUrl ? ', on-demand' : ''})`)
      return registered
    } finally { unblock() }
  })
}

export async function pickAndLoadDevPlugin(dirPath?: string, options: DevPluginLoadOptions = {}): Promise<PluginSummary | null> {
  let dir = dirPath?.trim()
  if (!dir) {
    // 从上次加载的插件目录的上一级开始选：同一批插件通常并排放着，不必每次都从系统默认位置翻起。
    // 这个更准的猜测优先于全局记忆的位置；从没加载过插件时才回落到上次选文件的位置。
    const defaultPath = lastDevPluginParentDir(await readDevPluginRecords())
    const picked = await openDialogWithMemory({
      title: '选择含 plugin.json 的插件源码目录', properties: ['openDirectory'],
      ...(defaultPath ? { defaultPath } : {})
    })
    if (!picked[0]) return null
    dir = picked[0]
  }
  return loadDevPlugin(dir, options)
}

/** 限制同一批打开的插件目录数；登记顺序决定同名贡献的先后，必须按原记录顺序提交。 */
const RESTORE_BATCH_SIZE = 4

export async function restoreDevPlugins(): Promise<void> {
  const records = await readDevPluginRecords()
  if (!records.length) return
  const { pluginHost } = await import('@main/plugin/PluginHost')
  const lockfiles: DevLockfileCache = new Map()
  // 轮到某个插件登记时就补读下一个目录，避免每组都等最慢的目录和全部登记任务结束。
  const inspect = (record: typeof records[number]) => inspectSource(record.path, { url: record.url }, lockfiles)
    .catch((error: unknown) => ({ error }))
  const pending = records.slice(0, RESTORE_BATCH_SIZE).map(inspect)
  for (const [index, rec] of records.entries()) {
    const result = await pending.shift()!
    const next = records[index + RESTORE_BATCH_SIZE]
    if (next) pending.push(inspect(next))
    try {
      if ('error' in result) throw result.error
      await registerSource(result.source, result.revision, false, { expectedId: rec.id, startup: true })
      if (rec.killOnHide) pluginHost.setKillOnHide(rec.id, true)
    } catch (error) {
      const present = await access(rec.path).then(() => true, () => false)
      logWarn('dev', present ? `restore ${rec.id}: ${(error as Error).message}` : `source unavailable: ${rec.id}`)
    }
  }
  const { appearanceService } = await import('@main/theme/appearanceService')
  appearanceService.invalidate()
}

export async function dropUninstalledDevRegistration(id: string): Promise<void> {
  beginDevChange(id)
  // 写入失败时保留可见的开发登记，用户可以从同一入口重试卸载。
  if (pluginRegistry.isDevPlugin(id) || (await readDevPluginRecords(true)).some(record => record.id === id)) {
    await dropDevPluginRecord(id)
  }
  pluginRegistry.removeDevPlugin(id)
  forgetDevServer(id)
}

export async function forgetDevPlugin(id: string): Promise<void> {
  beginDevChange(id)
  return withInstallLock(id, async () => {
    const ownsTeardown = pluginRegistry.isDevPlugin(id)
    forgetDevPluginSource(id)
    await forgetDevServer(id)
    if (!ownsTeardown) {
      await dropDevPluginRecord(id)
      return
    }
    const { pluginHost } = await import('@main/plugin/PluginHost')
    // Views, MCP runtime, backend/background processes and session-tab references all
    // retire through the same close chain the uninstaller uses.
    try { await pluginHost.closePlugin(id, 'uninstall') }
    catch (error) { logWarn('dev', `${id}: close view: ${(error as Error).message}`) }
    pluginHost.setKillOnHide(id, false)
    const { stopPluginBackground } = await import('@main/plugin/pluginBackgroundRuntime')
    try { stopPluginBackground(id, 'development registration removed') }
    catch (error) { logWarn('dev', `${id}: background: ${(error as Error).message}`) }
    const { clearPluginDeadlineTasks } = await import('@main/timer/deadlineTaskService')
    try { clearPluginDeadlineTasks(id) }
    catch (error) { logWarn('dev', `${id}: timers: ${(error as Error).message}`) }
    const { releasePluginLaunchHotkey } = await import('@main/hotkey/pluginLaunchHotkeys')
    try { releasePluginLaunchHotkey(id) }
    catch (error) { logWarn('dev', `${id}: hotkeys: ${(error as Error).message}`) }
    const { associationService } = await import('@main/openWith/associationService')
    try { await associationService.removeRoutesForPlugin(id) }
    catch (error) { logWarn('dev', `${id}: open-with routes: ${(error as Error).message}`) }
    const { invalidatePluginFileCache, invalidatePluginCodeCache } = await import('@main/plugin/pluginProtocol')
    const rootPath = pluginRegistry.getRootPath(id)
    try {
      if (rootPath) invalidatePluginFileCache(rootPath)
      await invalidatePluginCodeCache(id)
    } catch (error) { logWarn('dev', `${id}: protocol cache: ${(error as Error).message}`) }
    // Drop residual lifecycle memory: quick-plugin hints, hibernation records and tab state.
    try { pluginHost.beginUninstall(id); pluginHost.finishUninstall(id) }
    catch (error) { logWarn('dev', `${id}: lifecycle state: ${(error as Error).message}`) }
    pluginRegistry.removeDevPlugin(id)
    await dropDevPluginRecord(id)
    const { appearanceService } = await import('@main/theme/appearanceService')
    appearanceService.invalidate()
    const { sendShellEvent } = await import('@main/window/createShellWindow')
    sendShellEvent({ type: 'plugins-changed' })
    logInfo('dev', `forgotten ${id}: view, dev server, watchers, background, timers and registration released`)
  })
}
