/** 优先由源码登记持有文件监听，未登记的开发 Tab 才在运行期补挂；临近变更合并后再重载。 */
import { watch, type FSWatcher } from 'node:fs'
import { isAbsolute, relative, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { logWarn } from '@main/logs/logService'

const RELOAD_DEBOUNCE_MS = 400
const RETRY_DELAY_MS = 2000
const MAX_WATCH_RETRIES = 5
/** 被监视子目录消失（dist 清空重建等）后的快速重挂间隔 */
const POLL_REATTACH_MS = 300
const IGNORED_SEGMENTS = new Set(['node_modules', '.git', 'dist', 'out', 'build', 'coverage', '.vite', '.cache', '.turbo', '.next'])
/** 插件子构建产物落在 public 下（如 auxiliary 受限资产），是 dev server 启动的副产物而非源码编辑。 */
const GENERATED_ASSETS_PATH = 'public/assets/vendor'

type WatchOwner = 'runtime' | 'registration'
interface WatchState {
  rootPath: string
  outputRelativePath?: string
  owner: WatchOwner
  stopped: boolean
  watcher: FSWatcher | null
  timer: NodeJS.Timeout | null
  retryTimer: NodeJS.Timeout | null
  retries: number
  reattachDelay: number
  running: boolean
  pending: boolean
  manifestChanged: boolean
  needsInspection: boolean
}

const watchers = new Map<string, WatchState>()
const registrationWatchers = new Map<string, WatchState>()

function isCurrent(state: WatchState, pluginId: string): boolean {
  const owners = state.owner === 'registration' ? registrationWatchers : watchers
  return !state.stopped && owners.get(pluginId) === state
}

function getOutputRelativePath(rootPath: string, outputPath?: string): string | undefined {
  if (!outputPath) return undefined
  const path = relative(rootPath, outputPath)
  // 产物目录在源码根内才参与过滤，源码根本身始终可监听。
  if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) return undefined
  return path.split(sep).join('/')
}

function isIgnored(state: WatchState, path: string): boolean {
  if (path.split('/').some(segment => IGNORED_SEGMENTS.has(segment))) return true
  if (path === GENERATED_ASSETS_PATH || path.startsWith(`${GENERATED_ASSETS_PATH}/`)) return true
  const output = state.outputRelativePath
  return !!output && (path === output || path.startsWith(`${output}/`))
}

