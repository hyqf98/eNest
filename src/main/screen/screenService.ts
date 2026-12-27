/** 提供通用原生屏幕采集，并验证显示器身份与抓取大小；区域选择和呈现由插件决定。 */
import { desktopCapturer, nativeImage, screen } from 'electron'
import { writeLog } from '@main/logs/logService'
import { getRuntimeScope, type PluginRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { getInteractionEpoch, hasNonInteractiveLease, interactionError, interactionErrorCode, isNonInteractive } from '@main/plugin/pluginInteractionPolicy'
import { assertSystemPermission, showScreenPermissionGuide, systemPermissionSnapshot, tryClaimScreenPromptAttempt } from '@main/plugin/systemPermissionService'
import { isWaylandWindowSystem } from '@main/window/linuxWindowSystem'
import type { PluginShortcutContribution } from '@shared/types/plugin/contributions'
import type { ScreenBounds, ScreenCaptureResult } from '@shared/types/plugin/screen'

/**
 * 实例仍在运行才能继续采集。同步执行，便于在等待系统授权前后各核对一次，
 * 避免等待期间插件停用、重载或退出后旧调用落到新实例上。
 */
function authorized(pluginId: string): PluginRuntimeScope {
  const scope = getRuntimeScope(pluginId)
  if (!scope?.isCurrent() || scope.isClosing || scope.signal.aborted) throw new Error('Capture owner is closing')
  return scope
}
export function resolveCaptureDisplay(displayId?: number): Electron.Display {
  if (displayId === undefined) return screen.getPrimaryDisplay()
  const display = Number.isSafeInteger(displayId) && screen.getAllDisplays().find(item => item.id === displayId)
  if (!display) throw new Error('Display unavailable')
  return display
}
export function pointerDisplay(): Electron.Display {
  return isWaylandWindowSystem() ? screen.getPrimaryDisplay() : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
}
export function assertCaptureDisplayCurrent(display: Electron.Display): void {
  const next = resolveCaptureDisplay(display.id)
  const before = display.bounds, after = next.bounds
  if (before.x !== after.x || before.y !== after.y || before.width !== after.width || before.height !== after.height
    || display.scaleFactor !== next.scaleFactor || display.rotation !== next.rotation) throw new Error('Display changed during capture')
}
export function listCaptureDisplays(pluginId: string) {
  const scope = getRuntimeScope(pluginId)
  if (!scope?.isCurrent() || scope.isClosing) throw new Error('Display owner is closing')
  const primaryId = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map(display => ({ id: display.id, bounds: display.bounds, workArea: display.workArea, scaleFactor: display.scaleFactor, primary: display.id === primaryId }))
}
/** macOS 授权已打开但本次进程仍拿不到画面时，通常是系统要求授权后重新启动应用。 */
const SCREEN_RESTART_HINT = '屏幕录制授权已开启，但系统还没有放行 eNest 读取画面，请完全退出并重新打开 eNest 后再试。'

/**
 * 读取屏幕来源。macOS 上先查状态再决定是否调用 desktopCapturer：
 * Electron 45 的 getSources 内部会调用 CGRequestScreenCaptureAccess()，未授权时每次调用都可能再弹系统询问；
 * 只有首次尚未询问的状态才允许真正调用一次，之后统一由设置引导和授权卡片处理。
 */
async function readDisplaySource(display: Electron.Display, thumbnailSize: Electron.Size): Promise<Electron.DesktopCapturerSource> {
  if (process.platform === 'darwin') {
    const before = await systemPermissionSnapshot('screen')
    if (before.status !== 'granted' && before.status !== 'unknown') {
      const canPrompt = before.status === 'not-determined' && tryClaimScreenPromptAttempt()
      if (!canPrompt) throw interactionError('permission-denied', before.reason || '请授权屏幕录制后重新拍摄')
    }
  }
  let sources: Electron.DesktopCapturerSource[]
  try {
    sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize })
  } catch (error) {
    if (process.platform === 'darwin') {
      const { status, reason } = await systemPermissionSnapshot('screen')
      if (status !== 'granted' && status !== 'unknown') {
        throw interactionError('permission-denied', reason || '请按系统提示授权屏幕录制后重新拍摄')
      }
    }
    throw error
  }
  if (process.platform === 'darwin') {
    const { status, reason } = await systemPermissionSnapshot('screen')
    if (status !== 'granted' && status !== 'unknown') {
      throw interactionError('permission-denied', reason || '请授权屏幕录制后重新拍摄')
    }
  }
  assertCaptureDisplayCurrent(display)
  const source = sources.find(item => item.display_id === String(display.id))
  if (!source) {
    if (process.platform === 'darwin' && sources.length === 0) throw interactionError('permission-denied', SCREEN_RESTART_HINT)
    throw new Error('Requested display source unavailable')
  }
  return source
}
export async function captureDisplaySource(pluginId: string, displayId: number, parent: Electron.BrowserWindow, request: AbortSignal): Promise<Electron.DesktopCapturerSource> {
  const scope = authorized(pluginId)
  const signal = AbortSignal.any([scope.signal, request])
  const display = resolveCaptureDisplay(displayId)
  await assertSystemPermission(pluginId, 'screen', '录屏', signal, parent)
  signal.throwIfAborted()
  if (authorized(pluginId) !== scope) throw new Error('Capture owner changed')
  assertCaptureDisplayCurrent(display)
  let source: Electron.DesktopCapturerSource
  try {
    source = await readDisplaySource(display, { width: 1, height: 1 })
  } catch (error) {
    if (interactionErrorCode(error) === 'permission-denied' && !isNonInteractive(pluginId)) showScreenPermissionGuide()
    throw error
  }
  signal.throwIfAborted()
  if (authorized(pluginId) !== scope) throw new Error('Capture owner changed')
  return source
}

