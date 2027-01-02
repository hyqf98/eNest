/** 以原生浮层呈现按设置定位的通知卡片；只有卡片命中区拦截鼠标，不遮住整个插件。 */
import { app, BaseWindow, nativeTheme, Notification, shell, WebContentsView, type View, type WebContents, type WebPreferences } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IpcChannels } from '@shared/types/ipc'
import { SHELL_PARTITION } from '@shared/shell/application'
import { TITLEBAR_HEIGHT } from '@shared/window/chrome'
import { normalizeNotification, NOTIFICATION_QUEUE_LIMIT, pluginErrorText, safeNotificationLink, systemNotificationText } from '@shared/notifications/notification'
import { NOTIFICATION_WIDTH_RANGE, type NotificationItem, type NotificationOverlayState, type NotificationPosition } from '@shared/types/notification'
import { handleShellIpc, onShellIpc, registerTrustedSurface, getTrustedSurfaceRole } from '@main/ipc/ipcSecurity'
import { settingsStore } from '@main/settings/SettingsStore'
import { resolveThemeTokens } from '@main/theme/resolveThemeCss'
import { resolvePreload, setNotificationAppearanceSink } from './createShellWindow'
import { registerTransientView, raiseTransientViews } from './transientViews'

interface Entry { item: NotificationItem; owner: object; removeAbort?: () => void }
interface Layer { host: Host; position: NotificationPosition; view: WebContentsView; wcId: number; measured: { width: number; height: number }; ready: boolean; release: () => void }
interface Host { win: BaseWindow; entries: Entry[]; layers: Map<NotificationPosition, Layer> }
const hosts = new Map<number, Host>()
const layers = new Map<number, Layer>()
const rates = new WeakMap<object, number[]>()
/** 页面回报尺寸的可信区间；越界的数值直接丢弃，不当作新尺寸使用。 */
const MEASURE_LIMITS = { minWidth: 100, maxWidth: 1600, minHeight: 40, maxHeight: 5000 }
let sequence = 0
let registered = false

