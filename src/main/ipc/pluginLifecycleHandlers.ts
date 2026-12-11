/** 接收插件首页贡献及生命周期确认；从发送者解析插件归属，不信任页面自报身份。 */
import { isPluginPageUrl } from '@main/plugin/pluginSessionPolicy'
import { ipcMain } from 'electron'
import { IpcChannels } from '@shared/types/ipc'
import { pluginHost } from '@main/plugin/PluginHost'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { getRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { logWarn } from '@main/logs/logService'
import { registerDeclaredHomeContribution } from '@main/home/homeRegistry'
import { isIndexSyncActivation } from '@main/plugin/pluginInteractionPolicy'

export function registerPluginHomeContributionHandler(): void {
  ipcMain.handle(IpcChannels.PluginHomeRegister, async (event, contribution: unknown) => {
    const senderId = event.sender.id
    const source = pluginHost.getPluginIdByWebContentsId(senderId)
    if (!source || event.sender.isDestroyed() || event.senderFrame !== event.sender.mainFrame || !isPluginPageUrl(event.senderFrame.url, source, pluginRegistry.get(source)?.devUrl)) {
      return { ok: false, error: 'unauthorized sender' }
    }
    const scope = getRuntimeScope(source)
    const allowed = (): boolean => scope?.owner.wcId === senderId && scope.isCurrent() && !scope.isClosing && !event.sender.isDestroyed()
    if (!allowed()) return { ok: false, error: 'plugin runtime is closing or stale' }
    if (isIndexSyncActivation(scope!)) return { ok: false, error: 'Index synchronization may only read local plugin data' }
    try {
      const result = await registerDeclaredHomeContribution(source, contribution)
      return allowed() ? result : { ok: false, error: 'plugin runtime is closing or stale' }
    } catch (error) {
      // 真实原因回给插件作者：上一行已经取到 message，这里再压成通用文案就白取了。
      const detail = (error instanceof Error ? error.message : String(error)).trim().slice(0, 500)
      logWarn('home', `registration failed for ${source}: ${detail}`)
      return { ok: false, error: detail || 'home registration failed' }
    }
  })
}

export function registerPluginLifecycleAcknowledgement(): void {
  // 关闭、休眠和保存共用确认通道，每次回执都绑定发起操作及当前发送者。
  ipcMain.on(
    IpcChannels.PluginLifecycleAck,
    (event, payload?: { event?: string; operationId?: string; success?: boolean }) => {
      const hostPluginId = pluginHost.getPluginIdByWebContentsId(event.sender.id)
      if (!hostPluginId || event.senderFrame !== event.sender.mainFrame || !isPluginPageUrl(event.senderFrame.url, hostPluginId, pluginRegistry.get(hostPluginId)?.devUrl)) return
      if (payload?.event === 'beforeClose' || payload?.event === 'beforeSuspend' || payload?.event === 'save-requested') {
        pluginHost.ackBeforeClose(hostPluginId, event.sender.id, payload.operationId, payload.success !== false)
      }
    }
  )
}
