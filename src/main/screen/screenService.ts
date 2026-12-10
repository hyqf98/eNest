/** 提供通用原生屏幕采集，并验证显示器身份与抓取大小；区域选择和呈现由插件决定。 */
import { desktopCapturer, nativeImage, screen } from 'electron'
import { getRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { assertSystemPermission } from '@main/plugin/systemPermissionService'
import type { ScreenBounds, ScreenCaptureResult } from '@shared/types/plugin/screen'

/**
 * 实例仍在运行才能继续采集。同步执行，便于在等待系统授权前后各核对一次，
 * 避免等待期间插件停用、重载或退出后旧调用落到新实例上。
 */
function authorized(pluginId: string): void {
  const scope = getRuntimeScope(pluginId)
  if (!scope?.isCurrent() || scope.isClosing || scope.signal.aborted) throw new Error('Capture owner is closing')
}
export function resolveCaptureDisplay(displayId?: number): Electron.Display {
  if (displayId === undefined) return screen.getPrimaryDisplay()
  const display = Number.isSafeInteger(displayId) && screen.getAllDisplays().find(item => item.id === displayId)
  if (!display) throw new Error('Display unavailable')
  return display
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
  return screen.getAllDisplays().map(display => ({ id: display.id, bounds: display.bounds, workArea: display.workArea, scaleFactor: display.scaleFactor, primary: display.id === screen.getPrimaryDisplay().id }))
}
export async function captureDisplaySource(pluginId: string, displayId?: number): Promise<Electron.DesktopCapturerSource> {
  const scope = getRuntimeScope(pluginId)
  authorized(pluginId)
  await assertSystemPermission(pluginId, 'screen', '录屏')
  authorized(pluginId)
  const display = resolveCaptureDisplay(displayId)
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
  authorized(pluginId)
  if (getRuntimeScope(pluginId) !== scope) throw new Error('Capture owner changed')
  assertCaptureDisplayCurrent(display)
  const source = sources.find(item => item.display_id === String(display.id))
  if (!source) throw new Error('Requested display source unavailable')
  return source
}

/** 单次原生截图允许的最大像素数（约 4000 万，8K 多屏拼接仍有余量）。 */
const MAX_CAPTURE_PIXELS = 40_000_000

function checkCaptureSize({ width, height }: Electron.Size): void {
  if (width <= 0 || height <= 0 || width * height > MAX_CAPTURE_PIXELS) throw new Error('Native capture pixel limit exceeded')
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

export async function captureScreen(pluginId: string, opts?: { displayId?: number; bounds?: ScreenBounds }): Promise<ScreenCaptureResult & { displayId: number }> {
  authorized(pluginId)
  await assertSystemPermission(pluginId, 'screen', '截图')
  authorized(pluginId)
  const scope = getRuntimeScope(pluginId)!
  const release = scope.acquireActivity('native screen capture')
  try {
    const display = resolveCaptureDisplay(opts?.displayId)
    const reference = { width: Math.round(display.bounds.width * display.scaleFactor), height: Math.round(display.bounds.height * display.scaleFactor) }
    checkCaptureSize(reference)
    const bounds = opts?.bounds
    if (bounds && (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) || bounds.width < 1 || bounds.height < 1)) throw new Error('Capture bounds invalid')
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: reference })
    authorized(pluginId)
    if (getRuntimeScope(pluginId) !== scope) throw new Error('Capture owner changed')
    assertCaptureDisplayCurrent(display)
    const source = sources.find(item => item.display_id === String(display.id))
    if (!source || source.thumbnail.isEmpty()) throw new Error('Requested display capture unavailable')
    return { ...capturePixels(source.thumbnail, reference, bounds), displayId: display.id }
  } finally { release() }
}
