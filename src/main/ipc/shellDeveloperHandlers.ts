/** 提供开发插件登记、重载与诊断 IPC；开始、停止或导出性能采集只允许原生壳调用。 */
import { getTrustedSurfaceRole, handleShellIpc } from '@main/ipc/ipcSecurity'
import { getPluginDiagnostics } from '@main/plugin/diagnostics/pluginDiagnostics'
import { getPluginMemorySnapshot } from '@main/plugin/diagnostics/pluginMemoryMonitor'
import { startPerformanceCapture, getPerformanceCaptureState, stopPerformanceCapture, exportPerformanceCapture } from '@main/plugin/diagnostics/pluginPerformanceCapture'
import { type IpcMainInvokeEvent } from 'electron'
import { IpcChannels } from '@shared/types/ipc'
import { toTabId } from '@shared/plugin/identity'
import type { DevPluginLoadOptions } from '@shared/types/plugin/development'
import { forgetDevPlugin, dropUninstalledDevRegistration, pickAndLoadDevPlugin } from '@main/dev/DevConsole'
import { listMissingDevPlugins, readDevPluginRecords, setDevPluginKillOnHide } from '@main/dev/devPluginsStore'
import { pluginHost } from '@main/plugin/PluginHost'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { refreshPluginBackgrounds } from '@main/plugin/pluginBackgroundRuntime'
import { getPluginCallTrace } from '@main/ipc/pluginHandlers'
import { getShellWebContents, sendShellEvent } from '@main/window/createShellWindow'
import { subscribePerformance, unsubscribePerformance } from '@main/sys/systemMetricsService'

function captureForShell<T>(event: IpcMainInvokeEvent, action: () => T): T {
  if (getTrustedSurfaceRole(event.sender.id) !== 'shell') throw new Error('Performance capture requires the native shell settings surface')
  return action()
}

export function registerShellDeveloperHandlers(): void {
  handleShellIpc(IpcChannels.ShellGetPluginDiagnostics, () => getPluginDiagnostics())
  handleShellIpc(IpcChannels.ShellGetPluginMemorySnapshot, (_event, force?: boolean) => getPluginMemorySnapshot(force === true))
  handleShellIpc(IpcChannels.ShellStartPerformanceCapture, event => captureForShell(event, startPerformanceCapture))
  handleShellIpc(IpcChannels.ShellGetPerformanceCaptureState, event => captureForShell(event, getPerformanceCaptureState))
  handleShellIpc(IpcChannels.ShellStopPerformanceCapture, event => captureForShell(event, stopPerformanceCapture))
  handleShellIpc(IpcChannels.ShellExportPerformanceCapture, (event, en?: unknown) => captureForShell(event, () => exportPerformanceCapture(en === true)))

  // 性能帧走专用通道而不是 shell:event 总线：每秒一帧，不该让首页、安装面板这些表面也跟着收。
  handleShellIpc(IpcChannels.ShellPerformanceSubscribe, event => {
    if (getTrustedSurfaceRole(event.sender.id) !== 'shell') throw new Error('Performance frames require the native shell settings surface')
    const sender = event.sender
    // 发送失败由采样服务统一摘掉订阅，避免失去接收端后仍在后台采集。
    subscribePerformance(sender.id, frame => sender.send(IpcChannels.ShellPerformanceEvent, frame), () => sender.isDestroyed())
  })
  handleShellIpc(IpcChannels.ShellPerformanceUnsubscribe, event => {
    if (getTrustedSurfaceRole(event.sender.id) !== 'shell') return
    unsubscribePerformance(event.sender.id)
  })

  handleShellIpc(IpcChannels.ShellLoadDevPlugin, async (_e, dirPath?: string, options: DevPluginLoadOptions = {}) => {
    try {
      if (options && (typeof options !== 'object' || Array.isArray(options))) throw new Error('Invalid development options')
      const summary = await pickAndLoadDevPlugin(dirPath, options)
      if (!summary) return { ok: false, error: 'cancelled' }
      // 已打开的同 id 插件先关掉：rootPath / development.main 可能已变，必须重建 View
      if (pluginHost.isOpen(summary.id)) {
        await pluginHost.closePlugin(toTabId(summary.id), 'tab-close')
      }
      sendShellEvent({ type: 'plugins-changed' })
      // Refresh declarative backgrounds for development plugins.
      refreshPluginBackgrounds()
      return { ok: true, data: summary }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  handleShellIpc(IpcChannels.ShellReloadPlugin, (_e, tabId: string) => {
    pluginHost.reloadPlugin(tabId)
    return { ok: true }
  })

  /** 登记了但已无法加载的开发插件（目录被移走 / 清单读不出 / id 变了）：只读，供设置页置灰展示。 */
  handleShellIpc(IpcChannels.ShellListMissingDevPlugins, async () =>
    listMissingDevPlugins(new Set(pluginRegistry.list().filter((plugin) => plugin.dev).map((plugin) => plugin.id))))

  handleShellIpc(IpcChannels.ShellForgetDevPlugin, async (_e, pluginId: string) => {
    if (typeof pluginId !== 'string' || !pluginId) return { ok: false, error: '开发插件不存在' }
    // 已失效的开发插件（目录被移走 / id 变了）不在 registry 里，没有视图、服务或监听可释放，只去掉登记。
    if (!pluginRegistry.get(pluginId)?.dev) {
      if (!(await readDevPluginRecords()).some((record) => record.id === pluginId)) return { ok: false, error: '开发插件不存在' }
      try {
        await dropUninstalledDevRegistration(pluginId)
        sendShellEvent({ type: 'plugins-changed' })
        return { ok: true }
      } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
    }
    try {
      await forgetDevPlugin(pluginId)
      await pluginRegistry.scan()
      refreshPluginBackgrounds()
      return { ok: true }
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })

  /** dev 插件「退出即杀」开关：内存生效 + 持久化 dev.json；enabled 省略时仅查询当前状态 */
  handleShellIpc(IpcChannels.ShellSetDevKillOnHide, (_e, pluginId: string, enabled?: boolean) => {
    try {
      if (typeof pluginId !== 'string' || !pluginId) return { ok: false, error: 'pluginId required' }
      if (enabled !== undefined) {
        pluginHost.setKillOnHide(pluginId, enabled === true)
        void setDevPluginKillOnHide(pluginId, enabled === true)
      }
      return { ok: true, data: pluginHost.getKillOnHide(pluginId) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  /** plugin:call 调用跟踪环形缓冲读取（DevConsole「调用跟踪」面板轮询用） */
  handleShellIpc(IpcChannels.ShellGetPluginTrace, () => getPluginCallTrace())

  handleShellIpc(IpcChannels.ShellOpenDevTools, async (_e, tabId?: string) => {
    const target = tabId ?? pluginHost.getActive()
    if (target) {
      try { await pluginHost.openDevTools(target, 'detach') }
      catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
    } else {
      getShellWebContents()?.openDevTools({ mode: 'detach' })
    }
    return { ok: true }
  })
}