/** 单次原生截图允许的最大像素数（约 4000 万，8K 多屏拼接仍有余量）。 */
const MAX_CAPTURE_PIXELS = 40_000_000

function checkCaptureSize({ width, height }: Electron.Size): void {
  if (width <= 0 || height <= 0 || width * height > MAX_CAPTURE_PIXELS) throw new Error('Native capture pixel limit exceeded')
}

export interface ShortcutScreen {
  mode: NonNullable<PluginShortcutContribution['screen']>
  display: Electron.Display
}

function displayPixels(display: Electron.Display): Electron.Size {
  return { width: Math.round(display.bounds.width * display.scaleFactor), height: Math.round(display.bounds.height * display.scaleFactor) }
}

async function readFrame(display: Electron.Display): Promise<Electron.NativeImage> {
  const thumbnailSize = displayPixels(display)
  checkCaptureSize(thumbnailSize)
  const source = await readDisplaySource(display, thumbnailSize)
  if (source.thumbnail.isEmpty()) {
    if (process.platform === 'darwin') {
      const { status } = await systemPermissionSnapshot('screen')
      if (status === 'granted') throw interactionError('permission-denied', SCREEN_RESTART_HINT)
    }
    throw new Error('Requested display capture unavailable')
  }
  return source.thumbnail
}

interface ShortcutGrant extends ShortcutScreen {
  signal: AbortSignal
  current(): boolean
  frame?: Promise<Electron.NativeImage | undefined>
  snapshot?: 'capturing' | 'ready'
}

const shortcutGrants = new WeakMap<PluginRuntimeScope, ShortcutGrant>()

/** 已获系统授权才在按键时预取。只保留目标屏的内存图，插件仍须在本次命令内亲自调用 capture。 */
export function prepareShortcutScreen(shortcut: ShortcutScreen, signal: AbortSignal, guard: () => boolean) {
  const valid = () => !signal.aborted && guard()
  let frame = shortcut.mode === 'snapshot' ? systemPermissionSnapshot('screen').then(permission => {
    if (permission.status === 'granted' && valid()) return readFrame(shortcut.display)
    return undefined
  }) : undefined
  void frame?.catch(() => {})
  return (scope: PluginRuntimeScope): (() => void) => {
    const epoch = getInteractionEpoch(scope)
    const current = () => valid() && scope.isCurrent() && !scope.isClosing && getInteractionEpoch(scope) === epoch
      && !hasNonInteractiveLease(scope) && !isNonInteractive(scope)
    if (!current()) throw new Error('快捷键已失效，请重新操作')
    assertCaptureDisplayCurrent(shortcut.display)
    const grant: ShortcutGrant = { ...shortcut, signal, current, frame }
    frame = undefined
    shortcutGrants.set(scope, grant)
    return () => {
      grant.frame = undefined
      if (shortcutGrants.get(scope) === grant) shortcutGrants.delete(scope)
    }
  }
}

/** 原生按键只授权一个同屏窗口。选区还要等用户在可见窗口内确认，不能凭移动鼠标取流。 */
export function claimShortcutScreen(scope: PluginRuntimeScope, displayId: number, mode: ShortcutScreen['mode']): AbortSignal | undefined {
  const grant = shortcutGrants.get(scope)
  if (!grant || grant.mode !== mode || grant.display.id !== displayId || !grant.current()) return undefined
  if (mode === 'snapshot' && grant.snapshot !== 'ready') return undefined
  assertCaptureDisplayCurrent(grant.display)
  shortcutGrants.delete(scope)
  return grant.signal
}

