/**
 * createShellWindow — 壳子窗口创建与管理
 * 职责：创建无边框主窗口，挂载 shell WebContentsView，管理预加载脚本路径解析与事件推送。
 * 被 index.ts 在 app.whenReady 后调用；PluginHost / pluginHandlers 通过 sendShellEvent 推送事件。
 * 关键依赖：共享窗口尺寸、shellPreload（渲染层桥接）。
 */
import { pathToFileURL } from 'node:url'
import { registerTrustedSurface } from '@main/ipc/ipcSecurity'
import { join } from 'node:path'
import { homedir } from 'node:os'
import {
  app,
  type BaseWindow,
  WebContentsView,
  type Rectangle,
  type WebContents
} from 'electron'
import { APP_NAME, SHELL_PARTITION } from '@shared/shell/application'
import { TITLEBAR_HEIGHT, TITLEBAR_REVEAL_HEIGHT, PLUGIN_BAR_HEIGHT, pluginChromeBarHeight } from '@shared/window/chrome'
import { IpcChannels } from '@shared/types/ipc'
import { type ShellEventPayload } from '@shared/types/ipc/shellEvents'
import { readMainWindowState, trackMainWindowState } from '@main/window/mainWindowState'
import { devShortcutAction, toggleDevTools } from '@main/dev/devShortcuts'
import { registerThemeSettingsPolicy } from '@main/theme/themeSettingsSurface'
import { resolveThemeTokens } from '@main/theme/resolveThemeCss'
import { markStartupPhase } from '@main/logs/startupTiming'
import { redactText } from '@main/logs/logRedact'
import { logWarn, writeLog } from '@main/logs/logService'
import { resolveWindowIcon } from './applicationIcon'
import { createDesktopWindow, setDesktopWindowBackground } from './desktopWindowFrame'
import { monitorShellStartup } from './shellRecovery'

let mainWindow: BaseWindow | null = null
let shellView: WebContentsView | null = null
/** 等首帧信号再显示的窗口；渲染层 reportFirstPaint 或超时后清空。 */
let pendingShellShow: BaseWindow | null = null
let shellShowTimer: ReturnType<typeof setTimeout> | null = null
let shellPrepaintTimer: ReturnType<typeof setTimeout> | undefined
/** 首帧信号迟迟不到时的兜底等待；渲染异常不能把窗口永远藏着。 */
const FIRST_PAINT_FALLBACK_MS = 1500
const SHELL_PREPAINT_LIMIT_MS = 2000

/**
 * 原生窗口持有外轮廓，子视图加载、切换或重绘时露出的底色仍须跟随主题。
 */
function resolveWindowBackgroundColor(): string {
  const { appearance, tokens } = resolveThemeTokens('auto')
  const bg = appearance?.tokens['--bg'] ?? tokens['--bg']
  // 只接受纯色；渐变/图片交给 DOM 层，窗口退回该模式的表面色。
  if (typeof bg === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(bg.trim())) return bg.trim()
  return appearance?.mode === 'dark' ? '#182126' : '#f6f8fa'
}

/** 主题/外观变更时同步窗口底色，避免圆角外露出上一套主题的颜色。 */
export function syncShellWindowBackground(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  try { setDesktopWindowBackground(mainWindow, resolveWindowBackgroundColor()) }
  catch { /* 窗口正在销毁时忽略 */ }
}

/** All isolated worlds load independently bundled CommonJS preloads. */
export function resolvePreload(name: string): string {
  return join(app.getAppPath(), 'out', 'preload', name.replace(/\.(js|mjs|cjs)$/, '.cjs'))
}

/**
 * 加载壳渲染层。隐藏启动时附加 splash=none：窗口看不见，开屏动画没有意义；
 * 而且隐藏页面的 rAF 会被节流，GSAP 时间线可能推不完，开屏就永远不结束、首页出不来。
 * 跳过开屏后页面直接进就绪状态，用户从托盘点开时立刻是首页。
 */
