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
import { forgetDirectoryGrant, restoreDirectoryGrant } from '@main/plugin/localDirectoryGrant'
import { releasePluginStorage } from '@main/db/pluginStorage'
import { releaseTrayMenuState } from '@main/window/trayService'
import { releasePluginDroplets } from '@main/droplet/dropletService'

export function bindPluginRuntimeResources(scope: PluginRuntimeScope, session: Session, clearInputContext: () => void): void {
  const { pluginId, generation } = scope.owner
  scope.addDisposer(() => releasePluginEndpoints(pluginId))
  scope.addDisposer(() => session.closeAllConnections())
  scope.addDisposer(() => releasePluginHotkeys(pluginId))
  scope.addDisposer(() => { contributionRegistry.releaseQuickProviders(pluginId) })
  // 托盘菜单项的运行时改写随实例失效，菜单回到清单声明。
  scope.addDisposer(() => releaseTrayMenuState(pluginId))
  // 水滴屏上的活动与未显示的消息跟着实例走：实例没了，它们也一并收掉。
  scope.addDisposer(() => releasePluginDroplets(pluginId))
  scope.addDisposer(() => releasePluginActivities(pluginId))
  scope.addDisposer(clearInputContext)
  scope.addDisposer(() => { if (readQuickEnterInput(pluginId, generation)) forgetQuickEnterInput(pluginId) })
  scope.addDisposer(() => stopPluginProcesses(pluginId, generation))
  scope.addDisposer(() => releaseSockets(pluginId, generation))
  scope.addDisposer(() => releaseLocalFiles(pluginId))
  // 实例退役后当前代次的目录句柄随之失效；持久授权记录留着，下次打开再签发
  scope.addDisposer(() => forgetDirectoryGrant(pluginId))
  scope.addDisposer(() => { if (!releasePluginStorage(pluginId)) throw new Error('pending local storage writes retained for retry') })
  // 持续目录授权在实例启动时恢复：读记录、验目录身份、签发本代次句柄。失败只影响这一项，不阻断实例
  void restoreDirectoryGrant(pluginId, scope).catch(() => { forgetDirectoryGrant(pluginId) })
}
