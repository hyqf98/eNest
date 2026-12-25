/**
 * 水滴屏的原生窗口。
 *
 * 消息或任务到达时在当前屏幕顶部显示，退场完成后隐藏。原生窗口贴合卡片，
 * 页面使用稳定的测量宽度，避免收起后内容无法重新展开。窗口可直接接收第一次点击。
 *
 * macOS 用非激活面板：显示时只让窗口成为 key window，不激活 eNest、不切换桌面空间。
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BaseWindow, screen, WebContentsView, type WebContents } from 'electron'
import { registerTrustedSurface } from '@main/ipc/ipcSecurity'
import { IpcChannels } from '@shared/types/ipc'
import type { DropletEvent } from '@shared/types/droplet'
import { isWaylandWindowSystem } from './linuxWindowSystem'
import { DROPLET_IDLE_HEIGHT, DROPLET_IDLE_WIDTH, DROPLET_WINDOW_HEIGHT, DROPLET_WINDOW_WIDTH, dropletLayout } from '@shared/droplet/geometry'
import { SHELL_PARTITION } from '@shared/shell/application'
import { ensureShellSessionProtocol } from '@main/plugin/pluginProtocol'
import { logError, logInfo, logWarn } from '@main/logs/logService'
import { resolveWindowIcon } from './applicationIcon'
import { resolvePreload } from './createShellWindow'

/** 短时间内连续来消息可复用文档，长时间空闲释放原生视图。 */
const IDLE_RELEASE_MS = 15_000
/** 隐藏后多久恢复渲染节流。 */
const HIDDEN_FRAME_SETTLE_MS = 120
/** Wayland 拿不到全局指针位置，交给系统选择显示器。 */
const wayland = isWaylandWindowSystem()

/** 窗口层的事件；由接入模块注入，避免窗口层反向依赖服务层而被划进按需加载的代码块。 */
export interface DropletWindowHooks {
  /** 只要还有内容，异步加载完成后才能显示。 */
  hasContent?: () => boolean
  onEscape?: () => void
  onRendererGone?: () => void
}
let hooks: DropletWindowHooks = {}
export function setDropletWindowHooks(next: DropletWindowHooks): void { hooks = next }

class DropletWindow extends BaseWindow {
  readonly shellView: WebContentsView
  readonly webContents: Electron.WebContents
  private measured = false
  private resolveReady?: (ready: boolean) => void
  private readonly layoutReady = new Promise<boolean>(resolve => { this.resolveReady = resolve })
  private rendering: 'hidden' | 'visible' = 'hidden'
  private readonly timers = new Set<ReturnType<typeof setTimeout>>()

  constructor() {
    super({
      icon: resolveWindowIcon(),
      width: DROPLET_WINDOW_WIDTH, height: DROPLET_WINDOW_HEIGHT, show: false, frame: false,
      resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      // 置顶必须是构造参数：显示后再改级别在 macOS 26/27 会原生崩溃（见 Quick）。
      // 透明窗口必须关掉系统阴影：macOS 上带阴影的透明窗口会让显卡占用翻几倍。
      skipTaskbar: true, alwaysOnTop: true, transparent: true, hasShadow: false,
      // 非活动窗口的第一次点击默认只用来激活、不派发给页面；水滴不抢前台激活，必须收下这一下。
      acceptFirstMouse: true,
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      roundedCorners: false, backgroundColor: '#00000000', title: 'eNest 水滴屏'
    })
    this.shellView = new WebContentsView({ webPreferences: {
      preload: resolvePreload('dropletPreload.js'), contextIsolation: true,
      nodeIntegration: false, sandbox: true, partition: SHELL_PARTITION,
      backgroundThrottling: true
    } })
    this.shellView.setBackgroundColor('#00000000')
    this.webContents = this.shellView.webContents
    // 水滴由页面自行裁切。直接挂载到窗口，首次加载前就给出非零尺寸；同尺寸移动不会触发 resize。
    this.contentView.addChildView(this.shellView)
    this.shellView.setBounds({ x: 0, y: 0, width: DROPLET_WINDOW_WIDTH, height: DROPLET_WINDOW_HEIGHT })
    this.once('closed', () => {
      this.clearTimers()
      this.resolveReady?.(false)
      if (!this.webContents.isDestroyed()) this.webContents.close({ waitForBeforeUnload: false })
    })
  }

