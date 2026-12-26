/**
 * 托盘卡片面板的原生窗口。
 *
 * 单击托盘图标时贴着图标弹出，里面纵向排插件注册的卡片；卡片内容是隔离的插件文档，
 * 由面板渲染页嵌入，本模块只负责窗口几何、定位、显示与失焦收起。
 *
 * 与 Quick 小窗的区别：面板高度随卡片内容变化，由渲染页量出后上报；主进程每次改高度
 * 都重新贴回托盘图标。面板里没有任何输入条，也不挂原生插件视图。
 *
 * macOS 用非激活面板：显示时只让窗口成为 key window，不激活 eNest、不切换桌面空间，
 * 前台应用保持原样（与屏幕助手的顶部表面同一做法）。
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BaseWindow, screen, View, WebContentsView } from 'electron'
import { registerTrustedSurface } from '@main/ipc/ipcSecurity'
import { IpcChannels } from '@shared/types/ipc'
import type { TrayPanelEvent } from '@shared/types/tray'
import { TRAY_CARD_MIN_HEIGHT, TRAY_PANEL_WIDTH, TRAY_CORNER_RADIUS } from '@shared/tray/geometry'
import { PROTOCOL } from '@shared/shell/application'
import { registerEnestProtocolForSession } from '@main/plugin/pluginProtocol'
import { registerTrayPanelWebContentsPolicy } from '@main/tray/trayCardProtocol'
import { canSortTrayCards, hasTrayCards, prepareTrayPanel, readTrayPanelState, releaseTrayPanel, startTrayPanelQueries, trayPanelContentHeight } from '@main/tray/trayPanelService'
import { trayDrag } from '@main/tray/trayDrag'
import { logError, logInfo, writeLog } from '@main/logs/logService'
import { resolveWindowIcon } from './applicationIcon'
import { resolvePreload } from './createShellWindow'
import { trayClickAnchor, trayPanelBounds, trayPanelWidth, type TrayAnchor } from './trayPanelPlacement'
import { trackWindowShape } from './windowShape'

/** 失焦到收起之间的延迟：给原生菜单、对话框与拖拽留出接管焦点的时间。 */
const BLUR_HIDE_DELAY_MS = 160
/** 呼出后的保护期：应用激活与窗口排序会抢焦点，期内只把焦点拉回、不收起。 */
const SHOW_BLUR_GRACE_MS = 700
/** 隐藏后多久恢复渲染节流。 */
const HIDDEN_FRAME_SETTLE_MS = 120
const LAYOUT_TIMEOUT_MS = 5000

class TrayPanelWindow extends BaseWindow {
  readonly shellView: WebContentsView
  readonly webContents: Electron.WebContents
  readonly cancelDrag: () => boolean
  private layout?: { revision: number; finish(ready: boolean): void }
  private loadFailed = false
  private rendering: 'hidden' | 'preparing' | 'visible' = 'hidden'
  private readonly timers = new Set<ReturnType<typeof setTimeout>>()

  constructor() {
    super({
      icon: resolveWindowIcon(),
      width: TRAY_PANEL_WIDTH, height: TRAY_CARD_MIN_HEIGHT, show: false, frame: false,
      resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      // 置顶必须是构造参数：显示后再改级别在 macOS 26/27 会原生崩溃（见 Quick）。
      skipTaskbar: true, alwaysOnTop: true, transparent: true, hasShadow: false,
      // 非活动窗口的第一次点击默认只用来激活、不派发给页面；面板不抢前台激活，必须收下这一下。
      acceptFirstMouse: true,
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      roundedCorners: false, backgroundColor: '#00000000', title: 'eNest'
    })
    this.shellView = new WebContentsView({ webPreferences: {
      preload: resolvePreload('trayPreload.js'), contextIsolation: true,
      // 同一分区只保留最后一个请求过滤器。托盘使用独立内存分区，避免覆盖 Quick 的子框策略。
      nodeIntegration: false, sandbox: true, partition: 'enest-tray-panel',
      backgroundThrottling: true
    } })
    this.shellView.setBackgroundColor('#00000000')
    this.webContents = this.shellView.webContents
    const session = this.webContents.session
    registerEnestProtocolForSession(session)
    const visible = () => !this.isDestroyed() && this.isVisible()
    const drag = trayDrag(this.webContents, () => this.getContentBounds(), () => visible() && canSortTrayCards(), postTrayPanelEvent)
    this.cancelDrag = drag.cancel
    registerTrayPanelWebContentsPolicy(this.webContents, visible, drag.mouse)
    this.webContents.on('preload-error', (_event, _path, error) => this.failLoad(error))
    // BaseWindow 不随自身关闭 WebContents，需手动关。
    this.once('closed', () => {
      this.layout?.finish(false)
      this.clearTimers()
      session.protocol.unhandle(PROTOCOL)
      if (!this.webContents.isDestroyed()) this.webContents.close({ waitForBeforeUnload: false })
    })
  }

