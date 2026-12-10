/**
 * externalLinks — 插件页外链引流
 * 职责：拦截插件 webContents 的 window.open / will-navigate，把站外链接
 *       经协议白名单后交 shell.openExternal 在默认浏览器打开，插件页内不跳转。
 * 被 pluginView（创建 WebContentsView 的导航钩子）调用。
 * 关键依赖：pluginRegistry（manifest）、pluginInteractionPolicy（交互资格）。
 */
import type { PluginManifest } from '@shared/types/plugin/manifest'
import { EXTERNAL_URL_PROTOCOLS } from '@shared/shell/application'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { logWarn } from '@main/logs/logService'
import { shell } from 'electron'
import { getRuntimeScope, type PluginRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { assertInteractive, runHostRpc } from '@main/plugin/pluginInteractionPolicy'

/**
 * 引流一条站外 URL：
 * - 协议不在 http/https/mailto/tel → 忽略并记日志（javascript: 等危险协议）；
 * - 通过后 shell.openExternal；后台与 MCP 调用由交互资格直接拒绝。
 */
export async function routeExternal(pluginId: string, rawUrl: string): Promise<void> {
  const scope = getRuntimeScope(pluginId)
  if (!scope || scope.signal.aborted) return
  try { await runHostRpc(scope, () => routeInteractiveExternal(scope, rawUrl)) }
  catch { logWarn('external', `${pluginId}: external navigation is unavailable in this runtime context`) }
}

async function routeInteractiveExternal(scope: PluginRuntimeScope, rawUrl: string): Promise<void> {
  const pluginId = scope.owner.pluginId
  assertInteractive(scope)
  const url = String(rawUrl ?? '')
  let protocol: string
  try {
    protocol = new URL(url).protocol
  } catch {
    logWarn('external', `${pluginId}: ignore unparseable url ${url.slice(0, 120)}`)
    return
  }
  if (!EXTERNAL_URL_PROTOCOLS.has(protocol)) {
    logWarn('external', `${pluginId}: ignore non-routable scheme ${protocol}`)
    return
  }
  const manifest: PluginManifest | null = pluginRegistry.getManifest(pluginId)
  if (!manifest) {
    logWarn('external', `${pluginId}: manifest missing, refuse external nav`)
    return
  }
  // 会弹默认浏览器窗口，只认用户亲手触发；后台与 MCP 调用在这里失败。
  assertInteractive(scope)
  await shell.openExternal(url).catch((err: Error) => {
    logWarn('external', `openExternal failed: ${err.message}`)
  })
}

/** Navigation remains in this plugin, or its explicitly registered development origin. */
export function isInternalNavigation(url: string, pluginId: string): boolean {
  try {
    const target = new URL(url)
    if (target.protocol === 'enest:') return target.hostname === 'plugin' && target.pathname.split('/')[1] === pluginId
    const devUrl = pluginRegistry.get(pluginId)?.devUrl
    return !!devUrl && target.origin === new URL(devUrl).origin
  } catch { return false }
}