  loadRenderer(): void {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    const file = join(app.getAppPath(), 'out', 'renderer', 'droplet.html')
    const url = devUrl
      ? new URL('droplet.html', devUrl.endsWith('/') ? devUrl : `${devUrl}/`).href
      : pathToFileURL(file).href
    registerTrustedSurface(this.webContents, 'droplet', url)
    this.webContents.once('destroyed', () => this.resolveReady?.(false))
    this.webContents.on('preload-error', (_event, _path, error) => {
      logError('droplet', `preload failed: ${error.message}`)
      this.resolveReady?.(false)
    })
    this.webContents.on('console-message', details => {
      if (details.level === 'error') logError('droplet', `renderer: ${details.message.slice(0, 400)}`)
    })
    void (devUrl ? this.webContents.loadURL(url) : this.webContents.loadFile(file))
      .catch(error => {
        if (!this.isDestroyed()) logError('droplet', `renderer load failed: ${String(error)}`)
        this.resolveReady?.(false)
      })
  }

  /** 主文档加载完成时 React 可能仍没有内容。只认当前页面第一次有效的布局回执。 */
  markMeasured(): void {
    if (this.measured) return
    this.measured = true
    this.resolveReady?.(true)
    this.resolveReady = undefined
  }

  async waitForLayout(): Promise<boolean> {
    if (this.measured) return true
    const timer = setTimeout(() => this.resolveReady?.(false), 6000)
    try { return await this.layoutReady } finally { clearTimeout(timer) }
  }

  /** 隐藏期间页面被节流；重新显示前恢复渲染。 */
  resumeRendering(): void {
    this.clearTimers()
    if (this.rendering === 'hidden' && !this.webContents.isDestroyed()) this.webContents.setBackgroundThrottling(false)
    this.rendering = 'visible'
  }
  suspendIfHidden(): void {
    if (this.rendering === 'hidden' || this.isDestroyed() || this.isVisible()) return
    this.rendering = 'hidden'
    this.defer(() => {
      if (!this.isVisible() && !this.webContents.isDestroyed()) this.webContents.setBackgroundThrottling(true)
    }, HIDDEN_FRAME_SETTLE_MS)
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

let window_: DropletWindow | null = null
/** 同一窗口只允许一条待显示流程。开关关闭会销毁窗口，让旧流程失效。 */
let presenting: { win: DropletWindow; result: Promise<boolean> } | undefined
let displayId: number | undefined
let contentSize = { width: DROPLET_IDLE_WIDTH, height: DROPLET_IDLE_HEIGHT }

function fit(win: DropletWindow): void {
  const display = screen.getAllDisplays().find(item => item.id === displayId) ?? screen.getPrimaryDisplay()
  displayId = display.id
  const { window: bounds, view } = dropletLayout(display.workArea, contentSize)
  const previous = win.getBounds()
  if (previous.x !== bounds.x || previous.y !== bounds.y || previous.width !== bounds.width || previous.height !== bounds.height) {
    win.setBounds(bounds, false)
  }
  // 视口始终能容纳最长正文，原生窗只露出正中间正在显示的一块。无需轮询鼠标或切换穿透。
  win.shellView.setBounds(view)
}

function ensureWindow(): DropletWindow {
  if (window_ && !window_.isDestroyed()) return window_
  ensureShellSessionProtocol()
  const win = new DropletWindow()
  if (process.platform === 'darwin') {
    // 跳过进程类型转换：否则 Dock 会短暂收起再出现。面板自身的 collectionBehavior 已覆盖跨空间与全屏。
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  } else {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  }
  win.webContents.on('render-process-gone', (_event, details) => {
    if (window_ !== win || win.isDestroyed()) return
    logError('droplet', `render-process-gone: ${details.reason} exitCode=${details.exitCode}`)
    destroyDropletWindow()
    hooks.onRendererGone?.()
  })
  // 收起态没有键盘交互；展开态按 Esc 收回。桥本身没有键盘能力，由主进程兜底，
  // 具体收回什么交给 hooks（窗口层不反向依赖服务层）。
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat || input.isComposing) return
    if (input.key === 'Escape' && !input.meta && !input.control && !input.alt) {
      event.preventDefault()
      try { hooks.onEscape?.() } catch { /* 收回失败不应影响窗口 */ }
    }
  })
  const refit = (): void => { if (window_ === win && !win.isDestroyed() && win.isVisible()) fit(win) }
  screen.on('display-metrics-changed', refit)
  screen.on('display-added', refit)
  screen.on('display-removed', refit)
  win.once('closed', () => {
    screen.removeListener('display-metrics-changed', refit)
    screen.removeListener('display-added', refit)
    screen.removeListener('display-removed', refit)
    if (window_ !== win) return
    window_ = null
    resetPlacementState()
  })
  window_ = win
  win.loadRenderer()
  return win
}

