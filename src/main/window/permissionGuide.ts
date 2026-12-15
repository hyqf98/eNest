/**
 * macOS 系统权限授权卡片：当「屏幕录制 / 屏幕与系统音频录制 / 录屏与系统录音」列表里没有 eNest 时，
 * 在系统设置窗口下方提供可拖动的 eNest.app 卡片并跟随窗口移动，用户可直接把它拖进列表完成登记。
 * 卡片只持有宿主自己的应用包路径与图标，不接受插件传入的任何文件或路径。
 */
import { app, BrowserWindow, nativeImage, screen, type NativeImage, type WebContents } from 'electron'
import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IpcChannels } from '@shared/types/ipc'
import { SHELL_PARTITION } from '@shared/shell/application'
import type { PermissionGuideState } from '@shared/types/permissionGuide'
import { getTrustedSurfaceRole, handleShellIpc, onShellIpc, registerTrustedSurface, revokeTrustedSurface } from '@main/ipc/ipcSecurity'
import { logWarn } from '@main/logs/logService'
import { listProcessWindows, type ProcessWindowFrame } from '@main/screen/windowListService'
import { settingsStore } from '@main/settings/SettingsStore'
import { resolvePreload } from './createShellWindow'

interface GuideSession {
  win: BrowserWindow
  state: PermissionGuideState
  bundle?: string
  icon: NativeImage
  openSettings: () => Promise<void> | void
  granted: () => Promise<boolean>
  timer?: ReturnType<typeof setTimeout>
  poll?: ReturnType<typeof setInterval>
  trackTimer?: ReturnType<typeof setInterval>
  positioning: boolean
  settingsSeen: boolean
  settingsMissingSince?: number
  lastFrame?: ProcessWindowFrame
}

interface GuideOptions {
  settingsLabel: string
  settingsName: string
  openSettings: () => Promise<void> | void
  granted: () => Promise<boolean>
}

const GUIDE_WIDTH = 320
const GUIDE_HEIGHT = 88
const GUIDE_GAP = 10
const GUIDE_MARGIN = 12
const GUIDE_LIFETIME_MS = 180_000
const GRANT_POLL_MS = 1_500
const TRACK_POLL_MS = 200
const SETTINGS_GONE_MS = 2_500
const SYSTEM_SETTINGS_PROCESS = 'System Settings'

let session: GuideSession | null = null
let handlersRegistered = false

/** 只接受当前浮条窗口发来的请求，避免其它受信表面借用原生拖动。 */
function requireGuide(sender: WebContents): GuideSession {
  const guide = session
  if (!guide || guide.win.isDestroyed() || sender !== guide.win.webContents || getTrustedSurfaceRole(sender.id) !== 'permission') {
    throw new Error('permission guide surface unavailable')
  }
  return guide
}

function ensureHandlers(): void {
  if (handlersRegistered) return
  handlersRegistered = true
  handleShellIpc(IpcChannels.PermissionGuideState, event => {
    requireGuide(event.sender)
    return session?.state ?? null
  })
  onShellIpc(IpcChannels.PermissionGuideDrag, event => {
    let guide: GuideSession
    try { guide = requireGuide(event.sender) } catch { return }
    if (!guide.bundle || !existsSync(guide.bundle)) return
    try {
      // 原生拖放把真实的 .app 包交给系统设置；图标由宿主提供，页面不能指定任意文件。
      guide.win.webContents.startDrag({ file: guide.bundle, icon: guide.icon })
    } catch (error) {
      logWarn('permission', `cannot start permission guide drag: ${String(error)}`)
    }
  })
  onShellIpc(IpcChannels.PermissionGuideOpenSettings, event => {
    let guide: GuideSession
    try { guide = requireGuide(event.sender) } catch { return }
    void Promise.resolve(guide.openSettings()).catch(() => {})
  })
  onShellIpc(IpcChannels.PermissionGuideClose, event => {
    try { requireGuide(event.sender) } catch { return }
    // 不能在发送者仍处理同步 IPC 时直接销毁其窗口，留到当前事件循环之后再关。
    setImmediate(() => closePermissionGuide())
  })
}

/** 解析当前运行的 .app 包：打包后取 appPath，开发态从 Electron.app 的进程路径向上查找。 */
function appBundlePath(): string | undefined {
  if (process.platform !== 'darwin') return undefined
  const direct = app.getAppPath().replace(/\/Contents\/Resources\/app(?:\.asar)?$/, '')
  if (direct.endsWith('.app') && existsSync(direct)) return direct
  let cursor = process.execPath
  for (let depth = 0; depth < 8; depth++) {
    if (cursor.endsWith('.app')) return existsSync(cursor) ? cursor : undefined
    const parent = dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }
  return undefined
}

