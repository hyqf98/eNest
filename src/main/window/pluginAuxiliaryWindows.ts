/**
 * 管理实例所属的辅助窗口和消息；只复用完全退役的插件私有会话槽，不继承旧窗口授权。
 *
 * 体量说明：窗口创建、会话隔离、捕获授权与消息通道共用同一份状态（会话槽、代次、窗口表），
 * 拆开会把同一批状态分散到多文件并需要跨文件互锁，因此按整块保留；渲染与资源已拆在
 * auxiliaryResources.ts、auxiliaryTopEdge.ts。
 */
import { createHash, randomUUID } from 'node:crypto'
import { BrowserWindow, ipcMain, screen, session, webContents, type Session, type IpcMainInvokeEvent } from 'electron'
import { IpcChannels } from '@shared/types/ipc'
import type { AuxiliaryContext, AuxiliaryEvent, AuxiliaryOpen, AuxiliaryUpdate, AuxiliaryWindowState } from '@shared/types/auxiliary'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { pluginHost } from '@main/plugin/PluginHost'
import { getRuntimeScope, type PluginRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { resolvePluginFile } from '@main/plugin/pluginPaths'
import { registerPluginProtocolForSession } from '@main/plugin/pluginProtocol'
import { resolveThemeTokens, themeTokensToInjectScript } from '@main/theme/resolveThemeCss'
import { assertCaptureDisplayCurrent, captureDisplaySource, claimShortcutScreen, pointerDisplay, resolveCaptureDisplay } from '@main/screen/screenService'
import { leaseSelectionEscape } from '@main/hotkey/hotkeyRegistry'
import { resolvePreload } from '@main/window/createShellWindow'
import { getAppPathsGeneration } from '@main/paths/pathsService'
import { placePluginWidget, readWidgetRect, resolveWidgetPlacement } from '@main/launcher/pluginWidgetPlacement'
import { resolveWindowIcon } from './applicationIcon'
import { isWaylandWindowSystem } from './linuxWindowSystem'
import { assertSurfaceSender, registerTrustedSurface } from '@main/ipc/ipcSecurity'
import { localFilesFromDrop } from '@main/plugin/localFiles'
import { onDocumentRetired, runHostRpc } from '@main/plugin/pluginInteractionPolicy'
import { attachTopEdge, topEdgeBounds } from './auxiliaryTopEdge'
import { createAuxiliaryResources } from './auxiliaryResources'
import { assertInteractive, assertInteractionEpoch, claimWidgetOpen, getInteractionEpoch, hasNonInteractiveLease, isIndexSyncActivation, isNonInteractive, isResidentActivation, grantAuxiliaryInteraction } from '@main/plugin/pluginInteractionPolicy'

interface Surface {
  id: string
  slot: number
  entry: string
  url: string
  scope: PluginRuntimeScope
  revision: string
  interactionEpoch: number
  win?: BrowserWindow
  session?: Session
  wcId?: number
  closed: boolean
  initial: unknown
  initialBytes: number
  contextRead: boolean
  display: AuxiliaryContext['display']
  capture?: { displayId: number; withAudio: boolean }
  transparent: boolean
  topmost: boolean
  placement: NonNullable<AuxiliaryOpen['placement']>
  streamSelection?: { signal: AbortSignal; confirmedAt?: number }
  releaseEscape?: () => void
  edge?: ReturnType<typeof attachTopEdge>
  resources?: ReturnType<typeof createAuxiliaryResources>
  acceptFileDrop: boolean
  dropping?: boolean
  widgetGestureAt?: number
  interaction: 'capture' | 'passthrough'
  detachDisplay?: () => void
  geometryTimer?: ReturnType<typeof setTimeout>
  captureRequest?: AbortController
  captureUsed: boolean
  /**
   * 打开即取流：创建窗口时调用方显式声明，宿主据此放宽「窗口内必须有第二次点击」。
   * 打开动作本身仍要过 assertInteractive，所以只有紧随用户手势的那一次能设上。
   */
  autoStartCapture: boolean
  release: () => void
  requestStart: number
  requests: number
  messageBytes: number
  timer?: ReturnType<typeof setTimeout>
}
const surfaces = new Map<string, Surface>()
const senders = new Map<number, Surface>()
// Electron retains Session objects until app exit. Reuse only fully retired, plugin-private slots.
const slots = new Map<string, Map<number, string>>()
let registered = false
const MAX_INITIAL = 32 * 1024 * 1024
const MAX_MESSAGE = 1024 * 1024
/** 自动开录只认窗口创建后这段时间内的首次取流：超过就要求用户亲手点击。 */
const AUTO_START_WINDOW_MS = 5000
const nextWidgetRequest = new WeakMap<PluginRuntimeScope, number>()

/** Bound opaque data without executing JSON hooks or retaining a serialized duplicate. */
export function auxiliaryPayloadBytes(value: unknown, max: number): number {
  const seen = new Set<object>()
  let bytes = 0, fields = 0
  const visit = (item: unknown, depth: number): void => {
    if (depth > 20 || ++fields > 50_000) throw new Error('Auxiliary payload structure limit reached')
    if (item == null || typeof item === 'boolean' || typeof item === 'number') bytes += 8
    else if (typeof item === 'string') bytes += Buffer.byteLength(item)
    else if (item instanceof ArrayBuffer) bytes += item.byteLength
    else if (ArrayBuffer.isView(item)) bytes += item.byteLength
    else if (typeof item === 'object') {
      if (seen.has(item)) throw new Error('Auxiliary payload must not contain cycles')
      if (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) throw new Error('Auxiliary payload must be plain data')
      seen.add(item)
      for (const [key, child] of Object.entries(item)) { bytes += Buffer.byteLength(key); visit(child, depth + 1) }
      seen.delete(item)
    } else throw new Error('Auxiliary payload is not serializable')
    if (bytes > max) throw new Error('Auxiliary payload byte limit reached')
  }
  visit(value, 0)
  return bytes
}
function current(surface: Surface, draining = false): boolean {
  return !surface.closed && surface.scope.isCurrent() && !surface.scope.drainSignal.aborted
    && (draining || (!surface.scope.isClosing && !surface.scope.signal.aborted))
    && pluginRegistry.getBuildRevision(surface.scope.owner.pluginId) === surface.revision
}
function requireOwner(pluginId: string): PluginRuntimeScope {
  const scope = getRuntimeScope(pluginId)
  if (!scope?.isCurrent() || scope.isClosing || scope.signal.aborted) throw new Error('Auxiliary owner is closing')
  return scope
}
function owned(pluginId: string, id: string): Surface {
  const surface = surfaces.get(id)
  if (!surface || surface.scope !== getRuntimeScope(pluginId) || !current(surface, true)) throw new Error('Auxiliary window not owned by this runtime')
  return surface
}
function publish(surface: Surface, event: AuxiliaryEvent): void {
  if (!surface.scope.isCurrent() || surface.scope.drainSignal.aborted) return
  // PluginHost removes closing entries before beforeClose. Deliver only to the captured incarnation.
  const owner = webContents.fromId(surface.scope.owner.wcId)
  try { if (owner && !owner.isDestroyed()) owner.send(IpcChannels.PluginEvent, event) } catch { /* Owner can exit between lookup and send. */ }
}
function close(surface: Surface): void {
  if (surface.closed) return
  surface.closed = true
  surface.captureRequest?.abort()
  releaseSelectionEscape(surface)
  surface.edge?.close(); surface.resources?.close()
  if (surface.timer) clearTimeout(surface.timer)
  if (surface.geometryTimer) clearTimeout(surface.geometryTimer)
  surface.detachDisplay?.()
  surface.initial = undefined
  surfaces.delete(surface.id)
  const win = surface.win
  if (surface.wcId !== undefined) senders.delete(surface.wcId)
  if (win && !win.isDestroyed()) win.destroy()
  surface.win = undefined
  const isolated = surface.session
  surface.session = undefined
  const releaseSlot = (): void => {
    const own = slots.get(surface.scope.owner.pluginId)
    if (own?.get(surface.slot) === surface.id) own.delete(surface.slot)
    if (!own?.size) slots.delete(surface.scope.owner.pluginId)
  }
  if (isolated) {
    for (const detach of [() => isolated.protocol.unhandle('enest'), () => isolated.webRequest.onBeforeRequest(null),
      () => isolated.webRequest.onHeadersReceived(null), () => isolated.setPermissionRequestHandler(null),
      () => isolated.setPermissionCheckHandler(null), () => isolated.setDevicePermissionHandler(null),
      () => isolated.setDisplayMediaRequestHandler(null), () => isolated.removeAllListeners()]) {
      try { detach() } catch { /* Native teardown can already be in progress. */ }
    }
    void Promise.allSettled([() => isolated.clearStorageData(), () => isolated.clearCache(), () => isolated.closeAllConnections()]
      .map(clear => Promise.resolve().then(clear))).finally(releaseSlot)
  } else releaseSlot()
  surface.release()
  publish(surface, { type: 'auxiliary.closed', windowId: surface.id })
}
function rate(surface: Surface, bytes: number): void {
  const now = Date.now()
  if (now - surface.requestStart >= 1000) { surface.requestStart = now; surface.requests = 0; surface.messageBytes = 0 }
  if (++surface.requests > 120 || (surface.messageBytes += bytes) > 8 * 1024 * 1024) throw new Error('Auxiliary message rate limit reached')
}
function fromEvent(event: IpcMainInvokeEvent, channel: string): Surface {
  assertSurfaceSender(event, channel)
  const surface = senders.get(event.sender.id)
  if (!surface || !current(surface, true) || !surface.win || surface.win.isDestroyed() || event.sender !== surface.win.webContents
    || event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== surface.url) throw new Error('Retired or foreign auxiliary sender')
  return surface
}
function viewportBounds(surface: Surface): Electron.Rectangle | undefined {
  return isWaylandWindowSystem() ? undefined : surface.win!.getContentBounds()
}
function windowState(surface: Surface): AuxiliaryWindowState {
  return { bounds: surface.win!.getBounds(), viewportBounds: viewportBounds(surface), display: surface.display, interaction: surface.interaction }
}
function publishGeometry(surface: Surface): void {
  clearTimeout(surface.geometryTimer)
  surface.geometryTimer = setTimeout(() => {
    if (!current(surface) || !surface.win || surface.win.isDestroyed()) return
    const state = windowState(surface)
    publish(surface, { type: 'auxiliary.changed', windowId: surface.id, state })
    surface.win.webContents.send(IpcChannels.AuxiliaryMessage, { type: 'enest:surface-changed', state })
  }, 80)
  surface.geometryTimer.unref?.()
}
function releaseSelectionEscape(surface: Surface): void {
  const release = surface.releaseEscape
  surface.releaseEscape = undefined
  release?.()
}
/** 全屏选区窗口在未获得焦点时可临时租用 Esc，避免用户必须先点一下选区才能退出。 */
function selectionOverlayCurrent(surface: Surface): boolean {
  return surface.placement === 'display' && surface.topmost && widgetWindowCurrent(surface)
}
function armSelectionEscape(surface: Surface, allowFocusFallback = true): void {
  const win = surface.win
  if (!win || win.isDestroyed() || surface.releaseEscape || win.isFocused() || !selectionOverlayCurrent(surface)) return
  const release = leaseSelectionEscape(() => {
    releaseSelectionEscape(surface)
    if (!win.isDestroyed() && !win.isFocused() && current(surface) && surface.interaction === 'capture') close(surface)
  })
  if (release) {
    surface.releaseEscape = release
    return
  }
  // 全局 Esc 不可用（例如 Wayland 或已被占用）时让选区取得焦点，页面自己的 Esc 处理仍可退出。
  if (allowFocusFallback) win.focus()
}
function setInteraction(surface: Surface, interaction: 'capture' | 'passthrough'): void {
  const win = surface.win!
  const passive = interaction === 'passthrough'
  if (passive) releaseSelectionEscape(surface)
  surface.interaction = interaction
  win.setIgnoreMouseEvents(passive)
  win.setFocusable(!passive)
  // macOS 的 BrowserWindow.blur() 走 Focus(false) 的 orderOut/orderBack，会把窗口隐藏并压到后面；
  // 选区交给控制条时看起来像选区被最小化或关闭。只收回可聚焦资格，由下一个窗口或关闭动作接管焦点。
  if (passive && win.isFocused() && process.platform !== 'darwin') win.blur()
}
function showInactive(surface: Surface): void {
  const win = surface.win!
  win.showInactive()
  armSelectionEscape(surface)
}
/**
 * macOS 的 Chromium 只在视图所属窗口为 key window 时应用网页光标。
 * 全屏选区以 focus:false 的非激活面板显示，初次不抢焦点；指针首次移入或按下时让面板成为 key window，
 * 面板不激活 eNest 或切换前台应用，选区页的 crosshair 等 CSS 光标和键盘处理才开始生效。
 */
function focusSelectionPanel(surface: Surface, mouseType: string): void {
  if (process.platform !== 'darwin' || (mouseType !== 'mouseMove' && mouseType !== 'mouseDown')) return
  const win = surface.win
  if (!win || win.isDestroyed() || win.isFocused() || surface.placement !== 'display' || surface.capture || surface.edge
    || surface.interaction !== 'capture') return
  win.focus()
}
function fitBounds(display: Electron.Display, overlay: boolean, previous: Electron.Rectangle, requested: AuxiliaryUpdate['bounds']): Electron.Rectangle {
  const area = overlay ? display.bounds : display.workArea
  const number = (value: number | undefined, fallback: number): number => typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
  const width = Math.max(overlay ? 1 : 80, Math.min(area.width, number(requested?.width, previous.width)))
  const height = Math.max(overlay ? 1 : 60, Math.min(area.height, number(requested?.height, previous.height)))
  return { width, height, x: Math.max(area.x, Math.min(area.x + area.width - width, number(requested?.x, previous.x))),
    y: Math.max(area.y, Math.min(area.y + area.height - height, number(requested?.y, previous.y))) }
}
function boundedWindowBounds(surface: Surface, requested: AuxiliaryUpdate['bounds']): Electron.Rectangle {
  const previous = surface.win!.getBounds()
  return fitBounds(screen.getDisplayMatching(previous), surface.placement === 'overlay', previous, requested)
}
export function registerAuxiliaryHandlers(): void {
  if (registered) return
  registered = true
  ipcMain.handle(IpcChannels.AuxiliaryContext, event => {
    const surface = fromEvent(event, IpcChannels.AuxiliaryContext)
    if (!current(surface)) throw new Error('Auxiliary owner is closing')
    rate(surface, 0)
    if (surface.contextRead) throw new Error('Auxiliary context was already consumed')
    surface.contextRead = true
    const result: AuxiliaryContext = { windowId: surface.id, data: surface.initial, display: surface.display, viewportBounds: viewportBounds(surface),
      ...(surface.edge ? { edgeMode: surface.edge.fallback ? 'window' as const : 'native' as const } : {}),
      ...(surface.capture ? { capture: { withAudio: surface.capture.withAudio } } : {}) }
    surface.initial = undefined
    return result
  })
  ipcMain.handle(IpcChannels.AuxiliaryPost, (event, data: unknown) => {
    const surface = fromEvent(event, IpcChannels.AuxiliaryPost)
    rate(surface, auxiliaryPayloadBytes(data, MAX_MESSAGE))
    publish(surface, { type: 'auxiliary.message', windowId: surface.id, data })
  })
  // 关闭只做收缩，不扩张任何能力：即使窗口所属的运行代次已经换代（插件重载后
  // current() 为假），也必须允许它自己关掉——否则屏幕上会留下点不动也关不掉的
  // 僵尸浮窗，而用户唯一能做的只有重启整个应用。
  ipcMain.handle(IpcChannels.AuxiliaryClose, event => {
    assertSurfaceSender(event, IpcChannels.AuxiliaryClose)
    const surface = senders.get(event.sender.id)
    if (!surface || surface.closed || !surface.win || surface.win.isDestroyed()
      || event.sender !== surface.win.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error('Retired or foreign auxiliary sender')
    close(surface)
    return true
  })
  ipcMain.handle(IpcChannels.AuxiliaryHitRegions, (event, regions) => {
    const surface = fromEvent(event, IpcChannels.AuxiliaryHitRegions); rate(surface, 0)
    if (!current(surface) || !surface.edge) throw new Error('非顶部表面')
    surface.edge.regions(regions)
  })
  ipcMain.handle(IpcChannels.AuxiliaryDrop, async (event, paths) => {
    const surface = fromEvent(event, IpcChannels.AuxiliaryDrop); rate(surface, 0)
    const check = (): void => { if (!current(surface) || !surface.acceptFileDrop || !surface.win?.isVisible() || surface.interaction !== 'capture') throw new Error('拖入表面已关闭') }
    check()
    if (surface.dropping) throw new Error('请先完成当前拖入确认')
    grantAuxiliaryInteraction(surface.scope); surface.dropping = true
    try { return await runHostRpc(surface.scope, () => localFilesFromDrop(surface.scope.owner.pluginId, paths, surface.win, check)) }
    finally { surface.dropping = false }
  })
  ipcMain.handle(IpcChannels.AuxiliaryPrepareDrag, (event, key) => {
    const surface = fromEvent(event, IpcChannels.AuxiliaryPrepareDrag); rate(surface, 0)
    if (!current(surface) || !surface.win?.isVisible() || !surface.resources) throw new Error('辅助窗口没有委派资源')
    return surface.resources.prepare(key)
  })
  ipcMain.handle(IpcChannels.AuxiliaryStartDrag, (event, key) => {
    const surface = fromEvent(event, IpcChannels.AuxiliaryStartDrag); rate(surface, 0)
    if (!current(surface) || !surface.resources || !surface.win?.isVisible() || surface.interaction !== 'capture') throw new Error('无法从该窗口拖出')
    grantAuxiliaryInteraction(surface.scope); return surface.resources.start(key, surface.win)
  })
  ipcMain.handle(IpcChannels.AuxiliaryPlaceWidget, async (event, rect: unknown) => {
    const surface = fromEvent(event, IpcChannels.AuxiliaryPlaceWidget); rate(surface, 0)
    const win = surface.win!, contents = win.webContents, scope = surface.scope
    const gesture = surface.widgetGestureAt
    surface.widgetGestureAt = undefined
    if (!canChooseWidget(surface) || !win.isFocused() || contents.focusedFrame !== contents.mainFrame || gesture === undefined
      || performance.now() - gesture > 750) throw new Error('请在可见的辅助窗口中点击或使用键盘放置小组件')
    const bounds = readWidgetRect(rect)
    if (performance.now() < (nextWidgetRequest.get(scope) ?? 0)) throw new Error('小组件选择过于频繁，请稍后再试')
    nextWidgetRequest.set(scope, performance.now() + 750)
    if (isWaylandWindowSystem()) return 'unavailable'
    const content = win.getContentBounds(), placement = resolveWidgetPlacement(content, bounds)
    const epoch = getInteractionEpoch(scope), root = getAppPathsGeneration(), frame = event.senderFrame
    const controller = new AbortController()
    const abort = () => controller.abort()
    const detach = onDocumentRetired(contents, scope.signal, abort)
    const sourceCurrent = (): boolean => {
      if (!widgetWindowCurrent(surface) || getInteractionEpoch(scope) !== epoch || getAppPathsGeneration() !== root
        || contents.mainFrame !== frame || frame.url !== surface.url) return false
      const latest = win.getContentBounds()
      if (latest.x !== content.x || latest.y !== content.y || latest.width !== content.width || latest.height !== content.height) return false
      try {
        const { displayId, bounds: currentBounds } = resolveWidgetPlacement(latest, bounds)
        const expected = placement.bounds
        return displayId === placement.displayId && currentBounds.x === expected.x && currentBounds.y === expected.y
          && currentBounds.width === expected.width && currentBounds.height === expected.height
      } catch { return false }
    }
    win.on('hide', abort); win.on('minimize', abort); win.on('move', abort); win.on('resize', abort)
    screen.on('display-removed', abort); screen.on('display-metrics-changed', abort); screen.on('display-added', abort)
    const timer = setTimeout(abort, 45_000)
    timer.unref?.()
    try { return await placePluginWidget(win, scope.owner.pluginId, placement, sourceCurrent, controller.signal) }
    finally {
      clearTimeout(timer); detach()
      win.removeListener('hide', abort); win.removeListener('minimize', abort); win.removeListener('move', abort); win.removeListener('resize', abort)
      screen.removeListener('display-removed', abort); screen.removeListener('display-metrics-changed', abort); screen.removeListener('display-added', abort)
    }
  })
}

function widgetWindowCurrent(surface: Surface): boolean {
  return current(surface) && pluginRegistry.isEnabled(surface.scope.owner.pluginId) && !hasNonInteractiveLease(surface.scope) && !isIndexSyncActivation(surface.scope)
    && !!surface.win && !surface.win.isDestroyed() && surface.win.isVisible() && !surface.win.isMinimized()
    && surface.interaction === 'capture' && !surface.capture && !surface.edge
}

function canChooseWidget(surface: Surface): boolean {
  return widgetWindowCurrent(surface) && !isNonInteractive(surface.scope)
}

/** 选择页已经让出鼠标，且同一运行代次刚收到点击或回车，才可交接一次取流。 */
function claimSelectedStream(scope: PluginRuntimeScope, displayId: number): boolean {
  for (const surface of surfaces.values()) {
    const selection = surface.streamSelection
    if (!selection || selection.signal.aborted || selection.confirmedAt === undefined || performance.now() - selection.confirmedAt > 2000
      || surface.scope !== scope || surface.interactionEpoch !== getInteractionEpoch(scope) || surface.display.id !== displayId
      || !current(surface) || surface.interaction !== 'passthrough' || !surface.win?.isVisible() || surface.win.isMinimized()) continue
    surface.streamSelection = undefined
    return true
  }
  return false
}

export async function openAuxiliaryWindow(pluginId: string, input: AuxiliaryOpen): Promise<{ windowId: string }> {
  const scope = requireOwner(pluginId)
  const passiveRestore = () => isResidentActivation(scope) && input?.focus === false && !input?.capture
    && (input?.placement !== 'display' || input?.interaction === 'passthrough')
  const widgetOpen = claimWidgetOpen(scope, input)
  const assertOpen = (): void => { if (widgetOpen) widgetOpen(); else if (!passiveRestore()) assertInteractive(scope) }
  assertOpen()
  const interactionEpoch = getInteractionEpoch(scope)
  const summary = pluginRegistry.get(pluginId), root = pluginRegistry.getRootPath(pluginId)
  if (!root || !summary || !input || typeof input.entry !== 'string' || !/^assets\/.+\.html$/.test(input.entry) || input.entry.length > 512) throw new Error('Auxiliary entry must be a local plugin HTML asset')
  const initialBytes = auxiliaryPayloadBytes(input.data, MAX_INITIAL)
  const own = [...surfaces.values()].filter(value => value.scope.owner.pluginId === pluginId)
  const ownSlots = slots.get(pluginId) ?? new Map<number, string>()
  if ([...slots.values()].reduce((sum, value) => sum + value.size, 0) >= 24 || ownSlots.size >= 8 || own.reduce((sum, value) => sum + value.initialBytes, 0) + initialBytes > 64 * 1024 * 1024
    || [...surfaces.values()].reduce((sum, value) => sum + value.initialBytes, 0) + initialBytes > 128 * 1024 * 1024) throw new Error('Auxiliary window resource limit reached')
  if (input.interaction !== undefined && !['capture', 'passthrough'].includes(input.interaction)) throw new Error('Invalid auxiliary interaction')
  if (input.capture && input.interaction === 'passthrough') throw new Error('Capture surfaces must be interactive')
  if (input.placement === 'top-edge' && (input.capture || input.alwaysOnTop !== true || input.interaction === 'passthrough')) throw new Error('顶部表面必须置顶且不能捕获屏幕')
  const overlay = input.placement === 'overlay'
  if (overlay && (input.focus !== false || input.capture || !input.bounds || ![input.bounds.x, input.bounds.y, input.bounds.width, input.bounds.height].every(Number.isFinite)
    || !(input.bounds.width! > 0 && input.bounds.height! > 0))) throw new Error('原位浮层需要有效范围且不能自动聚焦或采集')
  const parent = input.parentWindowId ? owned(pluginId, input.parentWindowId) : undefined
  if (parent && (!parent.win || parent.win.isDestroyed() || parent.capture)) throw new Error('Auxiliary parent unavailable')
  const display = resolveCaptureDisplay(input.capture
    ? input.capture.displayId ?? input.displayId
    : input.displayId ?? parent?.display.id ?? pointerDisplay().id)
  if (input.capture && !pluginHost.isPluginForeground(pluginId)) {
    if (input.capture.autoStart !== true || input.focus === false || input.visible === false || input.alwaysOnTop !== true
      || !claimShortcutScreen(scope, display.id, 'stream') && !claimSelectedStream(scope, display.id)) {
      throw new Error('Capture requires a foreground plugin or a confirmed screen shortcut')
    }
  }
  const inactiveSelection = input.placement === 'display' && !input.capture && input.interaction === 'capture' && input.focus === false
  const selectionSignal = inactiveSelection ? claimShortcutScreen(scope, display.id, 'select-stream') : undefined
  if (inactiveSelection && !selectionSignal) claimShortcutScreen(scope, display.id, 'snapshot')
  const id = randomUUID()
  let slot = 0
  while (ownSlots.has(slot)) slot++
  ownSlots.set(slot, id); slots.set(pluginId, ownSlots)
  const surface: Surface = { id, slot, entry: input.entry, url: `enest://plugin/${pluginId}/${input.entry.split('/').map(encodeURIComponent).join('/')}?auxiliary=${id}`,
    scope, revision: pluginRegistry.getBuildRevision(pluginId), interactionEpoch, closed: false, initial: input.data, initialBytes, contextRead: false,
    display: { id: display.id, ...display.bounds, scaleFactor: display.scaleFactor },
    ...(input.capture ? { capture: { displayId: display.id, withAudio: input.capture.withAudio === true } } : {}),
    transparent: input.transparent === true, topmost: input.alwaysOnTop === true,
    placement: input.placement === 'display' || input.placement === 'top-edge' || input.placement === 'overlay' ? input.placement : 'window', acceptFileDrop: input.acceptFileDrop === true,
    streamSelection: selectionSignal ? { signal: selectionSignal } : undefined,
    interaction: input.interaction ?? 'capture', captureUsed: false,
    // autoStart 只是「不需要窗口内第二次点击」，打开动作本身已过 assertInteractive，
    // 同时要求前台插件或本次屏幕快捷键的单次授权。
    autoStartCapture: input.capture?.autoStart === true,
    release: () => {}, requestStart: 0, requests: 0, messageBytes: 0 }
  surfaces.set(id, surface)
  // 自动开录的时间窗从「窗口真正开始加载」算起，包含加载与主题注入耗时。
  const openedAt = Date.now()
  const releaseActivity = scope.acquireActivity('auxiliary window')
  const abort = (): void => close(surface)
  const detach = scope.addDisposer(abort)
  scope.drainSignal.addEventListener('abort', abort, { once: true })
  let released = false
  surface.release = () => { if (!released) { released = true; detach(); scope.drainSignal.removeEventListener('abort', abort); releaseActivity() } }
  try {
    if (!await resolvePluginFile(root, input.entry, summary.devSource === true)) throw new Error('Auxiliary entry not found or unsafe')
    if (!current(surface)) throw new Error('Auxiliary owner changed')
    if (surface.placement === 'display' || surface.capture) assertCaptureDisplayCurrent(display)
    if (!widgetOpen && !passiveRestore()) assertInteractionEpoch(scope, interactionEpoch)
    assertOpen()
    if (parent && !current(parent)) throw new Error('Auxiliary parent retired')
    const isolated = session.fromPartition(`enest-auxiliary-${createHash('sha256').update(pluginId).digest('hex')}-${slot}`, { cache: false })
    surface.session = isolated
    if (input.resources !== undefined) {
      surface.resources = createAuxiliaryResources(scope, id, () => current(surface))
      surface.resources.assign(input.resources)
    }
    registerPluginProtocolForSession(isolated, pluginId, root, surface.resources?.respond)
    const captureAllowed = (): boolean => !!surface.capture && current(surface)
      && !isNonInteractive(scope) && getInteractionEpoch(scope) === interactionEpoch
      && !!surface.win?.isVisible() && surface.win.isFocused()
    isolated.setPermissionRequestHandler((contents, permission, callback, details) => callback(contents === surface.win?.webContents && permission === 'display-capture' && details.isMainFrame && details.requestingUrl === surface.url && captureAllowed()))
    isolated.setPermissionCheckHandler((contents, permission, _origin, details) => contents === surface.win?.webContents && permission === 'display-capture' && details.isMainFrame && details.requestingUrl === surface.url && captureAllowed())
    isolated.setDevicePermissionHandler(() => false)
    isolated.setDisplayMediaRequestHandler((request, callback) => {
      // 自动开录的窗口由打开它的那次点击带动：只要窗口刚创建完、用户还没有按键或点击，
      // 就把它当作同一手势的延续。仍要求 capture 表面、可见、聚焦、会话当前有效。
      const freshAutoStart = surface.autoStartCapture && !surface.captureUsed && Date.now() - openedAt < AUTO_START_WINDOW_MS
      // 拒绝一律回 null：getDisplayMedia 以 AbortError 结束。回 {} 会被 Electron 当成
      // 「要了视频却没给视频」，页面只看到一句 TypeError「Invalid capture constraints」，看不出原因。
      const deny = (reason?: string): void => {
        if (reason) {
          const win = surface.win
          // getDisplayMedia 只会把失败折叠成 AbortError/NotAllowedError，缺哪项条件看不出来；
          // 能说明原因的拒绝额外回一条消息，页面据此提示用户。
          if (win && !win.isDestroyed()) win.webContents.send(IpcChannels.AuxiliaryMessage, { type: 'enest:capture-failed', message: reason })
        }
        callback(null)
      }
      if (!captureAllowed() || surface.captureUsed || surface.captureRequest || (!request.userGesture && !freshAutoStart) || request.frame !== surface.win?.webContents.mainFrame || request.frame?.url !== surface.url || !request.videoRequested) {
        deny(!captureAllowed() ? '采集窗口未获得前台焦点，请重新开始' : undefined); return
      }
      const controller = new AbortController()
      surface.captureRequest = controller
      void runHostRpc(scope, async () => {
        const source = await captureDisplaySource(pluginId, surface.capture!.displayId, surface.win!, controller.signal)
        surface.captureRequest = undefined
        if (!captureAllowed() || surface.captureUsed || request.frame !== surface.win?.webContents.mainFrame) { deny(); return }
        surface.captureUsed = true
        if (surface.timer) { clearTimeout(surface.timer); surface.timer = undefined }
        callback({ video: source, ...(surface.capture!.withAudio && request.audioRequested ? { audio: 'loopback' as const } : {}) })
      }).catch((error: unknown) => {
        surface.captureRequest = undefined
        deny(error instanceof Error ? error.message : '无法获取屏幕画面，请重新录制')
      })
    }, { useSystemPicker: false })
    isolated.on('will-download', event => event.preventDefault())
    isolated.on('file-system-access-restricted', (_event, _details, callback) => callback('deny'))
    isolated.webRequest.onBeforeRequest((details, callback) => {
      const prefix = `enest://plugin/${pluginId}/assets/`
      const ours = details.webContentsId === surface.win?.webContents.id
      const local = details.url.startsWith(prefix) && !details.url.includes('?') && !details.url.includes('#')
      const allowed = details.resourceType === 'mainFrame' ? details.url === surface.url : surface.resources?.allows(details.url, details.resourceType) || ['script', 'stylesheet', 'image', 'font', 'xhr', 'media'].includes(details.resourceType) && (local || /^(data:|blob:)/.test(details.url))
      callback({ cancel: !current(surface, true) || !ours || !['GET', 'HEAD'].includes(details.method) || !allowed })
    })
    isolated.webRequest.onHeadersReceived((details, callback) => {
      const headers = { ...details.responseHeaders }
      for (const name of Object.keys(headers)) if (name.toLowerCase() === 'content-security-policy') delete headers[name]
      headers['Content-Security-Policy'] = ["default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; font-src 'self'; connect-src 'self' data: blob:; frame-src 'none'; child-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"]
      if (surface.resources) headers['Content-Security-Policy'][0] = headers['Content-Security-Policy'][0].replace('img-src ', 'img-src enest://aux-resource ').replace('media-src ', 'media-src enest://aux-resource ')
      callback({ responseHeaders: headers })
    })
    const area = display.workArea, requested = input.bounds ?? {}, fullscreen = input.placement === 'display'
    // macOS 全屏选区、原位贴图、顶部表面和采集控制条使用非激活面板：显示与聚焦只让窗口成为 key window，
    // 不激活 eNest，也不切换空间或触发其他应用的收起动画。普通交互窗口仍按常规窗口激活。
    const macPanel = process.platform === 'darwin' && (fullscreen || overlay || surface.capture !== undefined || surface.placement === 'top-edge')
    const bounds = fitBounds(display, overlay, { width: 360, height: 270, x: area.x, y: area.y + 80 }, requested)
    if (!Number.isFinite(requested.x)) bounds.x = Math.floor(area.x + (area.width - bounds.width) / 2)
    // acceptFirstMouse：macOS 上非活动窗口的第一次鼠标按下默认只用来激活窗口、
    // 不会派发给页面。悬浮球/工具栏这类 surface 用 showInactive 显示（不抢前台焦点），
    // 少了这一项第一次点击就"没反应"，用户必须先点一下激活、再点一次才生效。
    const windowOptions = {
      ...(fullscreen ? display.bounds : bounds),
      ...(fullscreen || overlay ? { roundedCorners: false, ...(process.platform === 'darwin' ? { enableLargerThanScreen: true } : {}) } : {}),
      title: String(input.title ?? '').slice(0, 200), frame: false, transparent: surface.transparent,
      ...(surface.placement === 'top-edge' ? topEdgeBounds(display) : {}),
      ...(macPanel ? { type: 'panel' } : {}),
      resizable: !fullscreen && input.resizable === true, movable: !fullscreen && input.movable !== false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: input.alwaysOnTop === true, hasShadow: false, show: false,
      acceptFirstMouse: true,
      ...(parent?.win ? { parent: parent.win } : {})
    } as Electron.BrowserWindowConstructorOptions & { acceptFirstMouse?: boolean }
    const win = new BrowserWindow({
      ...windowOptions,
      icon: resolveWindowIcon(),
      webPreferences: { session: isolated, preload: resolvePreload('auxiliaryPreload.js'), sandbox: true, contextIsolation: true,
        nodeIntegration: false, webSecurity: true, backgroundThrottling: !surface.capture, spellcheck: false, navigateOnDragDrop: false }
    })
    surface.win = win
    // 选区在未聚焦时靠全局 Esc 退出；一旦拿到焦点，页面自己的按键处理接管，交还全局键。
    // 再次失焦且选区仍可见时重新租用；隐藏、最小化或关闭必须释放，避免占住用户全局 Esc。
    win.on('focus', () => releaseSelectionEscape(surface))
    win.on('blur', () => { if (!surface.closed) armSelectionEscape(surface, false) })
    win.on('hide', () => releaseSelectionEscape(surface))
    win.on('minimize', () => releaseSelectionEscape(surface))
    setInteraction(surface, surface.interaction)
    registerTrustedSurface(win.webContents, 'auxiliary', surface.url)
    if (surface.placement === 'top-edge') surface.edge = attachTopEdge(win, display, next => {
      surface.display = { id: next.id, ...next.bounds, scaleFactor: next.scaleFactor }; publishGeometry(surface)
    })
    // Overlay controls must be able to stay visible on the desktop without
    // appearing in the capture they drive. Apply before the window is shown:
    // Electron documents that the exclusion takes effect on the next composition.
    if (input.contentProtection === true) win.setContentProtection(true)
    surface.wcId = win.webContents.id
    senders.set(win.webContents.id, surface)
    const grantInput = (): void => {
      if (!current(surface) || !win.isVisible() || surface.interaction === 'passthrough') return
      try { grantAuxiliaryInteraction(scope) } catch { /* A concurrent noninteractive lease never inherits a gesture. */ }
    }
    let widgetMouseDown = 0, widgetSpaceDown = false
    const widgetFocused = (): boolean => canChooseWidget(surface) && win.isFocused() && win.webContents.focusedFrame === win.webContents.mainFrame
    const clearWidgetGesture = (): void => { surface.widgetGestureAt = undefined; widgetMouseDown = 0; widgetSpaceDown = false }
    win.on('blur', clearWidgetGesture)
    win.on('hide', clearWidgetGesture)
    win.webContents.on('did-start-navigation', clearWidgetGesture)
    // 按下与拖动都续期：一次拖动可能持续数秒（拖动窗口/连续绘制），
    // 只在 mouseDown 授权 2 秒会让后续 setBounds / 手势在拖到一半时被拒。
    win.webContents.on('before-mouse-event', (_event, mouse) => {
      if (mouse.type === 'mouseDown' || mouse.type === 'mouseMove' && !surface.edge) grantInput()
      focusSelectionPanel(surface, mouse.type)
      if (mouse.type === 'mouseDown' || mouse.type === 'mouseUp') surface.edge?.hold(mouse.type === 'mouseDown')
      if (mouse.type === 'mouseDown') {
        clearWidgetGesture()
        if (mouse.button === 'left' && canChooseWidget(surface)) widgetMouseDown = performance.now()
      } else if (mouse.type === 'mouseUp' && mouse.button === 'left') {
        if (surface.streamSelection && widgetMouseDown && widgetWindowCurrent(surface)) {
          grantInput()
          surface.streamSelection.confirmedAt = performance.now()
        }
        if (widgetMouseDown && performance.now() - widgetMouseDown <= 1500 && widgetFocused()) surface.widgetGestureAt = performance.now()
        widgetMouseDown = 0
      }
    })
    win.webContents.on('before-input-event', (_event, key) => {
      if (key.type === 'keyUp' && key.key === ' ') {
        if (widgetSpaceDown && widgetFocused()) surface.widgetGestureAt = performance.now()
        widgetSpaceDown = false
      }
      if (key.type !== 'keyDown' || key.isAutoRepeat) return
      grantInput()
      clearWidgetGesture()
      if (!key.isComposing && (key.key === 'Enter' || key.key === ' ') && widgetFocused()) {
        surface.widgetGestureAt = performance.now()
        if (surface.streamSelection && key.key === 'Enter') surface.streamSelection.confirmedAt = performance.now()
        widgetSpaceDown = key.key === ' '
      }
    })
    // 选区页自己处理 Escape（编辑文字时先退出输入，否则取消选区）。宿主只在渲染进程失联时兜底让出桌面，
    // 不能抢在页面之前把窗口切成穿透，否则聚焦状态下的选区既收不到按键又无法再点击。
    win.on('unresponsive', () => {
      if (surface.placement !== 'display' || surface.capture || !current(surface)) return
      setInteraction(surface, 'passthrough')
      publishGeometry(surface)
    })
    if (input.alwaysOnTop) win.setAlwaysOnTop(true, surface.edge ? 'floating' : 'screen-saver')
    if (process.platform === 'darwin') {
      // 默认的进程类型转换会隐藏 Dock 并切换前台/后台类型，桌面窗口和 Dock 会短暂收起再出现，
      // 截屏/录屏时看起来像误触了其他程序的最小化或关闭。面板的 collectionBehavior 已覆盖跨空间与全屏，
      // 这里统一跳过转换；仍保留 focus:false 与顶部面板原有的跳过规则。
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: macPanel || input.focus === false })
    }
    if (fullscreen) win.setBounds(display.bounds)
    if (overlay) win.setBounds(bounds)
    win.on('move', () => publishGeometry(surface))
    win.on('resize', () => publishGeometry(surface))
    const displayChanged = (_event: Electron.Event, changedDisplay: Electron.Display, metrics?: string[]): void => {
      if (!current(surface) || win.isDestroyed()) return
      if ((fullscreen || surface.capture) && changedDisplay.id !== surface.display.id) return
      if (metrics?.every(metric => metric === 'workArea') && (fullscreen || surface.capture)) return
      const nextDisplay = screen.getAllDisplays().find(item => item.id === surface.display.id) ?? pointerDisplay()
      if (surface.edge) { surface.edge.update(nextDisplay); return }
      if (surface.capture) { close(surface); return }
      // A changed screen must never leave a stale full-screen mouse interceptor behind.
      if (surface.placement === 'display') { surface.streamSelection = undefined; setInteraction(surface, 'passthrough') }
      surface.display = { id: nextDisplay.id, ...nextDisplay.bounds, scaleFactor: nextDisplay.scaleFactor }
      win.setBounds(surface.placement === 'display' ? nextDisplay.bounds : boundedWindowBounds(surface, {}))
      publishGeometry(surface)
    }
    screen.on('display-removed', displayChanged)
    screen.on('display-metrics-changed', displayChanged)
    surface.detachDisplay = () => { screen.removeListener('display-removed', displayChanged); screen.removeListener('display-metrics-changed', displayChanged) }
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    win.webContents.on('will-attach-webview', event => event.preventDefault())
    win.webContents.on('will-navigate', event => { event.preventDefault(); close(surface) })
    win.webContents.on('will-frame-navigate', event => { event.preventDefault(); close(surface) })
    win.webContents.on('will-redirect', event => { event.preventDefault(); close(surface) })
    win.webContents.once('render-process-gone', () => close(surface))
    win.webContents.once('preload-error', () => close(surface))
    win.once('closed', () => close(surface))
    surface.timer = setTimeout(() => close(surface), 15_000)
    surface.timer.unref?.()
    await win.loadURL(surface.url)
    if (!current(surface)) throw new Error('Auxiliary window closed during loading')
    // themeAware 插件的辅助窗口与主视图同源注入主题 Token（悬浮工具栏等 chrome 跟随壳主题）。
    if (summary.ui.themeAware && !win.webContents.isDestroyed()) {
      await win.webContents.executeJavaScript(
        themeTokensToInjectScript(resolveThemeTokens(summary.ui.preferredColorScheme), { transparent: surface.transparent })
      ).catch(() => { /* renderer may close during theme injection */ })
    }
    if (!widgetOpen && !passiveRestore()) assertInteractionEpoch(scope, interactionEpoch)
    assertOpen()
    // 加载与主题注入都是异步的：期间捕获窗口可能已随实例换代被回收，只有实例仍有效才继续。
    if (surface.capture && !current(surface)) throw new Error('Auxiliary capture owner was revoked')
    clearTimeout(surface.timer); surface.timer = undefined
    if (surface.capture && !surface.captureUsed) {
      surface.timer = setTimeout(() => close(surface), 120_000)
      surface.timer.unref?.()
    }
    if (input.visible !== false || surface.capture) {
      if (input.focus === false || surface.interaction === 'passthrough') showInactive(surface)
      else { win.show(); win.focus() }
    }
    return { windowId: id }
  } catch (error) { close(surface); throw error }
}
export function sendAuxiliaryMessage(pluginId: string, id: string, data: unknown, options?: AuxiliaryUpdate): void {
  const surface = owned(pluginId, id)
  if (surface.edge && (options?.interaction || options?.bounds)) throw new Error('顶部表面的几何由宿主管理')
  if (options?.interaction !== undefined && !['capture', 'passthrough'].includes(options.interaction)) throw new Error('Invalid auxiliary interaction')
  if (options?.visible === true || options?.focus === true || options?.interaction === 'capture' || options?.bounds) assertInteractive(surface.scope)
  if (options?.interaction && surface.capture) throw new Error('Capture interaction cannot change')
  rate(surface, auxiliaryPayloadBytes(data, MAX_MESSAGE))
  if (options?.resources !== undefined) {
    if (!current(surface) || !surface.resources) throw new Error('此窗口未启用资源委派')
    surface.resources.assign(options.resources)
  }
  if (options?.interaction) setInteraction(surface, options.interaction)
  if (options?.bounds) {
    if (surface.placement === 'display') throw new Error('Display surface bounds are host controlled')
    surface.win!.setBounds(boundedWindowBounds(surface, options.bounds))
  }
  if (options?.visible === true) surface.edge?.followPointer()
  surface.win!.webContents.send(IpcChannels.AuxiliaryMessage, data)
  if (options?.visible === false) surface.win!.hide()
  else if ((options?.visible === true || options?.focus === true) && !surface.scope.isClosing) {
    if (options?.focus === false || surface.interaction === 'passthrough') {
      if (!surface.edge || !surface.win!.isVisible()) showInactive(surface)
    } else { surface.win!.show(); surface.win!.focus() }
  }
  if (options?.interaction || options?.bounds) publishGeometry(surface)
}

