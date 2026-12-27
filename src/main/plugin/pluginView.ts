/** 构建隔离的插件原生视图和会话；导航、主题注入与就绪回调只处理当前文档。 */
import { session, WebContentsView, type WebContents } from 'electron'
import { resolvePreload, sendShellEvent } from '@main/window/createShellWindow'
import { applyProxyToPluginPartition } from '@main/proxy/proxyService'
import { resolveThemeTokens, themeTokensToInjectScript } from '@main/theme/resolveThemeCss'
import { writeLog } from '@main/logs/logService'
import { pluginPartition, pluginProtocolUrl } from '@shared/plugin/identity'
import type { PluginEnterPayload } from '@shared/types/plugin/lifecycle'
import type { PluginLaunchMode, PluginUiConfig } from '@shared/types/plugin/presentation'
import type { PluginActivationContext } from '@shared/types/pluginLaunch'
import { configurePluginSession } from '@main/plugin/pluginSessionPolicy'
import { registerPluginProtocolForSession } from '@main/plugin/pluginProtocol'
import { routeExternal, isInternalNavigation } from '@main/plugin/externalLinks'

export async function preparePluginViewSession(pluginId: string, devUrl?: string) {
  const partition = pluginPartition(pluginId)
  const ses = session.fromPartition(partition)
  configurePluginSession(ses, { pluginId, devUrl })
  await applyProxyToPluginPartition(pluginId, ses)
  return { partition, ses }
}

interface PluginViewOptions {
  pluginId: string
  rootPath: string
  main?: string
  devUrl?: string
  ui: PluginUiConfig
  enter?: PluginEnterPayload
  mode: PluginLaunchMode
  activation?: Exclude<PluginActivationContext, 'view'>
}

export function createPluginView({ partition, ses }: Awaited<ReturnType<typeof preparePluginViewSession>>, options: PluginViewOptions) {
  const { pluginId, rootPath, main = 'index.html', devUrl, ui } = options
  if (!devUrl) registerPluginProtocolForSession(ses, pluginId, rootPath)
  const view = new WebContentsView({
    webPreferences: {
      preload: resolvePreload('pluginPreload.js'),
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: !devUrl,
      sandbox: true
    }
  })
  view.setBorderRadius(0)
  view.setVisible(false)
  if (ui.background === 'transparent') view.setBackgroundColor('#00000000')

  let url = withQuery(devUrl || pluginProtocolUrl(pluginId, main), 'pid', pluginId)
  if (options.enter?.code) url = withQuery(url, 'code', options.enter.code)
  url = withQuery(url, 'mode', options.mode)
  if (options.activation) {
    const target = new URL(url)
    target.searchParams.set('activation', options.activation)
    url = target.toString()
  }
  return { view, url }
}

interface PluginViewHooks {
  startedAt: number
  sourceReadyAt: number
  viewStart: number
  current(): boolean
  live(): boolean
  onCrash(reason: string): void
  onDocumentStart(): void
}

/** 把来源地址缩成文件名：file:///…/assets/index-abc.js → index-abc.js，超长或非网页地址原样截断。 */
function shortSource(sourceId: string): string {
  try {
    const path = new URL(sourceId).pathname
    const name = path.slice(path.lastIndexOf('/') + 1)
    return name && /^[\w.\-]{1,80}$/.test(name) ? name : sourceId.slice(0, 80)
  } catch { return sourceId.slice(0, 80) }
}

