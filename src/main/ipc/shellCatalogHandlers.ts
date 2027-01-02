/** 分发插件目录、包管理及 README 读取；展示资源跟随匹配版本，不直接读取页面给出的文件。 */
import { handleShellIpc } from '@main/ipc/ipcSecurity'
import { readFile } from 'node:fs/promises'
import { IpcChannels } from '@shared/types/ipc'
import type { PluginLaunchPatch } from '@shared/types/plugin/launchSettings'
import type { MarketInstallOptions } from '@shared/types/plugin/marketInstall'
import { logInfo, logWarn } from '@main/logs/logService'
import { pluginHost } from '@main/plugin/PluginHost'
import { resolvePluginFile } from '@main/plugin/pluginPaths'
import { fetchMarketReadme } from '@main/plugin/market/marketClient'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { enqueueInstall, enqueueInstallFromUrl, getInstallQueueState } from '@main/plugin/installQueue'
import { uninstallPlugin } from '@main/plugin/PluginUninstaller'
import { cancelPluginDeadlineTasks } from '@main/timer/deadlineTaskService'
import { refreshPluginBackgrounds, stopPluginBackground } from '@main/plugin/pluginBackgroundRuntime'
import { setPluginLaunch, releasePluginLaunchHotkey, applyPluginLaunchHotkeys } from '@main/hotkey/pluginLaunchHotkeys'

/** Details are version-matched package resources, including source-preview's fixed mapping. */
async function readPluginReadme(pluginId: string): Promise<string> {
  const root = pluginRegistry.getAssetRootPath(pluginId)
  const path = pluginRegistry.getAssetManifest(pluginId)?.market?.readme
  if (!root || !path) {
    const summary = pluginRegistry.get(pluginId)
    const resource = pluginRegistry.getCatalogResources(pluginId).readme
    return !summary?.installed && resource?.source === 'remote' ? fetchMarketReadme(resource) : ''
  }
  const file = await resolvePluginFile(root, path, pluginRegistry.isDevSource(pluginId))
  if (!file) return ''
  const info = await import('node:fs/promises').then(fs => fs.stat(file))
  if (info.size > 512 * 1024) throw new Error('插件说明超过 512 KiB')
  return readFile(file, 'utf-8')
}