function loadRenderer(view: WebContentsView, options: { hidden?: boolean } = {}): void {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    const url = options.hidden ? withQuery(devUrl, 'splash', 'none') : devUrl
    registerTrustedSurface(view.webContents, 'shell', devUrl)
    void view.webContents.loadURL(url).catch(() => { /* 主文档失败由 monitorShellStartup 处理。 */ })
  } else {
    const file = join(app.getAppPath(), 'out', 'renderer', 'index.html')
    registerTrustedSurface(view.webContents, 'shell', pathToFileURL(file).href)
    // loadFile 的 query 以查询对象传入，不去手拼 file:// 地址。
    void (options.hidden
      ? view.webContents.loadFile(file, { query: { splash: 'none' } })
      : view.webContents.loadFile(file)).catch(() => { /* 主文档失败由 monitorShellStartup 处理。 */ })
  }
}

/** 给地址追加一个查询参数，保留原有的查询串与哈希。 */
function withQuery(url: string, key: string, value: string): string {
  const parsed = new URL(url)
  parsed.searchParams.set(key, value)
  return parsed.href
}

function applyShellBounds(win: BaseWindow, view: WebContentsView): void {
  const b = win.getContentBounds()
  view.setBounds({ x: 0, y: 0, width: b.width, height: b.height })
}

/**
 * 登录自启时本次启动保持隐藏：窗口不显示，直到用户从托盘或快捷键把它叫出来。
 * 创建时设一次，窗口第一次 show 时自动结束——显示主窗的入口有十几处
 * （托盘、Dock 激活、插件启动器、外部打开、权限引导框…），都直接 win.show()，
 * 在这里统一收口，不必让每条路径各自记得解除。
 */
let launchHidden = false