  loadRenderer(): void {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    const file = join(app.getAppPath(), 'out', 'renderer', 'tray.html')
    const url = devUrl
      ? new URL('tray.html', devUrl.endsWith('/') ? devUrl : `${devUrl}/`).href
      : pathToFileURL(file).href
    registerTrustedSurface(this.webContents, 'tray', url)
    void (devUrl ? this.webContents.loadURL(url) : this.webContents.loadFile(file))
      .catch(error => this.failLoad(error))
  }

  private failLoad(error: unknown): void {
    if (this.isDestroyed()) return
    logError('tray', `panel renderer load failed: ${String(error)}`)
    this.loadFailed = true
    this.layout?.finish(false)
    if (panel === this && this.rendering === 'hidden') destroyTrayPanel()
  }

  /** 主文档完成导航仍可能是透明空窗。只等本次卡片占位排好版，不等插件查询或图片解码。 */
  waitForLayout(revision: number): Promise<boolean> {
    if (this.loadFailed || this.webContents.isDestroyed()) return Promise.resolve(false)
    return new Promise(resolve => {
      const finish = (ready: boolean) => {
        clearTimeout(timer)
        this.layout = undefined
        resolve(ready)
      }
      const timer = setTimeout(() => finish(false), LAYOUT_TIMEOUT_MS)
      this.layout = { revision, finish }
    })
  }

  markLayout(revision: number): void {
    if (this.layout?.revision === revision) this.layout.finish(true)
  }

  resumeRendering(): void {
    if (this.rendering === 'hidden' && !this.webContents.isDestroyed()) this.webContents.setBackgroundThrottling(false)
    this.rendering = 'preparing'
  }

  /** 正在准备显示：渲染已恢复但窗口尚未 show，此时收起也要通知服务层。 */
  get preparing(): boolean { return this.rendering === 'preparing' }

  commitVisible(): void { this.rendering = 'visible' }

  suspendIfHidden(): void {
    if (this.rendering === 'hidden' || this.isDestroyed() || this.isVisible()) return
    this.cancelDrag()
    this.layout?.finish(false)
    this.rendering = 'hidden'
    this.clearTimers()
    if (this.webContents.isDestroyed()) return
    this.defer(() => {
      if (this.rendering === 'hidden' && !this.isVisible() && !this.webContents.isDestroyed()) this.webContents.setBackgroundThrottling(true)
    }, HIDDEN_FRAME_SETTLE_MS)
  }

  /** macOS 的 hide 可能在下一次 show 之后才送达；主动收起时立即进入隐藏态。 */
  override hide(): void {
    super.hide()
    this.suspendIfHidden()
  }

  defer(callback: () => void, delay: number): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      if (!this.isDestroyed()) callback()
    }, delay)
    this.timers.add(timer)
  }

  private clearTimers(): void {
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
  }
}

let panel: TrayPanelWindow | null = null
let preloadTimer: ReturnType<typeof setTimeout> | undefined
let currentAnchor: TrayAnchor | undefined
let blurGuardUntil = 0
let pendingBlurTimer: ReturnType<typeof setTimeout> | null = null
let showRevision = 0
/** 主窗在这段时间内不应因应用激活而抢到前台。 */
let mainActivationGuardUntil = 0
/** 原生对话框、拖拽期间由调用方持有：期间失焦不收起面板。 */
const nativeInteractions = new Set<symbol>()

