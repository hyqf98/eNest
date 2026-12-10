/**
 * updateService — electron-updater 封装
 * 职责：检查 GitHub Release 更新、下载、安装并重启；向壳子推送进度事件。
 * 仅在打包环境启用；开发模式返回 unavailable，避免误连生产源。
 * 关键依赖：electron-updater、sendShellEvent、app.getVersion。
 */
import { app } from 'electron'
import type { UpdateInfo, ProgressInfo } from 'electron-updater'
import { logError, logInfo, logWarn } from '@main/logs/logService'
import { sendQuickEvent, sendShellEvent } from '@main/window/createShellWindow'
import { broadcastNotice } from '@main/plugin/shellNotices'
import { availableUpdateVersion } from '@shared/shell/updateAvailability'
import type { UpdateStatePayload } from '@shared/types/ipc/update'

let updater: typeof import('electron-updater')['autoUpdater'] | undefined
let loading: Promise<void> | undefined

type UpdateState = UpdateStatePayload & { packaged: boolean }

/**
 * macOS 没有 Apple 开发者证书时只能打 ad-hoc 签名（见 electron-builder.yml 的 mac.identity）。
 * 系统更新器（Squirrel.Mac）在替换应用前会校验新包签名，ad-hoc 签名没有可信证书链，
 * 校验必然失败，报「Code signature ... did not pass validation」。这个校验在 Squirrel 内部，
 * 无法关闭。所以 macOS 上不尝试自动下载安装，只提示新版本并打开发布页让用户手动装。
 */
const manualInstall = process.platform === 'darwin'
const RELEASE_PAGE_URL = 'https://github.com/hyqf98/eNest/releases/latest'

let initialized = false
let state: UpdateState = {
  status: 'idle',
  currentVersion: app.getVersion(),
  packaged: app.isPackaged,
  downloaded: false,
  ...(manualInstall ? { manualInstall: true, releasePageUrl: RELEASE_PAGE_URL } : {})
}

function setState(partial: Partial<UpdateState>): void {
  const previousVersion = availableUpdateVersion(state)
  const clearRelease = partial.status === 'checking' || partial.status === 'not-available'
  state = { ...state, ...(clearRelease ? { latestVersion: undefined, releaseName: undefined, releaseNotes: undefined } : {}), ...partial }
  sendShellEvent({ type: 'update-status', state: { ...state } })
  const version = availableUpdateVersion(state)
  if (version !== previousVersion) sendQuickEvent({ type: 'quick-update-version', version })
}

function formatNotes(info: UpdateInfo): string | undefined {
  const notes = info.releaseNotes
  if (notes == null) return undefined
  if (typeof notes === 'string') return notes.trim() || undefined
  const joined = notes
    .map((n) => n.note)
    .filter((n): n is string => Boolean(n))
    .join('\n')
  return joined || undefined
}

function releaseName(info: UpdateInfo): string | undefined {
  return info.releaseName ?? undefined
}

/** 启动后首次检查的延迟：让主窗先完成首屏，避免和启动资源抢带宽与主线程。 */
const FIRST_CHECK_DELAY_MS = 8_000
/** 之后的检查间隔：4 小时。 */
const RECHECK_INTERVAL_MS = 4 * 60 * 60 * 1000

let autoCheckTimer: ReturnType<typeof setTimeout> | undefined
let autoCheckStarted = false

/**
 * 启动时查一次，之后每 4 小时查一次。只检查、不自动下载：
 * 新版本由通知提示，是否更新由用户决定（macOS 只能手动装，见 manualInstall）。
 * 已在下载或已下载完成时跳过本轮，避免覆盖用户正在进行的更新状态。
 */
function scheduleAutoCheck(delay: number): void {
  if (autoCheckTimer) clearTimeout(autoCheckTimer)
  autoCheckTimer = setTimeout(() => {
    autoCheckTimer = undefined
    const busy = state.status === 'downloading' || state.status === 'downloaded' || state.status === 'checking'
    if (busy) scheduleAutoCheck(RECHECK_INTERVAL_MS)
    else void checkForUpdates().catch(() => undefined).finally(() => scheduleAutoCheck(RECHECK_INTERVAL_MS))
  }, delay)
  // 定时器不阻止进程退出。
  autoCheckTimer.unref?.()
}

function startAutoCheck(): void {
  if (autoCheckStarted) return
  autoCheckStarted = true
  scheduleAutoCheck(FIRST_CHECK_DELAY_MS)
}

function stopAutoCheck(): void {
  autoCheckStarted = false
  if (autoCheckTimer) { clearTimeout(autoCheckTimer); autoCheckTimer = undefined }
}

/** 初始化 electron-updater：仅打包环境生效 */
export function initUpdateService(): void {
  if (initialized) return
  initialized = true

  setState({ packaged: app.isPackaged, currentVersion: app.getVersion() })

  if (!app.isPackaged) {
    logInfo('update', 'skip init — not packaged')
    return
  }

  // 打包环境启用自动检查；退出时停掉定时器，避免在关闭流程里再发请求。
  startAutoCheck()
  app.once('will-quit', stopAutoCheck)
}