export function bindPluginViewNavigation(pluginId: string, contents: WebContents, dev: boolean, hooks: PluginViewHooks): () => void {
  // 一次主文档导航只写一条性能记录。保留插件标识与分段耗时，避免记录启动参数和页面地址。
  const createdAt = performance.now()
  let firstDocument = true
  let navigationStart: number | undefined
  let loadedAt: number | undefined
  let documentMs: number | undefined
  contents.on('render-process-gone', (_event, details) => {
    if (!hooks.current()) return
    // 界面收到的 plugin-error 只有一句原因；崩溃原因与退出码落盘，事后才有迹可循。
    writeLog({ kind: 'crash', level: 'error', source: 'plugin-renderer', pluginId,
      message: `render-process-gone reason=${details.reason} exitCode=${details.exitCode}` })
    hooks.onCrash(details.reason)
  })
  contents.on('did-start-navigation', details => {
    if (!details.isMainFrame || details.isSameDocument || !hooks.current() || !hooks.live()) return
    navigationStart = performance.now()
    loadedAt = undefined
    documentMs = undefined
    hooks.onDocumentStart()
  })
  contents.on('dom-ready', () => {
    if (navigationStart !== undefined) documentMs = Math.round(performance.now() - navigationStart)
  })
  contents.on('did-finish-load', () => {
    if (navigationStart === undefined || !hooks.current() || !hooks.live()) return
    loadedAt = performance.now()
  })
  contents.on('console-message', details => {
    if (!hooks.current() || !hooks.live()) return
    const message = details.message.slice(0, 4000)
    // 开发态把所有级别的消息推给设置页的日志卡片，开发时要能看到 console.log。
    if (dev) sendShellEvent({ type: 'plugin-log', pluginId, level: details.level === 'error' || details.level === 'warning' ? 'warn' : 'info', message })
    // 报错与警告不论是否开发态都落盘：正式安装的插件出错后才有迹可循。info 量太大，不落盘。
    if (details.level !== 'error' && details.level !== 'warning') return
    writeLog({ kind: 'plugin', level: details.level === 'error' ? 'error' : 'warn', source: 'console', pluginId,
      message: `${message} (${shortSource(details.sourceId)}:${details.lineNumber})` })
  })
  contents.setWindowOpenHandler(({ url }) => {
    void routeExternal(pluginId, url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (isInternalNavigation(url, pluginId)) return
    event.preventDefault()
    void routeExternal(pluginId, url)
  })
  // 主题注入完成且文档代次仍然有效时调用。热重载只统计本次导航。
  return () => {
    if (navigationStart === undefined || loadedAt === undefined) return
    const now = performance.now()
    const { startedAt, sourceReadyAt, viewStart } = hooks
    const ms = (from: number, to: number) => Math.round(to - from)
    const preparation = firstDocument
      ? `入口准备 ${ms(startedAt, sourceReadyAt)} 毫秒，会话与窗口准备 ${ms(sourceReadyAt, viewStart)} 毫秒，`
        + `实例创建 ${ms(viewStart, createdAt)} 毫秒，`
        + `等待导航 ${ms(createdAt, navigationStart)} 毫秒，从准备到就绪 ${ms(startedAt, now)} 毫秒，`
      : ''
    firstDocument = false
    writeLog({ kind: 'performance', source: 'plugin-view', level: 'info', pluginId,
      message: `${preparation}文档就绪 ${documentMs ?? '—'} 毫秒，含资源加载 ${ms(navigationStart, loadedAt)} 毫秒，主题处理 ${ms(loadedAt, now)} 毫秒` })
    navigationStart = undefined
  }
}

export function loadPluginView(contents: WebContents, pendingUrl: string, mode: PluginLaunchMode, onError: (reason: string) => void): void {
  void contents.loadURL(withQuery(pendingUrl, 'mode', mode)).catch((error: Error) => onError(error.message))
}

export function bindPluginViewReady(view: WebContentsView, ui: PluginUiConfig, currentEpoch: () => number | undefined, ready: () => void): void {
  let finishingEpoch = 0
  view.webContents.on('did-finish-load', async () => {
    const epoch = currentEpoch()
    if (epoch === undefined || epoch === finishingEpoch) return
    finishingEpoch = epoch
    if (ui.background === 'transparent') view.setBackgroundColor('#00000000')
    if (ui.themeAware) await injectPluginViewTheme(view, ui)
    if (currentEpoch() === epoch) ready()
  })
}

async function injectPluginViewTheme(view: WebContentsView, ui: PluginUiConfig): Promise<void> {
  try {
    if (view.webContents.isDestroyed()) return
    const resolved = resolveThemeTokens(ui.preferredColorScheme)
    await view.webContents.executeJavaScript(
      themeTokensToInjectScript(resolved, { transparent: ui.background === 'transparent' }),
      true
    )
  } catch { /* renderer may close during theme injection */ }
}

function withQuery(url: string, key: 'pid' | 'code' | 'mode', value: string): string {
  try {
    const target = new URL(url)
    target.searchParams.set(key, value)
    return target.toString()
  } catch {
    const separator = url.includes('?') ? '&' : '?'
    return `${url}${separator}${key}=${encodeURIComponent(value)}`
  }
}
