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
      logWarn('home', `registration failed for ${source}: ${(error as Error).message}`)
      return { ok: false, error: 'home registration failed' }
    }
  })
}

export function registerPluginLifecycleAcknowledgement(): void {
  // beforeClose / beforeSuspend / save-requested share owner- and operation-bound acknowledgements.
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
