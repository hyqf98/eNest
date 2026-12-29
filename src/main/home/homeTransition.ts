/** 在主壳后预画同一首页，限时取帧。输入资格、路由校验和正式显示仍归首页管理器。 */
import { screen, type NativeImage, type WebContentsView } from 'electron'
import { getMainWindow, isViewAboveShell } from '@main/window/createShellWindow'
import { logWarn } from '@main/logs/logService'
import { SETTINGS_FRAME_BUDGET_MS } from '@shared/theme/settingsTransitionFrame'

const CAPTURE_BUDGET_MS = SETTINGS_FRAME_BUDGET_MS - 40
const MAX_CAPTURE_PIXELS = 16_777_216
const PAINT_SIGNAL_MS = 80

export interface FrameRequest {
  view: WebContentsView
  revision: number
  appearance: number
  tabsRevision: number
  prepaint: boolean
  navigation?: Promise<void>
  prepareFrame(): void
  available(): boolean
}

function hasContent(frame: NativeImage): boolean {
  if (frame.isEmpty()) return false
  const sample = frame.resize({ width: 64, height: 40, quality: 'good' }).toBitmap()
  return sample.some((value, index) => Math.abs(value - sample[index % 4]) > 2)
}

async function within<T>(work: Promise<T>, budget: number): Promise<T | null> {
  // 前一帧已经用完预算时直接降级。仍消费已发起请求的异常，避免负数计时器和未处理拒绝。
  if (budget <= 0) { void work.catch(() => undefined); return null }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work.catch(() => null),
      new Promise<null>(resolve => {
        timer = setTimeout(() => resolve(null), budget)
        timer.unref?.()
      }),
    ])
  } finally { clearTimeout(timer) }
}