/** 创建无边框圆角壳子主窗口并挂载 shell WebContentsView，窗口就绪后显示 */
export function createShellWindow(options: { hidden?: boolean; onReady?: (ready: boolean) => void; registration?: Promise<boolean> } = {}): BaseWindow {
  launchHidden = options.hidden === true
  let prepared = false
  const restored = readMainWindowState()
  const win = createDesktopWindow({
    width: 1200,
    height: 800,
    ...restored?.bounds,
    minWidth: 900,
    minHeight: 600,
    show: false,
    opacity: 0,
    backgroundColor: resolveWindowBackgroundColor(),
    icon: resolveWindowIcon(),
    title: APP_NAME
  })
  win.once('show', () => markStartupPhase('shell-window-shown'))
  // 窗口一旦显示，隐藏启动即结束。隐藏启动没有走「开屏画好再亮出来」那一步，
  // 创建时置的透明度还在——这里一并恢复，十几处直接 win.show() 的入口都不必各自记得。
  win.once('show', () => {
    launchHidden = false
    if (pendingShellShow !== win || !prepared) {
      try { win.setOpacity(1) } catch { /* 不支持透明度的平台本来就不可透明 */ }
    }
  })

  const view = new WebContentsView({
    webPreferences: {
      preload: resolvePreload('shellPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: SHELL_PARTITION // 与插件分区隔离，避免数据串扰
    }
  })

  const contents = view.webContents
  win.contentView.addChildView(view)
  applyShellBounds(win, view)
  // 隐藏启动不显示窗口，也就没有「等开屏画好再亮出来」这一步：不登记挂起显示，
  // 渲染层的首帧回报与兜底定时器都不会把一个本该藏着的主窗带出来。
  if (launchHidden) pendingShellShow = null
  else pendingShellShow = win
  monitorShellStartup(win, contents, launchHidden, () => loadRenderer(view, { hidden: true }), ready => {
    // 首页已盖住主壳，短暂保留空闲帧供设置页预载。隐藏自启仍按后台窗口处理。
    if (ready) setShellPrepaint(true)
    options.onReady?.(ready)
  })
  loadRenderer(view, { hidden: launchHidden })
  registerThemeSettingsPolicy(contents)
  // 主壳界面进程崩溃后窗口仍在但内容已死，此前没有任何记录；先落盘原因与退出码，供事后定位。
  contents.on('render-process-gone', (_event, details) => {
    writeLog({ kind: 'crash', level: 'error', source: 'shell-renderer',
      message: `render-process-gone reason=${details.reason} exitCode=${details.exitCode}` })
  })
  // 界面自身抛错（含 React 渲染异常）原本只在 DevTools 里能看到，用户永远看不到。
  // 设置页曾因工具提示缺少 Provider 整棵树被卸载，但日志里一条记录都没有；这里补上。
  // 归运行日志而非崩溃：进程没有退出，只是这棵界面树挂了。
  contents.on('console-message', details => {
    if (details.level !== 'error') return
    const source = details.sourceId.split(/[?#]/, 1)[0].slice(-120)
    writeLog({ kind: 'runtime', level: 'error', source: 'shell-renderer',
      message: redactText(`${details.message.slice(0, 2000)} (${source}:${details.lineNumber})`, homedir()).text })
  })

  // 壳 UI 持焦时的调试快捷键（与 dev 插件 view 内一致）：F12/⌘⌥I/Ctrl+Shift+I toggle 壳 DevTools；
  // ⌘/Ctrl+R 重载当前激活的 dev 插件（无 dev 插件时无操作，不刷新壳）。
  contents.on('before-input-event', (event, input) => {
    const action = devShortcutAction(input)
    if (!action) return
    event.preventDefault()
    if (action === 'devtools') {
      toggleDevTools(contents)
      return
    }
    void Promise.all([
      import('@main/plugin/PluginHost'),
      import('@main/plugin/PluginRegistry')
    ]).then(([{ pluginHost }, { pluginRegistry }]) => {
      const active = pluginHost.getActive()
      if (active && pluginRegistry.get(active)?.dev) pluginHost.reloadPlugin(active)
    })
  })

  win.on('resize', () => {
    if (!mainWindow || !shellView) return
    applyShellBounds(mainWindow, shellView)
  })

  let registered = !options.registration
  let documentReady = false
  const prepareWindow = () => {
    if (prepared || !registered || !documentReady || win.isDestroyed()) return
    prepared = true
    if (restored?.maximized) {
      if (launchHidden) win.once('show', () => { if (!win.isDestroyed()) win.maximize() })
      else win.maximize()
    }
    trackMainWindowState(win)
    // 登录自启：窗口保持不显示，只挂托盘。渲染层带 splash=none，没有开屏要等。
    // dom-ready 与 did-finish-load 两条显示路径都汇到这里，隐藏启动在此一并拦下；
    // 用户从托盘叫出时走各自的 show，透明度由 show 事件统一恢复。
    if (launchHidden) return
    if (pendingShellShow === win) {
      shellShowTimer = setTimeout(() => showShellAfterPaint('timeout'), FIRST_PAINT_FALLBACK_MS)
      shellShowTimer.unref?.()
    }
    // 以完全透明显示窗口（创建时已置 0），等渲染层开屏画好再亮出来。
    // 只 show 不透明会露出 React 挂载前的底色（浅色主题下就是白屏）；
    // 完全不 show 又会让隐藏页面被 Chromium 节流，开屏动画迟迟不动。
    win.show()
  }
  void options.registration?.then(ready => {
    if (!ready || win.isDestroyed()) return
    registered = true
    syncShellWindowBackground()
    prepareWindow()
  })
  contents.once('dom-ready', () => {
    if (win.isDestroyed()) return
    markStartupPhase('shell-dom-ready')
    if (app.isPackaged && (process.platform === 'darwin' || process.platform === 'win32')) {
      documentReady = true
      prepareWindow()
    }
  })
  contents.once('did-finish-load', () => {
    if (win.isDestroyed()) return
    markStartupPhase('shell-did-finish-load')
    documentReady = true
    prepareWindow()
  })

  win.on('closed', () => {
    if (pendingShellShow === win) pendingShellShow = null
    if (shellShowTimer) { clearTimeout(shellShowTimer); shellShowTimer = null }
    clearTimeout(shellPrepaintTimer)
    shellPrepaintTimer = undefined
    // BaseWindow 不负责销毁子 WebContents；摘引用前显式结束 renderer。
    if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false })
    setPluginTopInset(0)
    mainWindow = null
    shellView = null
  })

  mainWindow = win
  shellView = view
  return win
}

export function getMainWindow(): BaseWindow | null {
  return mainWindow
}

/**
 * 壳渲染层把开屏画好：把窗口从透明亮到不透明。
 * 重复调用无副作用；窗口已销毁或已不透明时直接清状态。
 *
 * 隐藏启动期间不会走到有窗口可显示的状态（没有挂起显示的窗口），这里只是兜底：
 * 即便有人调了它，也不把窗口亮出来。
 */
export function showShellAfterPaint(source: 'signal' | 'timeout' = 'signal'): void {
  markStartupPhase(source === 'signal' ? 'shell-first-paint' : 'shell-paint-timeout')
  if (shellShowTimer) { clearTimeout(shellShowTimer); shellShowTimer = null }
  const win = pendingShellShow
  pendingShellShow = null
  if (!win || win.isDestroyed()) return
  // 隐藏启动时窗口从未显示，没有挂起显示可亮；这里只是兜底：即便有人调了它，也不把主窗亮出来。
  if (launchHidden) return
  try { win.setOpacity(1) } catch { /* 不支持透明度的平台已直接显示，不唤醒用户刚隐藏的主窗。 */ }
  syncShellThrottling()
}

export function isViewAboveShell(view: WebContentsView): boolean {
  if (!mainWindow || mainWindow.isDestroyed() || !shellView) return false
  const children = mainWindow.contentView.children
  const shellIndex = children.indexOf(shellView)
  return shellIndex >= 0 && children.indexOf(view) > shellIndex
}

export function getShellWebContents(): WebContents | null {
  return shellView?.webContents ?? null
}

/** 首页遮住主壳时让设置页先挂载、取帧。交接取消或网页异常时由截止时间释放。 */
export function setShellPrepaint(active: boolean): void {
  clearTimeout(shellPrepaintTimer)
  shellPrepaintTimer = active ? setTimeout(() => setShellPrepaint(false), SHELL_PREPAINT_LIMIT_MS) : undefined
  shellPrepaintTimer?.unref?.()
  syncShellThrottling()
}

/** Electron 中任一页面关闭节流都会让整个窗口持续出帧，只在首帧和交接时临时关闭。 */
export function syncShellThrottling(): void {
  const contents = getShellWebContents()
  if (!contents || contents.isDestroyed()) return
  const visible = !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()
  const throttled = !visible || (!pendingShellShow && !shellPrepaintTimer)
  if (contents.getBackgroundThrottling() !== throttled) contents.setBackgroundThrottling(throttled)
}

export function getShellBounds(): Rectangle {
  if (!mainWindow) return { x: 0, y: 0, width: 1200, height: 800 }
  return mainWindow.getContentBounds()
}

/**
 * 插件内容区左侧 inset：orb 模式为圆轨留通道，classic 为 0。
 * 由 shell:set-plugin-inset 在 tabStyle 切换 / 圆轨展开时更新。
 */
let pluginLeftInset = 0

export function setPluginLeftInset(px: number): void {
  pluginLeftInset = Math.max(0, Math.round(px))
}

export function getPluginLeftInset(): number {
  return pluginLeftInset
}

/** 让出的标题栏高度，必须保留 shell 的顶部鼠标唤出区。 */
let pluginTopInset = 0

export function setPluginTopInset(px: number): void {
  const next = Number.isFinite(px)
    ? Math.min(TITLEBAR_HEIGHT - TITLEBAR_REVEAL_HEIGHT, Math.max(0, Math.round(px)))
    : 0
  if (process.platform === 'darwin' && (next === 0) !== (pluginTopInset === 0) && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setWindowButtonVisibility(next === 0)
  }
  pluginTopInset = next
}

export function getPluginTopInset(): number {
  return pluginTopInset
}

/**
 * 获取插件内容区边界：扣除标题栏、插件条高度与左侧 orb 通道。
 * @param chromeBarHeight 插件条像素高；由 active 插件 manifest.ui.chrome 决定（default 48 / minimal 28 / none 0）
 */
export function getPluginContentBounds(chromeBarHeight: number = PLUGIN_BAR_HEIGHT): Rectangle {
  const b = getShellBounds()
  // pluginTopInset 表示“标题栏让出的高度”，因此从顶部基准里扣掉。
  const top = TITLEBAR_HEIGHT - pluginTopInset + Math.max(0, chromeBarHeight)
  const left = pluginLeftInset
  return {
    x: left,
    y: top,
    width: Math.max(0, b.width - left),
    height: Math.max(0, b.height - top)
  }
}

/** 按 chrome 模式取内容区边界（便捷封装） */
export function getPluginContentBoundsForChrome(
  chrome: 'default' | 'minimal' | 'none' | undefined
): Rectangle {
  return getPluginContentBounds(pluginChromeBarHeight(chrome))
}

/**
 * Quick 表面事件转发钩子：Quick 小窗是独立 WebContents（独立 ipcRenderer），
 * quick-plugin-mode 等事件若只发主壳 wc，Quick 页面永远收不到（mini 插件态
 * 顶栏不渲染）。由 createQuickWindow 注入，避免本模块反向 import 成环。
 */
let quickEventSink: ((payload: ShellEventPayload) => void) | null = null

/** 注册/清除 Quick 表面事件接收器（createQuickWindow 模块初始化时调用） */
export function setQuickEventSink(fn: ((payload: ShellEventPayload) => void) | null): void {
  quickEventSink = fn
}

export function sendQuickEvent(payload: ShellEventPayload): void {
  try { quickEventSink?.(payload) } catch { /* Quick wc 可能正在销毁 */ }
}

/**
 * 向壳子渲染进程推送 shell:event 事件，窗口已销毁时静默忽略。
 * Quick 插件态、目录与共享外观额外转发给 Quick 小窗 wc。
 */
let detachedAppearanceSink: (() => void) | null = null
export function setDetachedAppearanceSink(sink: (() => void) | null): void { detachedAppearanceSink = sink }
let notificationAppearanceSink: (() => void) | null = null
export function setNotificationAppearanceSink(sink: () => void): void { notificationAppearanceSink = sink }
/** 水滴屏跟随外观与开关变化；由水滴接入模块注入，避免窗口层反向依赖。 */
let dropletShellEventSink: ((payload: ShellEventPayload) => void) | null = null
export function setDropletShellEventSink(sink: ((payload: ShellEventPayload) => void) | null): void { dropletShellEventSink = sink }
const appearanceSettings = new Set(['locale', 'animationLevel', 'fontFamily', 'fontFamilyEn', 'fontSizeScale', 'customFonts'])
/** 这些通用设置键变了，各副窗口要按新外观重画。 */
export function isAppearanceSettingKey(key: string): boolean { return appearanceSettings.has(key) }

let installEventSink: ((payload: ShellEventPayload) => void) | null = null
export function setInstallEventSink(sink: (payload: ShellEventPayload) => void): void { installEventSink = sink }
let homeEventSink: ((payload: ShellEventPayload) => void) | null = null
export function setHomeEventSink(sink: ((payload: ShellEventPayload) => void) | null): void { homeEventSink = sink }
let modalEventSink: ((payload: ShellEventPayload) => void) | null = null
export function setModalEventSink(sink: (payload: ShellEventPayload) => void): void { modalEventSink = sink }

export function sendShellEvent(payload: ShellEventPayload): void {
  try { homeEventSink?.(payload) } catch { /* home retirement must not interrupt the host event */ }
  try { installEventSink?.(payload) } catch { /* transient UI must not interrupt installation */ }
  try { modalEventSink?.(payload) } catch { /* modal retirement must not interrupt the host */ }
  try { dropletShellEventSink?.(payload) } catch { /* the drop may be retiring */ }
  if (payload.type === 'appearance-changed' || payload.type === 'theme-changed' || payload.type === 'theme-packs-changed' || payload.type === 'settings-changed' && payload.generalKeys.some(key => appearanceSettings.has(key))) {
    try { detachedAppearanceSink?.() } catch { /* independent chrome may be retiring */ }
    try { notificationAppearanceSink?.() } catch { /* notifications may be retiring */ }
    syncShellWindowBackground()
  }
  const wc = getShellWebContents()
  if (wc && !wc.isDestroyed()) wc.send(IpcChannels.ShellEvent, payload)
  // Quick 是独立文档，只同步自身插件态、目录与共享外观；不转发主窗口的 Tab 状态。
  if (
    payload.type === 'quick-plugin-mode' ||
    payload.type === 'plugin-ready' ||
    payload.type === 'plugin-error' ||
    payload.type === 'quick-input' ||
    payload.type === 'quick-focus-search' ||
    payload.type === 'plugins-changed' ||
    payload.type === 'plugin-launch-changed' ||
    payload.type === 'launch-directory-changed' ||
    payload.type === 'theme-changed' ||
    payload.type === 'theme-packs-changed' ||
    payload.type === 'appearance-changed' ||
    payload.type === 'settings-changed'
  ) {
    sendQuickEvent(payload)
  }
}