/** 主题变更广播：themeAware 插件的辅助窗口与主视图同步刷新 Token（宿主 setTheme / 系统明暗切换时由 PluginHost 调用）。 */
export function broadcastAuxiliaryTheme(): void {
  for (const surface of surfaces.values()) {
    const ui = pluginRegistry.get(surface.scope.owner.pluginId)?.ui
    if (!ui?.themeAware || surface.closed || !surface.win || surface.win.isDestroyed()) continue
    void surface.win.webContents.executeJavaScript(
      themeTokensToInjectScript(resolveThemeTokens(ui.preferredColorScheme), { transparent: surface.transparent })
    ).catch(() => { /* renderer may close during theme injection */ })
  }
}

/** Only an already-visible, current auxiliary of this owner may anchor native dialogs. */
export function getAuxiliaryDialogParent(pluginId: string): BrowserWindow | undefined {
  const candidates = [...surfaces.values()].filter(surface => surface.scope === getRuntimeScope(pluginId) && current(surface)
    && surface.win && !surface.win.isDestroyed() && surface.win.isVisible() && surface.interaction !== 'passthrough')
  return (candidates.find(surface => surface.win!.isFocused()) ?? candidates.at(-1))?.win
}
export function closeAuxiliaryWindow(pluginId: string, id: string): boolean {
  const surface = surfaces.get(id)
  if (!surface) return false
  const scope = getRuntimeScope(pluginId)
  if (surface.scope !== scope) throw new Error('Auxiliary window not owned by this runtime')
  close(surface); return true
}
export function listAuxiliaryWindows(pluginId: string): Array<{ windowId: string; entry: string }> {
  const scope = requireOwner(pluginId)
  return [...surfaces.values()].filter(value => value.scope === scope && current(value)).map(value => ({ windowId: value.id, entry: value.entry }))
}
export function disposeAuxiliaryWindows(): void { for (const surface of [...surfaces.values()]) close(surface) }
/**
 * 回收某一代运行时遗留的辅助窗口。
 *
 * 插件重载会让 buildRevision 换代（invalidateBuildRevision），而已经打开的悬浮球/
 * 画布窗口仍挂在旧 revision 上。它们此后既不能收发消息（fromEvent 判 current 失败，
 * 报「Retired or foreign auxiliary sender」），也不会被新的插件实例收养——
 * 屏幕上就是一颗点不动、关不掉的僵尸球。换代时主动回收，把这些窗口清干净。
 */
