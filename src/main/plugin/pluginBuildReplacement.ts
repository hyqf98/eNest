/** 在安装器替换插件包前确认路径归属，暂时阻断对应构建的实例；替换结果再决定是否恢复。 */
import { basename, dirname, join } from 'node:path'
import { logWarn } from '@main/logs/logService'
import { getAppPaths, retainAppPaths } from '@main/paths/pathsService'
import { selectsInstalledVersion } from './packageIdentity'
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
    async beforeReplace(id, dest) {
      if (dirname(dest) !== join(getAppPaths().plugins, id)) throw new Error('Plugin installation data root changed')
      const releasePaths = retainAppPaths()
      try {
        await ownedPackageVersion(getAppPaths().plugins, id, basename(dest), await pluginRegistry.getDevSourcePaths())
        const previous = pluginRegistry.getInstalledPackage(id)
        if (pluginRegistry.get(id)?.dev || !previous || !selectsInstalledVersion(basename(dest), previous.version)) return releasePaths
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
      if (pluginRegistry.get(id)?.dev || !selectsInstalledVersion(basename(rootPath), previous?.version)) return
      await clearCompiledCache(id)
    }
  })
}