/** 先等受信任的水滴文档完成布局，再显示，失败后下一次使用全新窗口。 */
async function showWhenReady(win: DropletWindow): Promise<boolean> {
  win.resumeRendering()
  const ready = await win.waitForLayout()
  if (window_ !== win || win.isDestroyed()) return false
  if (!ready || win.webContents.isDestroyed()) {
    logError('droplet', 'renderer did not report a usable layout')
    destroyDropletWindow()
    return false
  }
  // 任务可能在首屏绘制之前已经结束。
  if (!hooks.hasContent?.()) { hideDropletWindow(); return false }
  fit(win)
  // Windows 透明窗首次合成可能带有旧帧，等内容区绘制再亮起。
  const maskFirstFrame = process.platform === 'win32'
  if (maskFirstFrame) win.setOpacity(0)
  win.showInactive()
  win.moveTop()
  if (maskFirstFrame) win.defer(() => win.setOpacity(1), 80)
  logInfo('droplet', `shown bounds=${JSON.stringify(win.getBounds())}`)
  return win.isVisible()
}

/** 每次从隐藏状态恢复时跟随鼠标选屏。展示期间保持位置，手动预览可以重新选屏。 */
export async function presentDropletWindow(preview = false): Promise<boolean> {
  const win = ensureWindow()
  if ((preview || !win.isVisible()) && !wayland) displayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
  fit(win)
  if (win.isVisible()) {
    if (preview) win.moveTop()
    return true
  }
  if (presenting?.win === win) return presenting.result
  const result = showWhenReady(win)
  presenting = { win, result }
  try { return await result }
  catch (error) {
    if (window_ === win) destroyDropletWindow()
    throw error
  } finally {
    if (presenting?.win === win) presenting = undefined
  }
}

/** 完成收回后才隐藏。下一次显示会撤销这次延迟回收。 */
export function hideDropletWindow(): void {
  const win = window_
  if (!win || win.isDestroyed() || hooks.hasContent?.()) return
  if (win.isVisible()) {
    win.hide()
    logInfo('droplet', 'hidden after last item')
  }
  win.suspendIfHidden()
  win.defer(() => {
    if (window_ === win && !hooks.hasContent?.() && !win.isVisible()) destroyDropletWindow()
  }, IDLE_RELEASE_MS)
}

/** 重开窗口时，旧页面的上报不能作为新窗口的就绪确认或点击请求。 */
export function ownsDropletDocument(sender: WebContents): boolean {
  return !!window_ && !window_.isDestroyed() && window_.webContents === sender && !sender.isDestroyed()
}

/** 尺寸只在转场首尾更新，动画期间保留新旧内容所需的较大范围。 */
export function setDropletHitRegion(measured: unknown): void {
  const win = window_
  if (!win || win.isDestroyed() || !measured || typeof measured !== 'object') return
  const { width, height, finished } = measured as { width?: unknown; height?: unknown; finished?: unknown }
  if (typeof width !== 'number' || typeof height !== 'number' || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
  const next = finished === true || !win.isVisible() ? { width, height } : {
    width: Math.max(width, contentSize.width), height: Math.max(height, contentSize.height)
  }
  if (next.width !== contentSize.width || next.height !== contentSize.height) {
    contentSize = next
    fit(win)
  }
  win.markMeasured()
}

/** 上一次记日志时的内容概况；内容没变时不重复记，避免活动进度每 200 毫秒刷一条。 */
let lastStateSummary = ''

/** 把主进程的状态送进渲染页；展开与否、显示哪条消息都在这份状态里。 */
export function postDropletEvent(event: DropletEvent): void {
  const win = window_
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
  try {
    win.webContents.send(IpcChannels.DropletEvent, event)
    if (event.type === 'progress') return
    const { state } = event
    const summary = `messages=${state.messages.length} activities=${state.activities.length} expanded=${state.expanded}`
    if (summary !== lastStateSummary) {
      lastStateSummary = summary
      logInfo('droplet', `state #${state.revision} sent: ${summary}`)
    }
  } catch (error) { logWarn('droplet', `state send failed: ${String(error)}`) }
}

export function isDropletWindowVisible(): boolean {
  return !!window_ && !window_.isDestroyed() && window_.isVisible()
}

/** 关掉开关或退出时销毁窗口。 */
export function destroyDropletWindow(): void {
  const win = window_
  window_ = null
  presenting = undefined
  if (win && !win.isDestroyed()) win.destroy()
  resetPlacementState()
}

/** 窗口没了，命中区域与所在屏的记忆一并清掉；下次出现时重新按指针所在屏定位。 */
function resetPlacementState(): void {
  contentSize = { width: DROPLET_IDLE_WIDTH, height: DROPLET_IDLE_HEIGHT }
  displayId = undefined
  lastStateSummary = ''
}