export function closeStaleAuxiliaryWindows(pluginId: string): void {
  for (const surface of [...surfaces.values()]) {
    if (surface.scope.owner.pluginId === pluginId && !current(surface, true)) close(surface)
  }
}
/** 宿主主动回收某一代的捕获页或置顶页（如插件停用、实例换代时由宿主调用）。 */
export function revokeAuxiliaryCapture(pluginId: string): void {
  for (const surface of [...surfaces.values()]) if (surface.scope.owner.pluginId === pluginId && surface.capture) close(surface)
}
export function revokeAuxiliaryTopmost(pluginId: string): void {
  for (const surface of [...surfaces.values()]) if (surface.scope.owner.pluginId === pluginId && surface.topmost && !surface.capture) close(surface)
}
export function getAuxiliaryMemoryOwners(): Array<{ pluginId: string; generation: number; wcId: number }> {
  return [...surfaces.values()].filter(surface => surface.wcId !== undefined && !surface.closed)
    .map(surface => ({ pluginId: surface.scope.owner.pluginId, generation: surface.scope.owner.generation, wcId: surface.wcId! }))
}
export function getAuxiliaryDiagnostics() {
  return { windows: surfaces.size, captureWindows: [...surfaces.values()].filter(surface => surface.capture).length,
    reservedSlots: [...slots.values()].reduce((sum, value) => sum + value.size, 0),
    payloadReservationBytes: [...surfaces.values()].reduce((sum, surface) => sum + surface.initialBytes, 0) }
}
