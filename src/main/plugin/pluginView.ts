/** 构建隔离的插件原生视图和会话；导航、主题注入与就绪回调只处理当前文档。 */
import { session, WebContentsView, type WebContents } from 'electron'
import { resolvePreload, sendShellEvent } from '@main/window/createShellWindow'
import { applyProxyToPluginPartition } from '@main/proxy/proxyService'
import { resolveThemeTokens, themeTokensToInjectScript } from '@main/theme/resolveThemeCss'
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
  await applyProxyToPluginPartition(pluginId)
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
  current(): boolean
  live(): boolean
  onCrash(reason: string): void
  onDocumentStart(): void
}

export function bindPluginViewNavigation(pluginId: string, contents: WebContents, dev: boolean, hooks: PluginViewHooks): void {
  contents.on('render-process-gone', (_event, details) => {
    if (hooks.current()) hooks.onCrash(details.reason)
  })
  contents.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument && hooks.current() && hooks.live()) hooks.onDocumentStart()
  })
  if (dev) {
    contents.on('console-message', details => {
      if (!hooks.current() || !hooks.live()) return
      sendShellEvent({ type: 'plugin-log', pluginId, level: details.level === 'error' || details.level === 'warning' ? 'warn' : 'info', message: details.message.slice(0, 4000) })
    })
  }
  contents.setWindowOpenHandler(({ url }) => {
    void routeExternal(pluginId, url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (isInternalNavigation(url, pluginId)) return
    event.preventDefault()
    void routeExternal(pluginId, url)
  })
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
