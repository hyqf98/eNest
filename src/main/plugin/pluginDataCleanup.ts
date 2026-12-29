/** 重置和卸载共享同一套所有权校验、停机顺序和私有数据清理。调用方持有安装锁和数据根租约。 */
import { app, session } from 'electron'
import { lstat, realpath, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { DATA_SUBDIR } from '@shared/shell/application'
import { pluginPartition, pluginPartitionDirName } from '@shared/plugin/identity'
import { clearPluginStorage } from '@main/db/pluginStorage'
import { kvDelete } from '@main/db/sqliteService'
import { homeSurfaceManager } from '@main/home/HomeSurfaceManager'
import { clearPluginLaunch } from '@main/hotkey/pluginLaunchHotkeys'
import { clearLaunchIndex } from '@main/launcher/launchIndex'
import { logWarn } from '@main/logs/logService'
import { existingOwnedDirectory } from '@main/paths/ownedDirectory'
import { getAppPaths, pluginStorageFile } from '@main/paths/pathsService'
import { settingsStore } from '@main/settings/SettingsStore'
import { quickProviderStates } from '@main/theme/quickStateService'
import { suspendQuickThemeSource } from '@main/theme/quickThemeProtocol'
import { clearPluginDeadlineTasks } from '@main/timer/deadlineTaskService'
import { vaultClearPlugin } from '@main/vault/secretVault'
import { pluginHost } from './PluginHost'
import { pluginRegistry } from './PluginRegistry'
import { clearPluginSession, deleteSessionSnapshot } from './PluginSessionStore'
import { clearImageInboxGrant } from './localImageInbox'
import { clearDirectoryGrant } from './localDirectoryGrant'
import { isPackageId } from './packageIdentity'
import { assertNoDevSourceOverlap } from './packageOwnership'
import { clearPluginAssets } from './pluginAssets'
import { releasePluginBackgroundResources, stopPluginBackground } from './pluginBackgroundRuntime'
import { PRIVATE_STORAGE_DIRS, SECRETS_DIR } from './pluginDataUsage'
import { clearPluginFileStreams } from './pluginFileStreams'
import { clearPrivateDocuments } from './pluginPrivateDocuments'
import { DIRECTORY_GRANTS_DIR, LOCAL_INBOX_GRANTS_DIR, pluginPrivateNamespace } from './pluginPrivatePaths'
import { invalidatePluginCodeCache } from './pluginProtocol'
import { stopService } from './pluginServiceRuntime'
import { releasePluginEndpoints } from './pluginSessionPolicy'

type CleanupMode = 'reset' | 'uninstall'

/** Electron 的持久分区可能使用小写。只处理运行时确认的真实目录，避免为从未启动的插件新建分区。 */
export async function pluginPartitionDirectory(id: string): Promise<string | null> {
  const name = pluginPartitionDirName(id)
  const root = app.getPath('sessionData')
  const names = new Set([name, name.toLowerCase()])
  const directories = await Promise.all([...names].map(value => existingOwnedDirectory(root, 'Partitions', value)))
  if (!directories.some(Boolean)) return null
  const storagePath = session.fromPartition(pluginPartition(id)).storagePath
  const actual = storagePath && await realpath(storagePath)
  if (!actual || !directories.includes(actual)) throw new Error('无法核实网页登录数据的目录归属')
  return actual
}

/** 旧版键值表只产生这两种普通文件。安装版根目录的 .migrated 是迁移凭据，归宿主管理。 */
async function legacyStorageFile(id: string, backup: boolean): Promise<string | null> {
  if (!isPackageId(id)) throw new Error('Invalid plugin id')
  const directory = await existingOwnedDirectory(getAppPaths().root, DATA_SUBDIR, 'plugin-storage')
  if (!directory) return null
  const file = join(directory, basename(pluginStorageFile(id)) + (backup ? '.migrated' : ''))
  const info = await lstat(file).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!info) return null
  if (!info.isFile() || await realpath(file) !== file) throw new Error('无法核实旧版插件存储文件的归属')
  return file
}

async function removeLegacyStorage(id: string, backup: boolean): Promise<void> {
  const file = await legacyStorageFile(id, backup)
  if (file) await unlink(file)
}