/** 临时占有面板焦点（原生对话框、拖拽）；释放后短期内只回焦、不收起。 */
export function acquireTrayPanelInteraction(): () => void {
  const token = Symbol('tray-native-interaction')
  nativeInteractions.add(token)
  if (pendingBlurTimer) { clearTimeout(pendingBlurTimer); pendingBlurTimer = null }
  let released = false
  return () => {
    if (released) return
    released = true
    nativeInteractions.delete(token)
    if (nativeInteractions.size === 0) blurGuardUntil = Date.now() + 250
  }
}

/** 仅受信任的托盘主文档可以确认当前布局，已销毁窗口的迟到回执不生效。 */
export function markTrayPanelLayout(sender: Electron.WebContents, revision: number): void {
  if (panel?.webContents === sender && panel.preparing) panel.markLayout(revision)
}

export function isTrayPanelVisible(): boolean {
  return !!panel && !panel.isDestroyed() && panel.isVisible()
}

/** 子框可能比原生窗口先绘制好，准备期间只允许当前主文档上报就绪与布局。 */
export function isPreparingTrayPanel(sender: Electron.WebContents): boolean {
  return panel?.webContents === sender && !panel.isDestroyed() && panel.preparing
}

/** 面板显示或刚收起时，应用激活不应把主窗带到前台。 */
export function shouldSuppressMainWindowActivationForTray(): boolean {
  return !!panel?.preparing || isTrayPanelVisible() || Date.now() < mainActivationGuardUntil
}

/** 只有移除当前屏幕时才重新跟随鼠标。内容回传或工作区改变都不重新选屏。 */
export function relayoutTrayPanel(): void {
  const win = panel
  if (!win || win.isDestroyed() || !currentAnchor) return
  const displays = screen.getAllDisplays()
  let display = displays.find(item => item.id === currentAnchor?.displayId)
  if (!display) {
    currentAnchor = trayClickAnchor()
    display = displays.find(item => item.id === currentAnchor?.displayId) ?? screen.getPrimaryDisplay()
  }
  const next = trayPanelBounds(currentAnchor, trayPanelContentHeight(trayPanelWidth(display)), display)
  const previous = win.getBounds()
  if (previous.x !== next.x || previous.y !== next.y || previous.width !== next.width || previous.height !== next.height) {
    win.setBounds(next, false)
  }
}

function hidePanel(reason: 'blur' | 'escape' | 'explicit'): void {
  const win = panel
  // 只有正在显示（或正要显示）时才发收起事件；重复的失焦不重复通知服务层。
  const wasShown = !!win && !win.isDestroyed() && (win.isVisible() || win.preparing)
  showRevision++
  mainActivationGuardUntil = Date.now() + SHOW_BLUR_GRACE_MS
  blurGuardUntil = 0
  if (pendingBlurTimer) { clearTimeout(pendingBlurTimer); pendingBlurTimer = null }
  if (win && !win.isDestroyed()) {
    if (process.platform === 'win32') { try { win.setOpacity(1) } catch { /* 已销毁 */ } }
    // 收起后窗口保持隐藏不销毁；再次打开直接复用，渲染页不必重新加载。
    if (win.isVisible()) win.hide()
    else win.suspendIfHidden()
  }
  currentAnchor = undefined
  if (wasShown) {
    releaseTrayPanel()
    postTrayPanelEvent({ type: 'hidden' })
    logInfo('tray', `panel hidden reason=${reason}`)
  }
}

/** 在首页可用后加载受信任的空面板。此时没有卡片授权，也不会启动插件或采样。 */
export function scheduleTrayPanelPreload(): void {
  if (panel || preloadTimer) return
  preloadTimer = setTimeout(() => {
    preloadTimer = undefined
    if (panel) return
    try {
      if (hasTrayCards()) ensurePanel()
    } catch (error) {
      logError('tray', '面板预加载失败，点击时重试：' + String(error))
      destroyTrayPanel()
    }
  }, 2500)
  preloadTimer.unref()
}

