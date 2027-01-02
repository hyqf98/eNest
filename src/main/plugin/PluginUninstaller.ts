/** 卸载先核实安装来源并关闭写入者。活动构建移出原位后才清数据，失败时恢复卸载入口。 */
import { randomUUID } from 'node:crypto'
import { lstat, readdir, rename, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { PLUGINS_DIR } from '@shared/shell/application'
import { contributionRegistry } from '@main/contrib/ContributionRegistry'
import { dropUninstalledDevRegistration } from '@main/dev/DevConsole'
import { getDevPluginSource } from '@main/dev/devPluginRuntime'
import { logInfo, logWarn } from '@main/logs/logService'
import { existingOwnedDirectory } from '@main/paths/ownedDirectory'
import { getAppPaths, getAppPathsGeneration, retainAppPaths } from '@main/paths/pathsService'
import { settingsStore } from '@main/settings/SettingsStore'
import { themePackRegistry } from '@main/theme/themePacks'
import { sendShellEvent } from '@main/window/createShellWindow'
import { pluginHost } from './PluginHost'
import { withInstallLock, cancelPluginInstalls } from './PluginInstaller'
import { pluginRegistry } from './PluginRegistry'
import { isPackageId, isPackageVersion } from './packageIdentity'
import { assertNoDevSourceOverlap, ownedPackageVersion } from './packageOwnership'
import { clearOwnedPluginData, pluginPartitionDirectory, runCleanupSteps, withClosedPlugin } from './pluginDataCleanup'
import { clearPluginDisabled, persistPluginEnabled } from './pluginEnabledStore'
import { invalidatePluginFileCache } from './pluginProtocol'
import { clearPluginSource } from './pluginSourceStore'

export interface UninstallResult {
  ok: boolean
  error?: string
}

/** 两个卸载入口共用一份结果，等快捷键、设置和插件数据都处理完才通知界面。 */
export async function uninstallPlugin(pluginId: string): Promise<UninstallResult> {
  if (!isPackageId(pluginId)) return { ok: false, error: 'Invalid plugin id' }
  const installed = pluginRegistry.getInstalledPackage(pluginId), source = getDevPluginSource(pluginId)
  const summary = pluginRegistry.get(pluginId)
  if (!installed && !source || !summary?.installed) return { ok: false, error: 'Plugin is not installed locally' }
  const generation = getAppPathsGeneration(), releasePaths = retainAppPaths()
  const paths = getAppPaths()
  const assertSelected = () => {
    const current = pluginRegistry.getInstalledPackage(pluginId)
    if (generation !== getAppPathsGeneration() || current?.rootPath !== installed?.rootPath || current?.buildRevision !== installed?.buildRevision
      || current && (current.manifest.id !== pluginId || current.rootPath !== join(paths.plugins, pluginId, current.version))
      || getDevPluginSource(pluginId) !== source || !pluginRegistry.get(pluginId)?.installed) throw new Error('Local registration changed')
  }
  let result: UninstallResult
  try {
    await existingOwnedDirectory(paths.root, PLUGINS_DIR, ...(installed ? [pluginId] : []))
    assertSelected()
    cancelPluginInstalls(pluginId)
    result = await withInstallLock(pluginId, async () => {
      assertSelected()
      const sources = await pluginRegistry.getDevSourcePaths()
      const tree = installed ? await ownedInstallTree(pluginId, installed.version, sources) : null
      assertSelected()
      const removed = await withClosedPlugin(pluginId, 'uninstall', async () => {
        assertSelected()
        if (summary.rootPath) invalidatePluginFileCache(summary.rootPath)
        return uninstallClosed(pluginId, tree)
      })
      // 关闭窗口、清理数据时其他页面仍可能按旧目录提交升级。释放安装锁前一并作废。
      if (removed.ok) cancelPluginInstalls(pluginId)
      return removed
    })
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : String(error) }
  } finally { releasePaths() }
  if (result.ok) logInfo('uninstall', `done ${pluginId}`)
  else logWarn('uninstall', `${pluginId}: ${result.error}`)
  sendShellEvent({ type: 'plugins-changed' })
  sendShellEvent({ type: 'uninstall-result', pluginId, name: summary.name || pluginId, ...result })
  return result
}

interface OwnedInstallTree { directory: string; activeVersion: string; versions: string[] }

async function ownedInstallTree(id: string, activeVersion: string, sources: string[]): Promise<OwnedInstallTree> {
  const paths = getAppPaths()
  const directory = await existingOwnedDirectory(paths.root, PLUGINS_DIR, id)
  if (!directory) throw new Error('Installed package directory changed')
  const versions: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isPackageVersion(entry.name) || entry.name === activeVersion) continue
    if (await ownedPackageVersion(paths.plugins, id, entry.name, sources, true)) versions.push(entry.name)
  }
  if (!await ownedPackageVersion(paths.plugins, id, activeVersion, sources)) throw new Error('Installed package directory changed')
  return { directory, activeVersion, versions }
}