function capturePixels(thumbnail: Electron.NativeImage, reference: Electron.Size, bounds?: ScreenBounds): ScreenCaptureResult {
  const [scaleFactor = 1] = thumbnail.getScaleFactors().sort((left, right) => right - left)
  let image = thumbnail
  if (scaleFactor !== 1) {
    const png = thumbnail.toPNG({ scaleFactor })
    if (png.length < 24) throw new Error('Requested display capture unavailable')
    const size = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
    checkCaptureSize(size)
    if (!bounds) return { dataUrl: `data:image/png;base64,${png.toString('base64')}`, ...size }
    image = nativeImage.createFromBuffer(png, { scaleFactor: 1 })
  }
  const size = image.getSize(1)
  checkCaptureSize(size)
  if (!bounds) return { dataUrl: image.toDataURL({ scaleFactor: 1 }), ...size }
  const projectAxis = (start: number, length: number, displayPixels: number, imagePixels: number) => {
    const first = Math.max(0, start), last = Math.min(displayPixels, start + length)
    if (last <= first) throw new Error('Capture bounds outside display')
    const from = Math.min(imagePixels - 1, Math.round(first * imagePixels / displayPixels))
    return { from, length: Math.max(1, Math.round(last * imagePixels / displayPixels) - from) }
  }
  const horizontal = projectAxis(bounds.x, bounds.width, reference.width, size.width)
  const vertical = projectAxis(bounds.y, bounds.height, reference.height, size.height)
  const crop = { x: horizontal.from, y: vertical.from, width: horizontal.length, height: vertical.length }
  return { dataUrl: image.crop(crop).toDataURL({ scaleFactor: 1 }), width: crop.width, height: crop.height }
}

// 每个运行实例只记录第一帧耗时，避免长截图为每一帧写日志。
const timedCaptures = new WeakSet<PluginRuntimeScope>()

export async function captureScreen(pluginId: string, opts?: { displayId?: number; bounds?: ScreenBounds }): Promise<ScreenCaptureResult & { displayId: number }> {
  const scope = authorized(pluginId)
  const startedAt = performance.now()
  const pending = shortcutGrants.get(scope)
  const grant = pending?.mode === 'snapshot' && pending.display.id === opts?.displayId && !pending.snapshot ? pending : undefined
  if (grant && !grant.current()) throw new Error('快捷键已失效，请重新操作')
  const pendingFrame = grant?.frame
  if (grant) {
    grant.snapshot = 'capturing'
    grant.frame = undefined
  }
  const release = scope.acquireActivity('native screen capture')
  try {
    const signal = grant ? AbortSignal.any([scope.signal, grant.signal]) : scope.signal
    await assertSystemPermission(pluginId, 'screen', '截图', signal)
    const authorizedAt = performance.now()
    if (authorized(pluginId) !== scope || grant && !grant.current()) throw new Error('Capture owner changed')
    const display = resolveCaptureDisplay(opts?.displayId)
    const bounds = opts?.bounds
    if (bounds && (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) || bounds.width < 1 || bounds.height < 1)) throw new Error('Capture bounds invalid')
    if (grant) assertCaptureDisplayCurrent(grant.display)
    let frame: Electron.NativeImage
    try {
      frame = await pendingFrame ?? await readFrame(display)
    } catch (error) {
      if (interactionErrorCode(error) === 'permission-denied' && !isNonInteractive(pluginId)) showScreenPermissionGuide()
      throw error
    }
    if (authorized(pluginId) !== scope || grant && !grant.current()) throw new Error('Capture owner changed')
    assertCaptureDisplayCurrent(display)
    const frameAt = performance.now()
    const result = capturePixels(frame, displayPixels(display), bounds)
    if (!timedCaptures.has(scope)) {
      timedCaptures.add(scope)
      writeLog({ kind: 'performance', level: 'info', source: 'screen-capture', pluginId,
        message: `首次截图，权限检查 ${Math.round(authorizedAt - startedAt)} 毫秒，等待画面 ${Math.round(frameAt - authorizedAt)} 毫秒，图片编码 ${Math.round(performance.now() - frameAt)} 毫秒` })
    }
    if (grant) grant.snapshot = 'ready'
    return { ...result, displayId: display.id }
  } finally { release() }
}