/** Re-register in place: removing first would retire the active theme and select a fallback. */
async function refreshRegistration(state: WatchState, pluginId: string, manifestChanged: boolean, needsInspection: boolean): Promise<void> {
  const { pluginRegistry } = await import('@main/plugin/PluginRegistry')
  if (!isCurrent(state, pluginId)) return
  const previous = pluginRegistry.get(pluginId)
  if (!previous?.dev || previous.sourcePath !== state.rootPath) return
  const [{ prepareDevPluginReload }, { pluginHost }] = await Promise.all([
    import('@main/dev/DevConsole'), import('@main/plugin/PluginHost')
  ])
  if (!isCurrent(state, pluginId)) return
  const transition = pluginHost.getPluginTransitionTask(pluginId)
  if (transition) {
    // An opening may already have selected an origin before its View exists.
    // Settle it before deciding whether this source is dormant or running.
    await transition.catch(() => undefined)
    if (isCurrent(state, pluginId)) {
      state.pending = true
      state.manifestChanged ||= manifestChanged
      state.needsInspection ||= needsInspection
    }
    return
  }
  // 普通页面交给现有 Vite 连接。后端引用的共享模块在明确重载时按构建输入核对。
  const contributions = pluginRegistry.getManifest(pluginId)?.contributes
  const hasTheme = !!(contributions?.homePages?.length || contributions?.themePacks?.length)
  if (!needsInspection && !hasTheme && previous.devUrl && previous.devKind === 'vite' && pluginHost.isOpen(pluginId)) return
  // 隐藏激活（resident/command/index-sync）没有 transition task；re-register 会推进
  // buildRevision 使激活 guard 失效（dev server 冷启动写产物即可自触发）。先等激活结算。
  const { awaitPluginActivation, hasPluginActivation } = await import('@main/launcher/pluginActivation')
  await awaitPluginActivation(pluginId)
  if (!isCurrent(state, pluginId)) return
  const runtime = pluginHost.getPluginView(pluginId)
  const sameRuntime = () => isCurrent(state, pluginId) && !pluginHost.getPluginTransitionTask(pluginId)
    && !pluginHost.isBlockedForOpen(pluginId) && !hasPluginActivation(pluginId) && pluginHost.getPluginView(pluginId) === runtime
  let completed = false
  try {
    const prepared = await prepareDevPluginReload(previous, sameRuntime, runtime === null, false)
    if (!sameRuntime() || !prepared?.isCurrent()) return
    const current = () => sameRuntime() && prepared.isCurrent()
    // A forget/re-registration or instance transition may happen during local inspection.
    if (!pluginRegistry.isDevPlugin(pluginId)) return
    const declarationChanged = !isDeepStrictEqual(pluginRegistry.getManifest(pluginId), prepared.manifest)
    const needsRuntimeReload = !prepared.summary.devUrl || manifestChanged || prepared.serverChanged || previous.devUrl !== prepared.summary.devUrl
      || previous.rootPath !== prepared.summary.rootPath || previous.devOutputPath !== prepared.summary.devOutputPath
      || declarationChanged
    if (!runtime || needsRuntimeReload) pluginRegistry.addDevPlugin(prepared.summary, prepared.manifest)
    if (declarationChanged || previous.devKind !== prepared.summary.devKind || previous.devCommand !== prepared.summary.devCommand) {
      const { sendShellEvent } = await import('@main/window/createShellWindow')
      if (!current()) return
      sendShellEvent({ type: 'plugins-changed' })
    }
    if (!declarationChanged && !hasTheme && !needsRuntimeReload) {
      completed = true
      return
    }
    await pluginRegistry.waitForThemeContributions(pluginId)
    if (!current()) return
    const { appearanceService } = await import('@main/theme/appearanceService')
    if (!current()) return
    appearanceService.invalidate()
    const { homeSurfaceManager } = await import('@main/home/HomeSurfaceManager')
    if (!current()) return
    await homeSurfaceManager.reloadDevSource(pluginId)
    if (!current()) return
    completed = true
    // Vite owns ordinary UI edits. Manifest/static-entry changes still require a native reload.
    if (runtime && needsRuntimeReload) {
      // 上面已经登记本次源码，重开时复核该登记，避免同一次保存触发二次编译。
      pluginHost.reloadPlugin(pluginId, prepared.registration)
    }
  } finally {
    // Reclassify a save that raced an open/close; never start a now-dormant source or
    // publish dormant transport fields onto an instance that just finished opening.
    if (!completed && isCurrent(state, pluginId) && !sameRuntime()) {
      scheduleReload(state, pluginId, manifestChanged ? 'plugin.json' : 'source')
    }
  }
}

