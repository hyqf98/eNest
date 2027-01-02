/** 在安装器替换插件包前确认路径归属，暂时阻断对应构建的实例；替换结果再决定是否恢复。 */
import { basename, dirname, join } from 'node:path'
import { logWarn } from '@main/logs/logService'
import { getAppPaths, retainAppPaths } from '@main/paths/pathsService'
import { compareVersions, selectsInstalledVersion } from './packageIdentity'
import { ownedPackageVersion } from './packageOwnership'
import { setPluginInstallLifecycleHooks } from '@main/plugin/PluginInstaller'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { invalidatePluginCodeCache, invalidatePluginFileCache } from '@main/plugin/pluginProtocol'

/** 显式重载和构建替换共用编译缓存清理；清理失败不撤销已发布的构建。 */
export async function clearCompiledCache(pluginId: string): Promise<void> {
  try { await invalidatePluginCodeCache(pluginId) }
  catch (error) { logWarn('lifecycle', `${pluginId}: code cache invalidation failed: ${String(error)}`) }
}

/** 由宿主注册运行时交接回调，使安装逻辑不必直接依赖插件实例协调器。 */
export function bindPluginBuildReplacement(prepare: (pluginId: string) => Promise<(restorable: boolean) => void>): void {
  setPluginInstallLifecycleHooks({
    async beforeReplace(id, dest, source) {
      if (dirname(dest) !== join(getAppPaths().plugins, id)) throw new Error('Plugin installation data root changed')
      const releasePaths = retainAppPaths()
      try {
        const version = basename(dest)
        await ownedPackageVersion(getAppPaths().plugins, id, version, await pluginRegistry.getDevSourcePaths())
        const previous = pluginRegistry.getInstalledPackage(id)
        const dev = pluginRegistry.isDevPlugin(id)
        // 下载期间可能已有其他任务完成，或用户改为加载开发目录。在同一插件的安装锁内复核，避免误关新实例。
        if (source === 'market') {
          if (dev) throw new Error('当前使用开发版，请先在开发者控制台移除开发目录再安装市场版。')
          if (previous && compareVersions(version, previous.version) <= 0) {
            throw new Error('本机已安装相同或更高版本，请刷新插件列表。')
          }
        }
        if (dev || !previous || !selectsInstalledVersion(version, previous.version)) return releasePaths
        const resume = await prepare(id)
        return restorable => {
          try {
            if (!restorable && previous.rootPath === dest) pluginRegistry.removeInstalledBuild(id)
            resume(restorable || previous.rootPath !== dest)
          } finally { releasePaths() }
        }
      }
      catch (error) { releasePaths(); throw error }
    },
    async afterReplace(id, rootPath) {
      invalidatePluginFileCache(rootPath)
      const previous = pluginRegistry.getInstalledPackage(id)
      if (pluginRegistry.isDevPlugin(id) || !selectsInstalledVersion(basename(rootPath), previous?.version)) return
      await clearCompiledCache(id)
    }
  })
}
