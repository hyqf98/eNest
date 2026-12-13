/** 在主壳后预画同一首页，限时取帧。输入资格、路由校验和正式显示仍归首页管理器。 */
import { screen, type WebContentsView } from 'electron'
import { getMainWindow, isViewAboveShell } from '@main/window/createShellWindow'
import { SETTINGS_FRAME_BUDGET_MS } from '@shared/theme/settingsTransitionFrame'

const CAPTURE_BUDGET_MS = SETTINGS_FRAME_BUDGET_MS - 40
const MAX_CAPTURE_PIXELS = 16_777_216

interface FrameRequest {
  view: WebContentsView
  revision: number
  prepaint: boolean
  navigation?: Promise<void>
  prepareFrame(): void
  available(): boolean
}

export class HomeTransition {
  private staged?: WebContentsView
  private expiry?: ReturnType<typeof setTimeout>
  private flight?: { request: FrameRequest; result: Promise<ArrayBuffer | null> }

  private stage(view: WebContentsView): boolean {
    if (this.staged === view) return true
    const win = getMainWindow()
    if (this.staged || !win || win.isDestroyed() || !win.contentView.children.includes(view)) return false
    const parent = win.contentView
    try {
      if (view.getVisible()) return false
      parent.removeChildView(view)
      parent.addChildView(view, 0)
      if (parent.children[0] !== view) throw new Error('Home underlay unavailable')
      view.setVisible(true)
      if (!view.getVisible()) throw new Error('Home underlay hidden')
      this.staged = view
      this.expiry = setTimeout(() => this.release(view), 2000)
      this.expiry.unref?.()
      return true
    } catch {
      try { view.setVisible(false); parent.addChildView(view) } catch { /* 窗口正在关闭 */ }
      return false
    }
  }

  private unstage(view: WebContentsView): boolean {
    if (this.staged !== view) return false
    clearTimeout(this.expiry)
    this.staged = undefined
    return true
  }

  release(view: WebContentsView): void {
    if (!this.unstage(view)) return
    try { view.setVisible(false) } catch { /* 窗口正在关闭 */ }
  }

  isPresented(view: WebContentsView): boolean {
    try { return !view.webContents.isDestroyed() && view.getVisible() && isViewAboveShell(view) }
    catch { return false }
  }

  present(view: WebContentsView): boolean {
    this.unstage(view)
    try {
      if (!isViewAboveShell(view)) {
        const win = getMainWindow()
        if (!win || win.isDestroyed()) throw new Error('Main window unavailable')
        win.contentView.addChildView(view)
      }
      view.setVisible(true)
      if (this.isPresented(view)) return true
    } catch { /* 窗口正在关闭 */ }
    try { view.setVisible(false) } catch { /* 已销毁 */ }
    return false
  }

  capture(request: FrameRequest): Promise<ArrayBuffer | null> {
    const pending = this.flight
    if (pending) return pending.request.view === request.view && pending.request.revision === request.revision
      && pending.request.prepaint === request.prepaint ? pending.result : Promise.resolve(null)
    const deadline = performance.now() + CAPTURE_BUDGET_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const result = Promise.race([
      this.readFrame(request, deadline).catch(() => null),
      new Promise<null>(resolve => {
        timer = setTimeout(() => resolve(null), CAPTURE_BUDGET_MS)
        timer.unref?.()
      }),
    ]).finally(() => {
      clearTimeout(timer)
      this.flight = undefined
    })
    this.flight = { request, result }
    return result
  }

  private async readFrame({ view, prepaint, navigation, prepareFrame, available }: FrameRequest, deadline: number): Promise<ArrayBuffer | null> {
    if (navigation) await navigation
    const win = getMainWindow()
    if (!win || win.isDestroyed() || performance.now() >= deadline || !available()) return null
    const { width, height } = view.getBounds()
    const displayScale = () => screen.getDisplayMatching(win.getContentBounds()).scaleFactor
    const scale = displayScale()
    const zoom = view.webContents.getZoomFactor()
    if (width <= 0 || height <= 0 || width * height * scale * scale > MAX_CAPTURE_PIXELS) return null
    const current = () => {
      if (performance.now() >= deadline || !available() || win.isDestroyed() || (prepaint && this.staged !== view)) return false
      const bounds = view.getBounds()
      return bounds.width === width && bounds.height === height && displayScale() === scale && view.webContents.getZoomFactor() === zoom
    }
    if (prepaint) {
      if (!this.stage(view)) return null
      await view.webContents.capturePage({ x: 0, y: 0, width: 1, height: 1 })
      if (!current()) return null
      prepareFrame()
      // 仅内置首页预画：小图唤醒合成器，实际绘制仍等该页的两帧，给主壳解码留出余量。
      await view.webContents.executeJavaScript('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
      if (!current()) return null
    }
    const frame = await view.webContents.capturePage()
    if (!current() || frame.isEmpty()) return null
    const size = frame.getSize()
    const ratio = Math.min(1, 1920 / size.width, 1200 / size.height)
    const image = ratio < 1 ? frame.resize({ width: Math.max(1, Math.round(size.width * ratio)), quality: 'good' }) : frame
    if (!current()) return null
    const jpeg = image.toJPEG(92)
    if (!jpeg.byteLength || jpeg.byteLength > 2 * 1024 * 1024 || !current()) return null
    if (jpeg.buffer instanceof ArrayBuffer && jpeg.byteOffset === 0 && jpeg.byteLength === jpeg.buffer.byteLength) return jpeg.buffer
    return new Uint8Array(jpeg).buffer
  }
}