function ensurePanel(): TrayPanelWindow {
  if (panel && !panel.isDestroyed()) return panel
  const win = new TrayPanelWindow()
  if (process.platform === 'darwin') {
    // 跳过进程类型转换：否则 Dock 会短暂收起再出现。面板自身的 collectionBehavior 已覆盖跨空间与全屏。
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  } else {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  }
  trackWindowShape(win, TRAY_CORNER_RADIUS)
  // 强制一个合成层：没有它，macOS 上 View 的圆角路径不能稳定裁切。
  const surface = new View()
  surface.setBackgroundBlur(0)
  surface.setBorderRadius(TRAY_CORNER_RADIUS)
  surface.addChildView(win.shellView)
  win.contentView.addChildView(surface)
  const fit = (): void => {
    if (win.isDestroyed()) return
    const { width, height } = win.getContentBounds()
    win.shellView.setBounds({ x: 0, y: 0, width, height })
    surface.setBounds({ x: 0, y: 0, width, height })
  }
  win.on('resize', fit)
  const refit = (): void => { if (panel === win && currentAnchor) relayoutTrayPanel() }
  screen.on('display-added', refit)
  screen.on('display-metrics-changed', refit)
  screen.on('display-removed', refit)
  win.webContents.on('render-process-gone', (_event, details) => {
    logError('tray', `panel render-process-gone: ${details.reason} exitCode=${details.exitCode}`)
    if (panel !== win || win.isDestroyed()) return
    hidePanel('explicit')
    destroyTrayPanel()
  })
  // 焦点在卡片子框里时渲染页收不到按键，Esc 由主进程兜底收起；桥本身没有键盘能力。
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat || input.isComposing) return
    if (input.key === 'Escape' && !input.meta && !input.control && !input.alt) {
      event.preventDefault()
      if (win.cancelDrag()) return
      hidePanel('escape')
    }
  })
  win.on('blur', () => {
    if (panel !== win || win.isDestroyed()) return
    const revision = showRevision
    if (pendingBlurTimer) { clearTimeout(pendingBlurTimer); pendingBlurTimer = null }
    pendingBlurTimer = setTimeout(() => {
      pendingBlurTimer = null
      try {
        if (revision !== showRevision || panel !== win || win.isDestroyed() || !win.isVisible()) return
        if (nativeInteractions.size > 0 || win.isFocused()) return
        if (Date.now() < blurGuardUntil) { focusPanel(win); return }
        if (win.webContents.isDevToolsOpened()) return
        hidePanel('blur')
      } catch (error) {
        logError('tray', `blur-hide failed: ${(error as Error).message}`)
      }
    }, BLUR_HIDE_DELAY_MS)
  })
  win.on('close', event => {
    // 面板只在退出时随应用销毁；其它情况下的关闭请求一律改成收起。
    event.preventDefault()
    hidePanel('explicit')
  })
  win.once('closed', () => {
    screen.removeListener('display-added', refit)
    screen.removeListener('display-metrics-changed', refit)
    screen.removeListener('display-removed', refit)
    if (panel === win) panel = null
    nativeInteractions.clear()
  })
  fit()
  panel = win
  win.loadRenderer()
  return win
}

/** 可见时面板里的卡片清单可以独立刷新，不重复创建窗口。 */
export async function refreshTrayPanel(): Promise<void> {
  if (!isTrayPanelVisible()) return
  const ok = await prepareTrayPanel()
  if (ok === null || !isTrayPanelVisible()) return
  if (!ok) { hidePanel('explicit'); return }
  relayoutTrayPanel()
  postTrayPanelEvent({ type: 'state', state: readTrayPanelState() })
}

function focusPanel(win: TrayPanelWindow): void {
  try { win.focus() } catch { /* 已销毁 */ }
  if (!win.webContents.isDestroyed()) win.webContents.focus()
}