async function resolveAppIcon(bundle: string | undefined): Promise<NativeImage> {
  if (bundle) {
    // Electron 文档：size=large 在 macOS 不支持；传入它会让 getFileIcon 卡死/崩溃，必须用默认尺寸。
    const icon = await app.getFileIcon(bundle).catch(() => nativeImage.createEmpty())
    if (!icon.isEmpty()) return icon
  }
  const root = app.isPackaged ? join(process.resourcesPath, 'icons') : join(app.getAppPath(), 'assets', 'icons')
  const fallback = nativeImage.createFromPath(join(root, 'enest-icon-256.png'))
  if (!fallback.isEmpty()) return fallback
  // 透明拖放图标缺失时用 1×1 占位，保证原生拖放仍能启动。
  return nativeImage.createFromBuffer(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64'))
}

function clamp(value: number, min: number, max: number): number {
  return Math.round(Math.min(Math.max(value, min), Math.max(min, max)))
}

function guideWidth(area: Electron.Rectangle): number {
  return Math.min(GUIDE_WIDTH, Math.max(220, area.width - GUIDE_MARGIN * 2))
}

function applyGuideBounds(win: BrowserWindow, bounds: Electron.Rectangle): void {
  if (win.isDestroyed()) return
  const current = win.getBounds()
  if (current.x === bounds.x && current.y === bounds.y && current.width === bounds.width && current.height === bounds.height) return
  win.setBounds(bounds)
}

function fallbackBounds(guide: GuideSession): Electron.Rectangle {
  let display: Electron.Display
  try {
    display = guide.lastFrame ? screen.getDisplayMatching(guide.lastFrame) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  } catch {
    display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  }
  const area = display.workArea
  const width = guideWidth(area)
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + area.height - GUIDE_HEIGHT - GUIDE_MARGIN),
    width,
    height: GUIDE_HEIGHT
  }
}

function pickSettingsWindow(frames: ProcessWindowFrame[]): ProcessWindowFrame | undefined {
  let best: ProcessWindowFrame | undefined
  for (const frame of frames) {
    if (frame.width < 120 || frame.height < 80) continue
    if (!best || frame.width * frame.height > best.width * best.height) best = frame
  }
  return best
}

function boundsBelowSettings(frame: ProcessWindowFrame): Electron.Rectangle {
  let display: Electron.Display
  try {
    display = screen.getDisplayMatching({
      x: Math.round(frame.x),
      y: Math.round(frame.y),
      width: Math.round(frame.width),
      height: Math.round(frame.height)
    })
  } catch {
    display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  }
  const area = display.workArea
  const width = guideWidth(area)
  const x = clamp(frame.x + (frame.width - width) / 2, area.x + GUIDE_MARGIN, area.x + area.width - width - GUIDE_MARGIN)
  const y = clamp(frame.y + frame.height + GUIDE_GAP, area.y + GUIDE_MARGIN, area.y + area.height - GUIDE_HEIGHT - GUIDE_MARGIN)
  return { x, y, width, height: GUIDE_HEIGHT }
}

/**
 * 授权卡片跟随系统设置窗口，贴在窗口下方并水平居中；
 * 设置窗口关闭或隐藏一段时间后一并收起，避免留下无归属的浮层。
 */
async function trackGuidePosition(guide: GuideSession): Promise<void> {
  if (guide.positioning || guide.win.isDestroyed() || session !== guide) return
  guide.positioning = true
  try {
    const frames = await listProcessWindows(SYSTEM_SETTINGS_PROCESS)
    if (session !== guide || guide.win.isDestroyed()) return
    const frame = pickSettingsWindow(frames)
    if (frame) {
      guide.settingsSeen = true
      guide.settingsMissingSince = undefined
      guide.lastFrame = frame
      applyGuideBounds(guide.win, boundsBelowSettings(frame))
      return
    }
    if (guide.settingsSeen) {
      guide.settingsMissingSince ??= Date.now()
      if (Date.now() - guide.settingsMissingSince >= SETTINGS_GONE_MS) closePermissionGuide()
      return
    }
    applyGuideBounds(guide.win, fallbackBounds(guide))
  } catch {
    /* 窗口枚举不可用时保留当前位置，卡片仍可拖动。 */
  } finally {
    guide.positioning = false
  }
}