/** 旧版本先删。活动版本同盘改名，系统占用导致移不走时不会开始清理用户数据。 */
async function stageRemoval(id: string, tree: OwnedInstallTree) {
  const paths = getAppPaths(), sources = await pluginRegistry.getDevSourcePaths()
  for (const version of tree.versions) {
    const directory = await ownedPackageVersion(paths.plugins, id, version, sources)
    if (!directory) throw new Error('Installed package directory changed')
    await rm(directory, { recursive: true, maxRetries: 3 })
  }
  const original = await ownedPackageVersion(paths.plugins, id, tree.activeVersion, sources)
  if (!original) throw new Error('Installed package directory changed')
  const name = `.uninstall-${randomUUID()}`
  const staged = join(tree.directory, name)
  const identity = await lstat(original, { bigint: true })
  await rename(original, staged)
  async function verify() {
    const directory = await existingOwnedDirectory(paths.root, PLUGINS_DIR, id, name)
    const current = directory && await lstat(directory, { bigint: true })
    if (!current || directory !== staged || current.dev !== identity.dev || current.ino !== identity.ino) {
      throw new Error('临时安装目录已变化，请检查插件目录')
    }
  }
  return {
    async restore() {
      await verify()
      const occupied = await lstat(original).catch(error => { if (error.code === 'ENOENT') return null; throw error })
      if (occupied) throw new Error(`原安装位置已被占用，保留临时安装包 ${name}`)
      await rename(staged, original)
    },
    async remove() {
      await assertNoDevSourceOverlap([staged], await pluginRegistry.getDevSourcePaths())
      await verify()
      // 被占用的文件会阻止删除，保留清单到最后，重试时仍可核实版本和归属。
      for (const child of await readdir(staged)) {
        if (child !== 'plugin.json') await rm(join(staged, child), { recursive: true, maxRetries: 3 })
      }
      await rm(staged, { recursive: true, maxRetries: 3 })
    }
  }
}

async function removeThemePacks(id: string, ownedPack?: string): Promise<void> {
  await pluginRegistry.waitForThemeContributions(id)
  const removedPackIds = await themePackRegistry.removeBySource(id)
  if (!removedPackIds.length && !ownedPack) return
  const { packId } = settingsStore.getTheme()
  if (packId && (removedPackIds.includes(packId) || packId === ownedPack) && !themePackRegistry.get(packId)) {
    await settingsStore.setTheme({ packId: undefined })
  }
  sendShellEvent({ type: 'theme-packs-changed' })
}

async function uninstallClosed(id: string, tree: OwnedInstallTree | null): Promise<UninstallResult> {
  const selectedPack = settingsStore.getTheme().packId
  const ownedPack = selectedPack && themePackRegistry.get(selectedPack)?.source === id ? selectedPack : undefined
  const wasDisabled = !pluginRegistry.isEnabled(id)
  const hasSource = pluginRegistry.isDevPlugin(id)
  const staged = tree && await stageRemoval(id, tree)
  try {
    const errors = await clearOwnedPluginData(id, 'uninstall')
    if (errors.length) throw new Error(errors.join('；'))
    // Windows 上浏览器仍可能占用分区文件。失败时保留登记，用户可在关闭占用后重试。
    const partition = await pluginPartitionDirectory(id)
    if (partition) await rm(partition, { recursive: true, force: true, maxRetries: 3 })
    const metadata = await runCleanupSteps(id, {
      '主题包': () => removeThemePacks(id, ownedPack),
      '插件贡献': () => contributionRegistry.unregisterBySource(id, true),
      '打开方式': () => settingsStore.removeOpenWithRoutesForPlugin(id),
      '安装来源': () => clearPluginSource(id)
    })
    if (metadata.length) throw new Error(metadata.join('；'))
    if (!hasSource) await dropUninstalledDevRegistration(id)
    await clearPluginDisabled(id)
    await staged?.remove()
  } catch (error) {
    const failures = await runCleanupSteps(id, {
      '恢复安装包': () => staged?.restore(),
      '恢复停用状态': () => wasDisabled && persistPluginEnabled(id, false)
    })
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error([reason, ...failures, '请处理上述问题后重新卸载'].join('；'))
  }
  if (tree) pluginRegistry.removeInstalledBuild(id)
  if (hasSource) await dropUninstalledDevRegistration(id)
  pluginHost.beginUninstall(id)
  try {
    pluginHost.setKillOnHide(id, false)
    if (tree) await rmdir(tree.directory).catch(error => {
      // 有未知文件的父目录保留。空目录回收失败也不应让注册表继续指向已删除的构建。
      if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST' && error.code !== 'ENOENT') {
        logWarn('uninstall', `${id}: 清理空安装目录失败，${String(error)}`)
      }
    })
    return { ok: true }
  } finally { pluginHost.finishUninstall(id) }
}