async function drainReloads(state: WatchState, pluginId: string): Promise<void> {
  if (state.running || !isCurrent(state, pluginId)) return
  state.running = true
  try {
    // Events arriving during an await coalesce into one follow-up, never concurrent refreshes.
    while (state.pending && isCurrent(state, pluginId) && !state.timer) {
      state.pending = false
      const manifestChanged = state.manifestChanged
      state.manifestChanged = false
      const needsInspection = state.needsInspection
      state.needsInspection = false
      try {
        if (state.owner === 'registration') {
          await refreshRegistration(state, pluginId, manifestChanged, needsInspection)
        } else {
          const { pluginHost } = await import('@main/plugin/PluginHost')
          if (isCurrent(state, pluginId) && !registrationWatchers.has(pluginId) && pluginHost.isOpen(pluginId)) {
            pluginHost.reloadPlugin(pluginId)
          }
        }
      } catch (error) {
        if (isCurrent(state, pluginId)) logWarn('dev', `reload ${pluginId}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  } finally {
    state.running = false
  }
}

function scheduleReload(state: WatchState, pluginId: string, filename?: string): void {
  if (!isCurrent(state, pluginId) || state.owner === 'runtime' && registrationWatchers.has(pluginId)) return
  state.pending = true
  state.needsInspection ||= !filename || !filename.startsWith('src/') || filename.endsWith('.json')
  state.manifestChanged ||= !filename || /(^|[\\/])plugin\.json$/.test(filename)
  if (state.timer) {
    state.timer.refresh()
    return
  }
  state.timer = setTimeout(() => {
    state.timer = null
    void drainReloads(state, pluginId)
  }, RELOAD_DEBOUNCE_MS)
}

function attach(state: WatchState, pluginId: string, reconcile = false): void {
  if (!isCurrent(state, pluginId)) return
  let watcher: FSWatcher
  try {
    watcher = watch(state.rootPath, { recursive: true, persistent: false }, (_event, filename) => {
      if (!isCurrent(state, pluginId) || state.watcher !== watcher) return
      const path = sep === '/' ? filename : filename?.replaceAll(sep, '/')
      if (path && isIgnored(state, path)) return
      state.reattachDelay = POLL_REATTACH_MS
      scheduleReload(state, pluginId, path ?? undefined)
    })
    state.watcher = watcher
  } catch (error) {
    scheduleRetry(state, pluginId, error)
    return
  }
  watcher.on('error', error => {
    if (!isCurrent(state, pluginId) || state.watcher !== watcher) return
    state.watcher = null
    try { watcher.close() } catch { /* already closed */ }
    scheduleRetry(state, pluginId, error)
  })
  // 补查脱落期间的改动。重新读清单即可识别声明变化，避免清空 dist 后强制重启原生视图。
  if (reconcile) scheduleReload(state, pluginId, 'source')
}

function scheduleRetry(state: WatchState, pluginId: string, error: unknown): void {
  if (!isCurrent(state, pluginId) || state.retryTimer) return
  const detail = error instanceof Error ? error.message : String(error)
  // 构建脚本 emptyOutDir 清空 dist / 依赖安装器删建目录是开发常态：被监视树里的
  // 子目录消失会让递归 watcher 报 ENOENT/EPERM。这不是源码事件，也不该计入重试
  // 上限。首次快速重挂，连续缺失时退避，避免每个离线目录一直高频唤醒宿主。
  if (error instanceof Error && ((error as NodeJS.ErrnoException).code === 'ENOENT'
    || (error as NodeJS.ErrnoException).code === 'EPERM')) {
    const delay = state.reattachDelay
    state.reattachDelay = Math.min(delay * 2, RETRY_DELAY_MS)
    state.retryTimer = setTimeout(() => {
      state.retryTimer = null
      attach(state, pluginId, true)
    }, delay)
    state.retryTimer.unref()
    return
  }
  if (state.retries >= MAX_WATCH_RETRIES) {
    logWarn('dev', `watch ${pluginId}: ${detail}，重试次数已达上限，请重新加载源码目录`)
    return
  }
  state.retries++
  logWarn('dev', `watch ${pluginId}: ${detail}，${RETRY_DELAY_MS / 1000}s 后重试 (${state.retries}/${MAX_WATCH_RETRIES})`)
  state.retryTimer = setTimeout(() => {
    state.retryTimer = null
    attach(state, pluginId, true)
  }, RETRY_DELAY_MS)
  state.retryTimer.unref()
}

function stopWatcher(owners: Map<string, WatchState>, pluginId: string): void {
  const state = owners.get(pluginId)
  if (!state) return
  state.stopped = true
  if (state.timer) clearTimeout(state.timer)
  if (state.retryTimer) clearTimeout(state.retryTimer)
  try { state.watcher?.close() } catch { /* already closed */ }
  owners.delete(pluginId)
}

function startWatcher(pluginId: string, rootPath: string, owner: WatchOwner, outputPath?: string): void {
  const owners = owner === 'registration' ? registrationWatchers : watchers
  const current = owners.get(pluginId)
  const outputRelativePath = getOutputRelativePath(rootPath, outputPath)
  if (current?.rootPath === rootPath && (current.watcher || current.retryTimer)) {
    current.outputRelativePath = outputRelativePath
    return
  }
  stopWatcher(owners, pluginId)
  const state: WatchState = {
    rootPath, outputRelativePath, owner, stopped: false, watcher: null, timer: null, retryTimer: null,
    retries: 0, reattachDelay: POLL_REATTACH_MS, running: false, pending: false, manifestChanged: false, needsInspection: false
  }
  owners.set(pluginId, state)
  attach(state, pluginId)
}

export function startDevWatch(pluginId: string, rootPath: string): void {
  if (registrationWatchers.has(pluginId)) stopDevWatch(pluginId)
  else startWatcher(pluginId, rootPath, 'runtime')
}

export function stopDevWatch(pluginId: string): void {
  stopWatcher(watchers, pluginId)
}

/** Survives Tab close/hibernate. Only forgetting the development registration releases this owner. */
export function startDevRegistrationWatch(pluginId: string, sourcePath: string, outputPath?: string): void {
  stopDevWatch(pluginId)
  startWatcher(pluginId, sourcePath, 'registration', outputPath)
}

export function stopDevRegistrationWatch(pluginId: string): void {
  stopWatcher(registrationWatchers, pluginId)
}