async function checkStorageOwners(id: string): Promise<void> {
  const { root } = getAppPaths()
  const hash = pluginPrivateNamespace(id)
  const directories = await Promise.all([
    ...PRIVATE_STORAGE_DIRS.map(name => existingOwnedDirectory(root, DATA_SUBDIR, name, hash)),
    existingOwnedDirectory(root, DATA_SUBDIR, SECRETS_DIR, id),
    legacyStorageFile(id, false),
    legacyStorageFile(id, true),
    existingOwnedDirectory(root, DATA_SUBDIR, DIRECTORY_GRANTS_DIR),
    existingOwnedDirectory(root, DATA_SUBDIR, LOCAL_INBOX_GRANTS_DIR),
    pluginPartitionDirectory(id)
  ])
  if (pluginRegistry.getInstalledDescriptors().some(item => item.id !== id && item.id.toLowerCase() === id.toLowerCase())) {
    throw new Error('其他插件使用了仅大小写不同的标识，无法区分会话分区')
  }
  await assertNoDevSourceOverlap(directories.filter((dir): dir is string => !!dir), await pluginRegistry.getDevSourcePaths())
  if (homeSurfaceManager.getMemoryOwners().some(owner => owner.pluginId === id)) {
    throw new Error('该插件正被首页占用，请先切换到其他主题')
  }
}

/** 关闭普通标签不会停止常驻服务。只有确认服务、开发进程和页面均已退出，才允许删除文件。 */
export async function withClosedPlugin<T>(id: string, mode: CleanupMode, action: () => Promise<T>): Promise<T> {
  if (pluginHost.isBlockedForOpen(id)) throw new Error('插件数据正在使用或等待恢复')
  await checkStorageOwners(id)
  const release = pluginHost.blockPlugin(id, mode)
  try {
    const resumeTheme = suspendQuickThemeSource(id)
    try {
      releasePluginBackgroundResources(id, mode)
      await stopService(id, mode)
      await pluginHost.closePlugin(id, mode === 'uninstall' ? 'uninstall' : 'tab-close')
      releasePluginEndpoints(id)
      await checkStorageOwners(id)
      return await action()
    } finally { resumeTheme() }
  } finally { release() }
}

/** 数据项互相独立。单项失败不能跳过其他项，也不能在回执里丢掉失败原因。 */
export async function runCleanupSteps(id: string, steps: Record<string, () => unknown>): Promise<string[]> {
  const failures: string[] = []
  for (const [label, remove] of Object.entries(steps)) {
    try { await remove() } catch (error) {
      const message = `${label}清理失败：${error instanceof Error ? error.message : String(error)}`
      failures.push(message)
      logWarn('plugin-data', `${id} ${message}`)
    }
  }
  return failures
}

export async function clearOwnedPluginData(id: string, mode: CleanupMode): Promise<string[]> {
  // 清空后保持事件订阅暂停，直到用户再次打开插件，防止刚删除的数据被后台监听立即写回。
  if (mode === 'reset') stopPluginBackground(id, 'plugin data cleared')
  let partition: string | null = null
  return runCleanupSteps(id, {
    '定时任务': () => clearPluginDeadlineTasks(id),
    '会话': () => clearPluginSession(id),
    '会话快照': () => deleteSessionSnapshot(id, true),
    '小窗口状态': () => quickProviderStates.removeSource(id),
    '启动索引': () => clearLaunchIndex(id),
    '固定启动项': () => kvDelete(`launcher.pinned:${id}`),
    '收件目录授权': () => clearImageInboxGrant(id),
    '文件夹授权': () => clearDirectoryGrant(id),
    '插件设置': () => settingsStore.removePluginSettings(id, mode === 'uninstall'),
    '启动设置和快捷键': () => clearPluginLaunch(id),
    '密钥': async () => {
      await existingOwnedDirectory(getAppPaths().root, DATA_SUBDIR, SECRETS_DIR, id)
      vaultClearPlugin(id)
    },
    '本地存储': () => clearPluginStorage(id),
    '旧版存储': () => removeLegacyStorage(id, false),
    '旧版存储备份': () => removeLegacyStorage(id, true),
    '私有文档与后端数据': () => clearPrivateDocuments(id),
    '私有输出': () => clearPluginFileStreams(id),
    '图片资源': () => clearPluginAssets(id),
    '网页登录与缓存': async () => {
      partition = await pluginPartitionDirectory(id)
      if (partition) await session.fromPartition(pluginPartition(id)).clearData()
    },
    '网页代码缓存': () => partition && invalidatePluginCodeCache(id)
  })
}
