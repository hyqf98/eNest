/** 集中为运行实例登记资源回收任务；退役时释放所属资源，未落盘的存储保留待重试。 */
import type { Session } from 'electron'
import type { PluginRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { releasePluginEndpoints } from '@main/plugin/pluginSessionPolicy'
import { releasePluginHotkeys } from '@main/hotkey/pluginRuntimeHotkeys'
import { contributionRegistry } from '@main/contrib/ContributionRegistry'
import { releasePluginActivities } from '@main/plugin/activityRegistry'
import { forgetQuickEnterInput, readQuickEnterInput } from '@main/launcher/quickInputContext'
import { stopPluginProcesses } from '@main/plugin/pluginOwnedProcesses'
import { releaseSockets } from '@main/net/socketBridge'
import { releaseLocalFiles } from '@main/plugin/localFiles'
import { releasePluginStorage } from '@main/db/pluginStorage'

export function bindPluginRuntimeResources(scope: PluginRuntimeScope, session: Session, clearInputContext: () => void): void {
  const { pluginId, generation } = scope.owner
  scope.addDisposer(() => releasePluginEndpoints(pluginId))
  scope.addDisposer(() => session.closeAllConnections())
  scope.addDisposer(() => releasePluginHotkeys(pluginId))
  scope.addDisposer(() => { contributionRegistry.releaseQuickProviders(pluginId) })
  scope.addDisposer(() => releasePluginActivities(pluginId))
  scope.addDisposer(clearInputContext)
  scope.addDisposer(() => { if (readQuickEnterInput(pluginId, generation)) forgetQuickEnterInput(pluginId) })
  scope.addDisposer(() => stopPluginProcesses(pluginId, generation))
  scope.addDisposer(() => releaseSockets(pluginId, generation))
  scope.addDisposer(() => releaseLocalFiles(pluginId))
  scope.addDisposer(() => { if (!releasePluginStorage(pluginId)) throw new Error('pending local storage writes retained for retry') })
}