export function registerShellCatalogHandlers(): void {
  handleShellIpc(IpcChannels.ShellGetPlugins, () => pluginRegistry.list())
  handleShellIpc(IpcChannels.ShellGetMarketStatus, (_event, refresh?: boolean) => pluginRegistry.getMarketStatus(refresh === true))

  /** 由卸载器统一回收快捷键和后台订阅，页面调用和首页调用接收同一结果。 */
  handleShellIpc(IpcChannels.ShellUninstallPlugin, async (_e, pluginId: string, expectedVersion?: string) => {
    try {
      const id = String(pluginId ?? '').trim()
      if (!id) return { ok: false, error: 'plugin id required' }
      if (expectedVersion !== undefined) {
        const current = pluginRegistry.get(id)
        if (!current?.installed || current.dev || current.broken || current.version !== expectedVersion) {
          return { ok: false, error: '插件安装信息已变化，请刷新列表后重新确认卸载。' }
        }
      }
      logInfo('ipc', `shell:uninstall-plugin ${id}`)
      return await uninstallPlugin(id)
    } catch (err) {
      logWarn('ipc', `shell:uninstall-plugin failed: ${(err as Error).message}`)
      return { ok: false, error: (err as Error).message }
    }
  })

  /**
   * shell:set-plugin-enabled — 启用/禁用已安装插件。
   * 持久化到 ~/.eNest/plugins/disabled.json；成功返回更新后的 summary。
   */
  handleShellIpc(
    IpcChannels.ShellSetPluginEnabled,
    async (_e, pluginId: string, enabled: boolean) => {
      try {
        const id = String(pluginId ?? '').trim()
        if (!id) return { ok: false, error: 'plugin id required' }
        logInfo('ipc', `shell:set-plugin-enabled ${id} → ${enabled !== false}`)
        const release = enabled === false ? pluginHost.blockPlugin(id) : () => {}
        let summary
        try {
          if (enabled === false) {
            stopPluginBackground(id, 'plugin disabled')
            await cancelPluginDeadlineTasks(id)
            await pluginHost.closePlugin(id)
          }
          summary = await pluginRegistry.setPluginEnabled(id, enabled !== false)
        } finally { release() }
        // Update generic background subscriptions after enable/disable.
        refreshPluginBackgrounds()
        // 快捷启动热键随启停释放/重注册（apply 内部跳过禁用插件）
        if (enabled === false) releasePluginLaunchHotkey(id)
        else applyPluginLaunchHotkeys()
        return { ok: true, data: summary }
      } catch (err) {
        logWarn('ipc', `shell:set-plugin-enabled failed: ${(err as Error).message}`)
        return { ok: false, error: (err as Error).message }
      }
    }
  )

  /** Quick 搜索的启动方式与触发词；全局快捷键由独立接口管理。 */
  handleShellIpc(
    IpcChannels.ShellSetPluginLaunch,
    async (
      _e,
      pluginId: string,
      patch: PluginLaunchPatch
    ) => {
      try {
        const id = String(pluginId ?? '').trim()
        if (!id) return { ok: false, error: 'plugin id required' }
        return await setPluginLaunch(id, patch ?? {})
      } catch (err) {
        logWarn('ipc', `shell:set-plugin-launch failed: ${(err as Error).message}`)
        return { ok: false, error: (err as Error).message }
      }
    }
  )

  /**
   * shell:install-market-plugin — 从市场安装/更新插件。
   * 策略：远程 assetUrl 入队下载（进度经 install-progress）；本地源码插件走开发者控制台，不在此安装。
   * force=true 时只更新现有安装（损坏时可同版修复）。每个请求都按确认时的版本核对。
   */
  handleShellIpc(
    IpcChannels.ShellInstallMarketPlugin,
    async (_e, pluginId: string, opts?: MarketInstallOptions) => {
      try {
        const id = String(pluginId ?? '').trim()
        if (!id) return { ok: false, error: 'plugin id required' }
        const force = opts?.force === true
        const existing = pluginRegistry.get(id)
        if (!existing) return { ok: false, error: `plugin not found: ${id}` }
        const expected = opts?.expected
        if (force && !existing.installed) return { ok: false, error: '插件已卸载，请刷新列表。' }
        if (expected !== undefined && (!force || !expected || existing.version !== expected.installedVersion
          || !existing.latestVersion || existing.latestVersion !== expected.targetVersion)) {
          return { ok: false, error: '插件版本已变化，请刷新列表后重新确认升级。' }
        }

        // 已安装且非强制 → 直接返回（幂等）
        if (existing.installed && !force) {
          return { ok: true, data: { ok: true, mode: 'already', name: existing.name } }
        }
        if (existing.dev) return { ok: false, error: '当前使用开发版，请在开发目录更新插件。' }
        if (existing.installed && !existing.latestVersion) return { ok: false, error: '当前没有可用的新版本。' }

        // 远程下载入队
        const remote = pluginRegistry.getRemoteEntry(id)
        if (force && remote?.version !== existing.latestVersion) return { ok: false, error: '市场版本已变化，请重新检查更新。' }
        if (!remote?.assetUrl) {
          return {
            ok: false,
            error: force
              ? `no remote asset to update: ${id}`
              : `plugin not installable: ${id}（远程市场无可用资产）`
          }
        }
        const job = enqueueInstallFromUrl(remote.assetUrl, {
          name: remote.name || id,
          sha256: remote.assetSha256,
          identity: { id, version: remote.version }
        })
        logInfo('ipc', `shell:install-market-plugin ${id} queued remote job=${job.id}`)
        return {
          ok: true,
          data: { ok: true, mode: 'remote', jobId: job.id, name: remote.name }
        }
      } catch (err) {
        logWarn('ipc', `shell:install-market-plugin failed: ${(err as Error).message}`)
        return { ok: false, error: (err as Error).message }
      }
    }
  )

  handleShellIpc(IpcChannels.ShellGetPluginReadme, (_e, pluginId: string) =>
    readPluginReadme(String(pluginId ?? ''))
  )

  // —— 插件安装（拖拽 / 路径）——

  /**
   * shell:install-plugin — 将本地文件夹或 .enestplugin 入队安装。
   * 立即返回任务摘要；进度与结果经 shell:event（install-progress / install-queue / install-result）推送。
   */
  handleShellIpc(IpcChannels.ShellInstallPlugin, (_e, sourcePath: string) => {
    try {
      const path = String(sourcePath ?? '').trim()
      if (!path) return { ok: false, error: 'source path required' }
      logInfo('ipc', `shell:install-plugin ${path}`)
      const job = enqueueInstall(path)
      return { ok: true, data: job }
    } catch (err) {
      logWarn('ipc', `shell:install-plugin failed: ${(err as Error).message}`)
      return { ok: false, error: (err as Error).message }
    }
  })

  /** shell:get-install-queue — 查询当前 active / waiting 列表 */
  handleShellIpc(IpcChannels.ShellGetInstallQueue, () => getInstallQueueState())
}