function sendState(guide: GuideSession): void {
  if (guide.win.isDestroyed() || guide.win.webContents.isDestroyed()) return
  guide.win.webContents.send(IpcChannels.PermissionGuideState, guide.state)
}

function clearTimers(guide: GuideSession): void {
  if (guide.timer) clearTimeout(guide.timer)
  if (guide.poll) clearInterval(guide.poll)
  if (guide.trackTimer) clearInterval(guide.trackTimer)
  guide.timer = undefined
  guide.poll = undefined
  guide.trackTimer = undefined
}

function armTimers(guide: GuideSession): void {
  clearTimers(guide)
  guide.timer = setTimeout(() => { if (session === guide) closePermissionGuide() }, GUIDE_LIFETIME_MS)
  guide.timer.unref?.()
  guide.poll = setInterval(() => {
    if (session !== guide) return
    void guide.granted()
      .then(granted => { if (granted && session === guide) closePermissionGuide() })
      .catch(() => {})
  }, GRANT_POLL_MS)
  guide.poll.unref?.()
  guide.trackTimer = setInterval(() => { if (session === guide) void trackGuidePosition(guide) }, TRACK_POLL_MS)
  guide.trackTimer.unref?.()
  void trackGuidePosition(guide)
}

export function closePermissionGuide(): void {
  const guide = session
  if (!guide) return
  session = null
  clearTimers(guide)
  if (guide.win.isDestroyed()) return
  if (!guide.win.webContents.isDestroyed()) revokeTrustedSurface(guide.win.webContents)
  guide.win.close()
}

export async function showPermissionGuide(options: GuideOptions): Promise<void> {
  if (process.platform !== 'darwin') return
  ensureHandlers()
  const bundle = appBundlePath()
  const icon = await resolveAppIcon(bundle)
  const locale = settingsStore.getLocale() === 'en-US' ? 'en-US' : 'zh-CN'
  const appName = bundle ? basename(bundle).replace(/\.app$/i, '') : 'eNest'
  const state: PermissionGuideState = {
    appName,
    bundleName: bundle ? basename(bundle) : 'eNest.app',
    iconDataUrl: icon.isEmpty() ? '' : icon.resize({ width: 40, height: 40 }).toDataURL(),
    settingsLabel: options.settingsLabel,
    settingsName: options.settingsName,
    locale,
    canDrag: Boolean(bundle)
  }
  if (session) {
    // 多个插件连续触发时复用已有浮条并刷新文案，不反复创建窗口抢焦点。
    const guide = session
    guide.state = state
    guide.bundle = bundle
    guide.icon = icon
    guide.openSettings = options.openSettings
    guide.granted = options.granted
    sendState(guide)
    if (!guide.win.isDestroyed()) {
      if (!guide.win.isVisible()) guide.win.showInactive()
      armTimers(guide)
    }
    return
  }
  const win = new BrowserWindow({
    width: GUIDE_WIDTH,
    height: GUIDE_HEIGHT,
    title: locale === 'en-US' ? 'eNest screen recording permission' : 'eNest 屏幕录制授权',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    show: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    acceptFirstMouse: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: resolvePreload('permissionGuidePreload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: SHELL_PARTITION,
      spellcheck: false,
      navigateOnDragDrop: false
    }
  })
  win.setAlwaysOnTop(true, 'floating')
  win.setMenu(null)
  const guide: GuideSession = {
    win, state, bundle, icon,
    openSettings: options.openSettings,
    granted: options.granted,
    positioning: false,
    settingsSeen: false
  }
  session = guide
  applyGuideBounds(win, fallbackBounds(guide))
  const failed = (): void => { if (session === guide) closePermissionGuide() }
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    const url = `${devUrl.replace(/\/$/, '')}/permission-guide.html`
    registerTrustedSurface(win.webContents, 'permission', url)
    void win.loadURL(url).catch(failed)
  } else {
    const file = join(app.getAppPath(), 'out/renderer/permission-guide.html')
    registerTrustedSurface(win.webContents, 'permission', pathToFileURL(file).href)
    void win.loadFile(file).catch(failed)
  }
  win.once('ready-to-show', () => {
    if (session === guide && !win.isDestroyed()) win.showInactive()
  })
  win.webContents.once('render-process-gone', failed)
  win.once('closed', () => {
    if (session === guide) {
      clearTimers(guide)
      session = null
    }
  })
  armTimers(guide)
}
