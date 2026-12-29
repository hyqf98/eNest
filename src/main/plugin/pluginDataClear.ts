/** 插件数据重置保留安装包、启用状态和安装来源。未归属清理只接受宿主管理的私有命名空间。 */
import { rm } from 'node:fs/promises'
import { DATA_SUBDIR } from '@shared/shell/application'
import type { OrphanDataClearResult, PluginDataClearResult } from '@shared/types/appData'
import { getDevPluginSource } from '@main/dev/devPluginRuntime'
import { logWarn } from '@main/logs/logService'
import { existingOwnedDirectory } from '@main/paths/ownedDirectory'
import { getAppPaths, retainAppPaths } from '@main/paths/pathsService'
import { refreshPluginMemoryAfterClose } from '@main/plugin/diagnostics/pluginMemoryMonitor'
import { withInstallLock } from './PluginInstaller'
import { pluginRegistry } from './PluginRegistry'
import { isPackageId } from './packageIdentity'
import { assertNoDevSourceOverlap } from './packageOwnership'
import { clearOwnedPluginData, withClosedPlugin } from './pluginDataCleanup'
import { collectPluginDataUsage, PRIVATE_STORAGE_DIRS, isStorageNamespace, reservedStorageNamespaces } from './pluginDataUsage'

/** 在扫描前记录目标，等待安装锁和资源退出期间不能把请求转交给刚换上的另一份插件。 */
function selectTarget(id: string) {
  return { id, build: pluginRegistry.getInstalledPackage(id), source: getDevPluginSource(id) }
}

async function clearTarget({ id, build, source }: ReturnType<typeof selectTarget>): Promise<void> {
  const assertSelected = () => {
    const current = pluginRegistry.getInstalledPackage(id)
    if (!build && !source || current?.rootPath !== build?.rootPath || current?.buildRevision !== build?.buildRevision
      || getDevPluginSource(id) !== source || !pluginRegistry.getInstalledDescriptor(id)) {
      throw new Error('插件已被移除或更换，请刷新后重试')
    }
  }
  await withInstallLock(id, async () => {
    assertSelected()
    await withClosedPlugin(id, 'reset', async () => {
      assertSelected()
      const errors = await clearOwnedPluginData(id, 'reset')
      if (errors.length) throw new Error(errors.join('；'))
    })
  })
}

/** 单独清理和整批清理都锁定本次选中的数据根，整批只统计一次、刷新一次运行状态。 */
export async function clearPluginDataFor(pluginId?: string): Promise<PluginDataClearResult> {
  if (pluginId !== undefined && !isPackageId(pluginId)) throw new Error('Invalid plugin id')
  const release = retainAppPaths()
  try {
    const targets = pluginId === undefined
      ? pluginRegistry.getInstalledDescriptors().map(item => selectTarget(item.id))
      : [selectTarget(pluginId)]
    const before = await collectPluginDataUsage(new Set(targets.map(item => item.id)))
    const bytesOf = new Map(before.plugins.map(item => [item.pluginId, item.total - item.packageBytes]))
    let releasedBytes = 0
    let cleared = 0
    const failed: Record<string, string> = {}
    for (const target of targets) {
      try {
        await clearTarget(target)
        cleared++
        releasedBytes += bytesOf.get(target.id) ?? 0
      } catch (error) {
        failed[target.id] = error instanceof Error ? error.message : String(error)
      }
    }
    await refreshPluginMemoryAfterClose().catch(error => logWarn('plugin-data', `运行状态刷新失败：${String(error)}`))
    return { ok: Object.keys(failed).length === 0, cleared, failed, releasedBytes }
  } finally { release() }
}

/** 删除前重新核实来源。统计时看到的目录可能已随重新安装、开发登记或源码迁移重新获得所有者。 */
export async function clearOrphanData(): Promise<OrphanDataClearResult> {
  const releasePaths = retainAppPaths()
  try {
    const usage = await collectPluginDataUsage()
    const sources = await pluginRegistry.getDevSourcePaths()
    const revision = pluginRegistry.getInstalledRevision()
    const reserved = await reservedStorageNamespaces()
    const failed: string[] = []
    let removed = 0
    for (const orphan of usage.orphans) {
      const segments = orphan.relativePath.split('/')
      const [data, bucket, hash] = segments
      try {
        if (segments.length !== 3 || data !== DATA_SUBDIR || !PRIVATE_STORAGE_DIRS.some(name => name === bucket)
          || !isStorageNamespace(hash)) throw new Error('无效的插件私有目录')
        if (reserved.has(hash)) continue
        const directory = await existingOwnedDirectory(usage.dataRoot, ...segments)
        if (!directory) continue
        await assertNoDevSourceOverlap([directory], sources)
        if (pluginRegistry.getInstalledRevision() !== revision) {
          failed.push('清理期间插件列表已变化，请刷新后重试')
          break
        }
        await rm(directory, { recursive: true, force: true, maxRetries: 3 })
        removed++
      } catch (error) {
        failed.push(`${orphan.relativePath}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return { ok: failed.length === 0, removed, failed }
  } finally { releasePaths() }
}