function visibleEntries(layer: Layer): NotificationItem[] {
  return layer.host.entries.filter(entry => entry.item.position === layer.position).slice(0, layer.position === 'bottom-right' ? 3 : 1).map(entry => entry.item)
}
function state(layer: Layer): NotificationOverlayState {
  const { win } = layer.host
  const theme = resolveThemeTokens('auto')
  return {
    items: visibleEntries(layer), position: layer.position,
    widthRange: NOTIFICATION_WIDTH_RANGE[layer.position],
    animationLevel: theme.appearance?.animation.effective ?? settingsStore.getLegacyAnimationLevel(),
    theme,
    appearance: theme.appearance,
    // 页面计时以「卡片真的画在屏幕上」为前提：窗口可见、未最小化，且这一层视图已被测量后打开。
    // 首次下发发生在 setVisible(true) 之前，此时不能报告可见，否则卡片会在看不见时开始倒计时。
    visible: !win.isDestroyed() && win.isVisible() && !win.isMinimized() && layer.view.getVisible()
  }
}
function layout(layer: Layer): void {
  const { win } = layer.host
  if (win.isDestroyed() || layer.view.webContents.isDestroyed()) return
  const area = win.getContentBounds()
  const range = NOTIFICATION_WIDTH_RANGE[layer.position]
  const width = Math.min(Math.max(Math.ceil(layer.measured.width), range.min), range.max, Math.max(180, area.width - 24))
  const height = Math.min(Math.ceil(layer.measured.height), Math.max(70, area.height - TITLEBAR_HEIGHT - 24))
  const x = layer.position === 'bottom-right' ? area.width - width - 10 : Math.round((area.width - width) / 2)
  // 「中间弹框」指水平居中、从顶部滑入，不是屏幕正中的模态位置：它不遮内容中心，
  // 也更接近系统通知的习惯落点。右下角仍然贴右下边缘。
  const y = layer.position === 'bottom-right' ? area.height - height - 10 : TITLEBAR_HEIGHT + 8
  layer.view.setBounds({ x: Math.max(0, x), y: Math.max(0, y), width, height })
  raiseTransientViews(win)
}
function send(layer: Layer): void {
  if (layer.view.webContents.isDestroyed()) return
  if (layer.ready) layer.view.webContents.send(IpcChannels.NotificationState, state(layer))
  layout(layer)
}
function closeLayer(layer: Layer): void {
  layers.delete(layer.wcId)
  if (layer.host.layers.get(layer.position) === layer) layer.host.layers.delete(layer.position)
  layer.release()
  if (!layer.host.win.isDestroyed() && layer.host.win.contentView.children.includes(layer.view)) layer.host.win.contentView.removeChildView(layer.view)
  if (!layer.view.webContents.isDestroyed()) layer.view.webContents.close({ waitForBeforeUnload: false })
}
function sync(host: Host): void {
  for (const position of ['top', 'center', 'bottom-right'] as NotificationPosition[]) {
    const has = host.entries.some(entry => entry.item.position === position)
    const layer = host.layers.get(position)
    if (has) send(layer ?? createLayer(host, position))
    else if (layer) closeLayer(layer)
  }
}
function remove(host: Host, id: number): void {
  const index = host.entries.findIndex(entry => entry.item.id === id)
  if (index < 0) return
  host.entries.splice(index, 1)[0].removeAbort?.()
  sync(host)
}
function createLayer(host: Host, position: NotificationPosition): Layer {
  const range = NOTIFICATION_WIDTH_RANGE[position]
  const preferences: WebPreferences & { backgroundColor?: string } = {
    backgroundColor: '#00000000', preload: resolvePreload('notificationPreload.cjs'),
    contextIsolation: true, nodeIntegration: false, sandbox: true, partition: SHELL_PARTITION
  }
  const view = new WebContentsView({ webPreferences: preferences })
  view.setBackgroundColor('#00000000')
  view.setVisible(false)
  host.win.contentView.addChildView(view)
  const layer: Layer = { host, position, view, wcId: view.webContents.id, measured: { width: range.min, height: 180 }, ready: false, release: registerTransientView(host.win, view, 100) }
  host.layers.set(position, layer)
  layers.set(layer.wcId, layer)
  layout(layer)
  view.webContents.once('did-finish-load', () => { layer.ready = true; send(layer) })
  view.webContents.once('render-process-gone', () => {
    for (const entry of host.entries.filter(entry => entry.item.position === position)) entry.removeAbort?.()
    host.entries = host.entries.filter(entry => entry.item.position !== position)
    closeLayer(layer)
  })
  const failed = () => {
    if (host.layers.get(position) !== layer) return
    for (const entry of host.entries.filter(entry => entry.item.position === position)) entry.removeAbort?.()
    host.entries = host.entries.filter(entry => entry.item.position !== position)
    closeLayer(layer)
  }
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    const url = `${devUrl.replace(/\/$/, '')}/notification-overlay.html`
    registerTrustedSurface(view.webContents, 'notification', url)
    void view.webContents.loadURL(url).catch(failed)
  } else {
    const file = join(app.getAppPath(), 'out/renderer/notification-overlay.html')
    registerTrustedSurface(view.webContents, 'notification', pathToFileURL(file).href)
    void view.webContents.loadFile(file).catch(failed)
  }
  return layer
}
function hostFor(win: BaseWindow): Host {
  // closed 触发时原生窗口可能已经销毁，注销时使用创建阶段保存的标识。
  const windowId = win.id
  const existing = hosts.get(windowId)
  if (existing) return existing
  const host: Host = { win, entries: [], layers: new Map() }
  hosts.set(windowId, host)
  const refresh = () => { for (const layer of host.layers.values()) send(layer) }
  win.on('resize', refresh)
  win.on('show', refresh)
  win.on('hide', refresh)
  win.on('minimize', refresh)
  win.on('restore', refresh)
  win.once('closed', () => {
    hosts.delete(windowId)
    for (const entry of host.entries) entry.removeAbort?.()
    host.entries = []
    for (const layer of [...host.layers.values()]) closeLayer(layer)
  })
  return host
}

/** Only the card-sized native regions intercept input; the surrounding plugin remains interactive. */
function defaultNotifyPosition(): NotificationPosition {
  return settingsStore.getGeneralPreferences().notifyPosition === 'bottom-right' ? 'bottom-right' : 'center'
}
export function showNotification(win: BaseWindow | null | undefined, payload: unknown, context: { owner: object; source?: string; signal?: AbortSignal; fromPlugin?: boolean }): number {
  if (!win || win.isDestroyed() || context.signal?.aborted) throw new Error('notification container unavailable')
  // 用户未指定位置时跟随设置里的默认位置（中间弹框 / 右下角）；显式 position 不受设置影响
  const raw = (payload && typeof payload === 'object' && !Array.isArray(payload) && (payload as { position?: unknown }).position === undefined)
    ? { ...(payload as object), position: defaultNotifyPosition() }
    : payload
  const normalized = normalizeNotification(raw)
  // 先校验原始载荷和长度。系统通知也只显示转换后的文字，应用内复制按钮保留诊断。
  if (context.fromPlugin && normalized.level === 'error' && normalized.format === 'text') {
    const { title, body } = pluginErrorText(normalized.title, normalized.body, context.source)
    if (body !== normalized.body || title !== normalized.title) {
      normalized.errorDetail = [normalized.title, normalized.body].filter(Boolean).join('\n')
      normalized.title = title
      normalized.body = body
    }
  }
  // 限流对两条渠道都生效：系统通知不占应用内队列，但同样不能无限弹。
  const now = Date.now()
  const recent = (rates.get(context.owner) ?? []).filter(time => now - time < 10000)
  if (recent.length >= 10) throw new Error('notification rate limit: 10 per 10 seconds')
  // 系统级通知交给操作系统承载，不进覆盖窗队列；不支持时退回应用内卡片，不让消息静默消失。
  if (normalized.channel === 'system') {
    const id = ++sequence
    recent.push(now); rates.set(context.owner, recent)
    if (!Notification.isSupported()) return showInApp(win, normalized, context)
    try {
      new Notification({ title: normalized.title || 'eNest', body: systemNotificationText(normalized.body, normalized.format) }).show()
      return id
    } catch { return showInApp(win, normalized, context) }
  }
  return showInApp(win, normalized, context)
}