/** 显示和跨屏移动都刷新失焦保护，避免旧屏的延迟回调收起刚移过来的窗口。 */
function presentPanel(win: TrayPanelWindow, revision: number): void {
  mainActivationGuardUntil = blurGuardUntil = Date.now() + SHOW_BLUR_GRACE_MS
  const maskFirstFrame = process.platform === 'win32' && !win.isVisible()
  if (maskFirstFrame) win.setOpacity(0)
  if (!win.isVisible()) win.showInactive()
  if (!win.isVisible()) throw new Error('Native panel could not be shown')
  win.commitVisible()
  // 系统显示窗口时可能重新分配所在屏幕，按点击位置再校准一次。
  relayoutTrayPanel()
  win.moveTop()
  const current = () => panel === win && !win.isDestroyed() && win.isVisible() && revision === showRevision
  const reveal = (): void => {
    if (!current()) return
    if (process.platform === 'win32') win.setOpacity(1)
    focusPanel(win)
  }
  if (maskFirstFrame) win.defer(reveal, 80)
  else reveal()
  const retry = (): void => {
    if (!current() || nativeInteractions.size || win.isFocused() || Date.now() > blurGuardUntil) return
    focusPanel(win)
  }
  win.defer(retry, 120)
  win.defer(retry, 320)
  logInfo('tray', `panel shown display=${currentAnchor?.displayId} edge=${currentAnchor?.edge} bounds=${JSON.stringify(win.getBounds())}`)
}

/** 同屏再次单击时收起，换屏时更新当前面板的目标位置。 */
export async function toggleTrayPanel(anchor: TrayAnchor): Promise<void> {
  const openedAt = performance.now()
  const created = !panel || panel.isDestroyed()
  const win = ensurePanel()
  const visible = win.isVisible()
  // macOS 点菜单栏可能先使面板失焦。连点时还要撤销正在准备的面板，避免松手后又弹出。
  const sameEntry = currentAnchor?.displayId === anchor.displayId && currentAnchor.edge === anchor.edge
  const mac = process.platform === 'darwin'
  const onScreen = visible && (mac || win.isFocused()) && screen.getDisplayMatching(win.getBounds()).id === anchor.displayId
  if (sameEntry && (onScreen || (mac && win.preparing))) {
    hidePanel('explicit')
    return
  }
  currentAnchor = anchor
  if (pendingBlurTimer) { clearTimeout(pendingBlurTimer); pendingBlurTimer = null }
  if (win.preparing) { relayoutTrayPanel(); return }
  const revision = ++showRevision
  const current = () => revision === showRevision && panel === win && !win.isDestroyed()
  try {
    if (!visible) {
      win.resumeRendering()
      const available = await prepareTrayPanel(openedAt)
      if (!current()) return
      if (!available) throw new Error('No available tray card entries')
      relayoutTrayPanel()
      const state = readTrayPanelState()
      const layout = win.waitForLayout(state.revision)
      postTrayPanelEvent({ type: 'state', state })
      const ready = await layout
      if (!current()) return
      if (!ready) throw new Error('Tray panel layout unavailable')
    }
    presentPanel(win, revision)
    if (!visible) {
      writeLog({ kind: 'performance', level: 'info', source: 'tray-panel',
        message: `面板${created ? '新建' : '复用'}，请求至原生显示 ${Math.round(performance.now() - openedAt)} 毫秒` })
      startTrayPanelQueries()
    }
  } catch (error) {
    if (!current()) return
    hidePanel('explicit')
    destroyTrayPanel()
    throw error
  }
}

export function hideTrayPanel(reason: 'escape' | 'explicit' = 'explicit'): void {
  if (!panel || panel.isDestroyed()) return
  hidePanel(reason)
}

/** 把主进程的事件送进面板渲染页；渲染页据此刻画卡片或把内容转给卡片子框。 */
export function postTrayPanelEvent(event: TrayPanelEvent): void {
  const win = panel
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
  try { win.webContents.send(IpcChannels.TrayPanelEvent, event) } catch { /* 页面可能正在销毁 */ }
}

/** 窗口销毁时取消当前等待，下一次点击会重建页面和卡片会话。 */
export function destroyTrayPanel(): void {
  showRevision++
  clearTimeout(preloadTimer)
  preloadTimer = undefined
  releaseTrayPanel()
  if (pendingBlurTimer) { clearTimeout(pendingBlurTimer); pendingBlurTimer = null }
  if (panel && !panel.isDestroyed()) panel.destroy()
  panel = null
  currentAnchor = undefined
}