/** Checking for updates, not opening the shell, loads the updater and its parser dependencies. */
async function ensureUpdater(): Promise<typeof import('electron-updater')['autoUpdater']> {
  if (!loading) loading = (async () => {
    const { default: electronUpdater } = await import('electron-updater')
    const { autoUpdater } = electronUpdater

    // 手动检查 + 确认后下载；退出时自动安装已下载的更新
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowPrerelease = false
    autoUpdater.logger = {
      info: (m) => logInfo('update', String(m)),
      warn: (m) => logWarn('update', String(m)),
      error: (m) => logError('update', String(m)),
      debug: (m) => logInfo('update', String(m))
    }

    autoUpdater.on('checking-for-update', () => {
      setState({ status: 'checking', error: undefined })
    })

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      logInfo('update', `available ${info.version}`)
      setState({
        status: 'available',
        latestVersion: info.version,
        releaseName: releaseName(info),
        releaseNotes: formatNotes(info),
        downloaded: false,
        progress: 0,
        error: undefined
      })
      broadcastNotice('update.available', { currentVersion: app.getVersion(), latestVersion: info.version })
    })

    autoUpdater.on('update-not-available', (info: UpdateInfo) => {
      logInfo('update', `up to date (${info.version})`)
      setState({
        status: 'not-available',
        latestVersion: info.version,
        downloaded: false,
        error: undefined
      })
    })

    autoUpdater.on('download-progress', (p: ProgressInfo) => {
      setState({
        status: 'downloading',
        progress: Math.round(p.percent)
      })
    })

    autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
      logInfo('update', `downloaded ${info.version}`)
      setState({
        status: 'downloaded',
        latestVersion: info.version,
        releaseName: releaseName(info),
        releaseNotes: formatNotes(info) ?? (state.latestVersion === info.version ? state.releaseNotes : undefined),
        progress: 100,
        downloaded: true,
        error: undefined
      })
      broadcastNotice('update.downloaded', { version: info.version })
    })

    autoUpdater.on('error', (err: Error) => {
      logError('update', err.stack || err.message)
      setState({ status: 'error', error: err.message })
      broadcastNotice('update.error', { message: err.message })
    })

    logInfo('update', `updater ready version=${app.getVersion()}`)
    updater = autoUpdater
  })().catch(error => { loading = undefined; throw error })
  await loading
  return updater!
}

/** 主动检查更新；返回当前状态快照 */
export async function checkForUpdates(): Promise<UpdateState> {
  if (!app.isPackaged) {
    setState({
      status: 'not-available',
      currentVersion: app.getVersion(),
      error: undefined,
      packaged: false
    })
    return { ...state }
  }

  try {
    setState({ status: 'checking', error: undefined })
    const autoUpdater = await ensureUpdater()
    const result = await autoUpdater.checkForUpdates()
    if (!result?.updateInfo) {
      setState({ status: 'not-available' })
    }
  } catch (err) {
    const message = (err as Error).message || String(err)
    setState({ status: 'error', error: message })
  }
  return { ...state }
}

/** 开始下载（若已有下载完成则直接返回） */
export async function downloadUpdate(): Promise<UpdateState> {
  if (!app.isPackaged) {
    setState({ status: 'error', error: 'download requires packaged build' })
    return { ...state }
  }
  // macOS 无法自动安装：不去下载一个装不上的包，直接让用户走发布页。
  if (manualInstall) {
    setState({ error: undefined })
    return { ...state }
  }
  if (state.status === 'downloaded') return { ...state }

  try {
    setState({ status: 'downloading', progress: 0, error: undefined })
    const autoUpdater = await ensureUpdater()
    await autoUpdater.downloadUpdate()
  } catch (err) {
    const message = (err as Error).message || String(err)
    setState({ status: 'error', error: message })
  }
  return { ...state }
}

/** 安装已下载的更新并重启；未下载完成时返回错误状态 */
export function quitAndInstallUpdate(): UpdateState {
  if (!updater || (state.status !== 'downloaded' && !state.downloaded)) {
    setState({ status: 'error', error: 'update not downloaded yet' })
    return { ...state }
  }
  logInfo('update', 'quitAndInstall')
  // 最后保存机会通知；随后 before-quit → beforeClose(app-quit) 还会各 flush 一次（保存需幂等）
  broadcastNotice('update.installing', { version: state.latestVersion ?? '' })
  // isSilent=false → 用户可见安装流程；isForceRunAfter=true → 安装后自动启动
  setImmediate(() => {
    updater!.quitAndInstall(false, true)
  })
  return { ...state }
}

export function getUpdateState(): UpdateState {
  return { ...state }
}