/** 应用内覆盖窗路径：排队与随宿主信号回收。限流已在 showNotification 里统一做过。 */
function showInApp(win: BaseWindow, normalized: ReturnType<typeof normalizeNotification>, context: { owner: object; source?: string; signal?: AbortSignal }): number {
  const host = hostFor(win)
  if (host.entries.length >= NOTIFICATION_QUEUE_LIMIT) throw new Error('notification queue limit reached')
  const entry: Entry = { owner: context.owner, item: { ...normalized, id: ++sequence, source: context.source?.slice(0, 80) } }
  host.entries.push(entry)
  if (context.signal) {
    const onAbort = () => remove(host, entry.item.id)
    context.signal.addEventListener('abort', onAbort, { once: true })
    entry.removeAbort = () => context.signal?.removeEventListener('abort', onAbort)
  }
  sync(host)
  return entry.item.id
}
function includesContents(view: View, wc: WebContents): boolean {
  return view instanceof WebContentsView && view.webContents === wc || view.children.some(child => includesContents(child, wc))
}
function windowFor(wc: WebContents): BaseWindow | undefined {
  return BaseWindow.getAllWindows().find(win => includesContents(win.contentView, wc))
}
function requireLayer(wc: WebContents): Layer {
  const layer = layers.get(wc.id)
  if (!layer || layer.view.webContents !== wc) throw new Error('notification surface unavailable')
  return layer
}
export function refreshNotificationOverlays(): void { for (const layer of layers.values()) send(layer) }

export function registerNotificationHandlers(): void {
  if (registered) return
  registered = true
  nativeTheme.on('updated', refreshNotificationOverlays)
  setNotificationAppearanceSink(refreshNotificationOverlays)
  handleShellIpc(IpcChannels.NotificationShow, (event, payload: unknown) => {
    const role = getTrustedSurfaceRole(event.sender.id)
    if (!role || !['shell', 'quick', 'detached'].includes(role)) throw new Error('notification sender denied')
    return showNotification(windowFor(event.sender), payload, { owner: event.sender, source: 'eNest' })
  })
  handleShellIpc(IpcChannels.NotificationDismiss, (event, id: unknown) => {
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) throw new Error('invalid notification id')
    const layer = layers.get(event.sender.id)
    if (layer) {
      if (!visibleEntries(layer).some(item => item.id === id)) throw new Error('notification owner mismatch')
      remove(layer.host, id)
      return
    }
    const win = windowFor(event.sender)
    const host = win && hosts.get(win.id)
    if (!host) return
    const entry = host.entries.find(entry => entry.item.id === id)
    if (entry && entry.owner !== event.sender) throw new Error('notification owner mismatch')
    remove(host, id)
  })
  handleShellIpc(IpcChannels.NotificationState, event => state(requireLayer(event.sender)))
  onShellIpc(IpcChannels.NotificationMeasure, (event, rawWidth: unknown, rawHeight: unknown) => {
    const layer = layers.get(event.sender.id)
    if (!layer) return
    // 只有宽高同时落在可信区间才采纳；缺参或越界都保留上一次的尺寸。
    const width = typeof rawWidth === 'number' && Number.isFinite(rawWidth) ? rawWidth : NaN
    const height = typeof rawHeight === 'number' && Number.isFinite(rawHeight) ? rawHeight : NaN
    if (width < MEASURE_LIMITS.minWidth || width > MEASURE_LIMITS.maxWidth) return
    if (height < MEASURE_LIMITS.minHeight || height > MEASURE_LIMITS.maxHeight) return
    layer.measured = { width, height }
    layout(layer)
    layer.view.setVisible(true)
    raiseTransientViews(layer.host.win)
    // 视图此刻才真正可见；补发一次状态，让页面拿到 visible=true 并开始计时。
    // 首次下发可能发生在窗口 show 之前，那时 visible 是 false，不能只靠 getState 的初值。
    send(layer)
  })
  handleShellIpc(IpcChannels.NotificationOpenLink, async (event, raw: unknown) => {
    requireLayer(event.sender)
    const url = typeof raw === 'string' ? safeNotificationLink(raw) : undefined
    if (!url) throw new Error('unsafe notification link')
    await shell.openExternal(url)
  })
}