async function wakeAndPaint(view: WebContentsView, deadline: number): Promise<boolean> {
  const contents = view.webContents
  contents.invalidate()
  void contents.capturePage({ x: 0, y: 0, width: 1, height: 1 }).catch(() => undefined)
  const painted = contents.executeJavaScript('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
  return await within(painted, Math.min(PAINT_SIGNAL_MS, deadline - performance.now())) === true
}

/** 被另一块视图完全盖住的 WebContentsView，原生层即使可见，Chromium 仍按「隐藏」处理：
 *  请求动画帧不跑、页面可见性为 hidden、capturePage 取不到帧。预画期间临时解除节流，
 *  离开预画状态（释放或正式显示）时恢复，首页切走后照旧不占后台。 */
function setPaintThrottling(view: WebContentsView, throttled: boolean): void {
  try {
    if (!view.webContents.isDestroyed()) view.webContents.setBackgroundThrottling(throttled)
  } catch { /* 渲染进程正在退出 */ }
}

export class HomeTransition {
  private staged?: WebContentsView
  private sample?: { revision: number; appearance: number; tabsRevision: number; content: boolean; matchesBounds(): boolean }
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
      setPaintThrottling(view, false)
      this.staged = view
      this.expiry = setTimeout(() => this.release(view), 2000)
      this.expiry.unref?.()
      return true
    } catch (error) {
      logWarn('home', `prepaint stage failed: ${(error as Error).message}`)
      try { view.setVisible(false); parent.addChildView(view) } catch { /* 窗口正在关闭 */ }
      return false
    }
  }

  private unstage(view: WebContentsView): boolean {
    if (this.staged !== view) return false
    clearTimeout(this.expiry)
    this.staged = undefined
    this.sample = undefined
    setPaintThrottling(view, true)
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
      if (!view.getVisible()) view.setVisible(true)
      if (this.isPresented(view)) return true
      logWarn('home', 'present failed: home view is not above the shell after showing')
    } catch (error) {
      logWarn('home', `present failed: ${(error as Error).message}`)
    }
    try { view.setVisible(false) } catch { /* 已销毁 */ }
    return false
  }

  async ensurePainted(request: FrameRequest): Promise<boolean> {
    const { view } = request
    if (!request.available() || !this.stage(view)) return false
    const sample = this.sample
    const sampled = sample?.revision === request.revision && sample.appearance === request.appearance
      && sample.tabsRevision === request.tabsRevision && sample.matchesBounds()
    if (sampled && sample.content) return true
    let sawBlank = sampled
    const deadline = performance.now() + CAPTURE_BUDGET_MS
    const current = () => this.staged === view && request.available()
    request.prepareFrame()
    for (let attempt = 0; attempt < 2 && performance.now() < deadline; attempt++) {
      const painted = await wakeAndPaint(view, deadline)
      if (!current()) return false
      const { width, height } = view.getBounds()
      if (width <= 0 || height <= 0) return false
      const sampleWidth = Math.min(width, attempt === 0 ? 1024 : 2048)
      const area = {
        x: attempt === 0 ? Math.floor((width - sampleWidth) / 2) : 0,
        y: 0, width: sampleWidth, height: Math.min(height, attempt === 0 ? 320 : 160),
      }
      const frame = await within(view.webContents.capturePage(area), deadline - performance.now())
      if (!current()) return false
      const bounds = view.getBounds()
      if (width !== bounds.width || height !== bounds.height) continue
      if (!frame || frame.isEmpty()) {
        if (painted && !sawBlank) return true
        continue
      }
      if (hasContent(frame)) return true
      sawBlank = true
    }
    if (request.available()) logWarn('home', `prepaint produced no frame within ${CAPTURE_BUDGET_MS}ms (blank sample: ${sawBlank})`)
    return false
  }

  capture(request: FrameRequest): Promise<ArrayBuffer | null> {
    const pending = this.flight
    if (pending) {
      if (pending.request.view === request.view && pending.request.revision === request.revision
        && pending.request.appearance === request.appearance && pending.request.tabsRevision === request.tabsRevision
        && pending.request.prepaint === request.prepaint) {
        pending.request.available = request.available
        return pending.result
      }
      pending.request.available = () => false
    }
    const deadline = performance.now() + CAPTURE_BUDGET_MS
    const result = within(this.readFrame(request, deadline), CAPTURE_BUDGET_MS).finally(() => {
      if (this.flight?.request === request) this.flight = undefined
    })
    this.flight = { request, result }
    return result
  }

  private async readFrame(request: FrameRequest, deadline: number): Promise<ArrayBuffer | null> {
    const { view, prepaint, navigation } = request
    if (navigation) await navigation
    const win = getMainWindow()
    if (!win || win.isDestroyed() || performance.now() >= deadline || !request.available()) return null
    const { width, height } = view.getBounds()
    const displayScale = () => screen.getDisplayMatching(win.getContentBounds()).scaleFactor
    const scale = displayScale()
    const zoom = view.webContents.getZoomFactor()
    if (width <= 0 || height <= 0 || width * height * scale * scale > MAX_CAPTURE_PIXELS) return null
    const matchesBounds = () => {
      if (win.isDestroyed() || view.webContents.isDestroyed()) return false
      const bounds = view.getBounds()
      return bounds.width === width && bounds.height === height && displayScale() === scale && view.webContents.getZoomFactor() === zoom
    }
    const current = () => performance.now() < deadline && request.available() && (!prepaint || this.staged === view) && matchesBounds()
    if (prepaint) {
      if (!this.stage(view)) return null
      request.prepareFrame()
    }
    for (let attempt = 0; attempt < (prepaint ? 2 : 1) && current(); attempt++) {
      if (prepaint) await wakeAndPaint(view, deadline)
      if (!current()) return null
      const frame = await view.webContents.capturePage()
      if (!current()) return null
      if (frame.isEmpty()) continue
      const size = frame.getSize()
      const ratio = Math.min(1, 1920 / size.width, 1200 / size.height)
      const image = ratio < 1 ? frame.resize({ width: Math.max(1, Math.round(size.width * ratio)), quality: 'good' }) : frame
      if (!current()) return null
      const content = hasContent(image)
      if (prepaint) this.sample = {
        revision: request.revision, appearance: request.appearance, tabsRevision: request.tabsRevision, content, matchesBounds
      }
      if (!content) continue
      const jpeg = image.toJPEG(92)
      if (!jpeg.byteLength || jpeg.byteLength > 2 * 1024 * 1024 || !current()) return null
      if (jpeg.buffer instanceof ArrayBuffer && jpeg.byteOffset === 0 && jpeg.byteLength === jpeg.buffer.byteLength) return jpeg.buffer
      return new Uint8Array(jpeg).buffer
    }
    return null
  }
}
