/**
 * PluginRegistry — 插件注册表
 * 职责：扫描 ~/.eNest/plugins（pathsService）下已安装插件，维护安装/开发态插件列表与 manifest，
 * 支持远程市场下载安装、开发态加载；合并启用/禁用状态。
 * 被 index.ts 扫描初始化，被 PluginHost / shellHandlers / pluginHandlers 查询。
 * 关键依赖：pathsService、PluginInstaller（manifest 解析）、
 * marketClient（远程列表与资产下载）、pluginEnabledStore（启用状态）。
 */
import { randomUUID } from 'node:crypto'
import { readdir, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { PluginMarketCatalog } from '@main/plugin/market/pluginMarketCatalog'
import type { PluginContributes } from '@shared/types/plugin/contributions'
import type { PluginManifest } from '@shared/types/plugin/manifest'
import type { PluginMarketStatus, PluginSummary } from '@shared/types/plugin/market'
import type { PluginUiConfig } from '@shared/types/plugin/presentation'
import type { ThemePack } from '@shared/types/appearanceRegistration'
import { resolvePluginUi } from '@shared/types/plugin/presentation'
import { pluginProtocolUrl } from '@shared/plugin/identity'
import { pluginErrorMessage } from '@shared/plugin/pluginErrorMessage'
import { getAppPaths, getAppPathsGeneration, retainAppPaths } from '@main/paths/pathsService'
import { existingOwnedDirectory } from '@main/paths/ownedDirectory'
import { ownedPackageVersion } from './packageOwnership'
import { installFromDirectory, installFromZip, withInstallLock, beginPluginInstall, type InstallResult } from '@main/plugin/PluginInstaller'
import {
  downloadPluginPackage,
  packageDownloadStep,
  type MarketPluginSummary
} from '@main/plugin/market/marketClient'
import {
  isEnabledSync,
  loadDisabledIds,
  persistPluginEnabled
} from '@main/plugin/pluginEnabledStore'
import { contributionRegistry } from '@main/contrib/ContributionRegistry'
import { themePackRegistry } from '@main/theme/themePacks'
import { sendShellEvent } from '@main/window/createShellWindow'
import { logInfo, logWarn } from '@main/logs/logService'
import { cancelDevPluginPreparation, forgetDevPluginSource, getDevPluginSource } from '@main/dev/devPluginRuntime'
import { readDevPluginRecords } from '@main/dev/devPluginsStore'
import { readPluginBuildRevision } from './pluginInstallTasks'
import { compareVersions, isPackageId, isPackageVersion, selectsInstalledVersion } from './packageIdentity'
export { compareVersions } from './packageIdentity'
import { localCatalogResources, remoteCatalogResources, type CatalogResources } from '@main/plugin/market/catalogResources'
import {
  manifestCategory,
  manifestScreenshots,
  marketTags,
  mergeMarketMetadata,
  remoteToSummary
} from '@main/plugin/market/marketMetadata'

export interface InstalledPlugin {
  manifest: PluginManifest
  rootPath: string
  version: string
  buildRevision?: string
}

interface ScannedPlugin {
  installed?: InstalledPlugin
  brokenVersion?: string
}

export interface InstalledPluginDescriptor {
  readonly id: string
  readonly manifest: PluginManifest
  readonly ui: PluginUiConfig
  rootPath: string
  buildRevision: string
  enabled: boolean
  dev: boolean
}

function freezeDescriptor<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDescriptor(child)
    Object.freeze(value)
  }
  return value
}

function pluginsRoot(): string {
  return getAppPaths().plugins
}

/** manifest icon 按磁盘原名编码，不受 devUrl 影响。 */
function manifestIconUrl(manifest: PluginManifest): string | undefined {
  if (typeof manifest.icon !== 'string' || !manifest.icon) return undefined
  const path = manifest.icon.split('/').map(encodeURIComponent).join('/')
  return pluginProtocolUrl(manifest.id, path)
}

function manifestToSummary(
  manifest: PluginManifest,
  rootPath: string
): PluginSummary {
  const enabled = isEnabledSync(manifest.id)
  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description ?? '',
    author: manifest.author ?? '',
    category: manifestCategory(manifest) ?? '其它',
    installs: '',
    color: '#5b8cff',
    glyph: Array.from(manifest.name.trim())[0] ?? '',
    icon: manifestIconUrl(manifest),
    screenshots: manifestScreenshots(manifest),
    readmeUrl: manifest.market?.readme ? pluginProtocolUrl(manifest.id, manifest.market.readme) : undefined,
    featured: typeof manifest.market?.featured === 'boolean' ? manifest.market.featured : undefined,
    tags: marketTags(manifest.market?.tags),
    installed: true,
    // 禁用时省略 rootPath：commandIndex 过滤 (installed && rootPath) 自动排除禁用项
    rootPath: enabled ? rootPath : undefined,
    enabled,
    // UI 段归一：缺省 chrome=none / themeAware=true / background=opaque / preferredColorScheme=auto
    ui: resolvePluginUi(manifest.ui),
    // 贡献点声明透传（渲染层消费 homeCards 等；ManifestContributes 归一见 normalizeContributes）
    contributes: normalizeContributes(manifest.contributes)
  }
}

/**
 * manifest.contributes 归一：剔掉运行时才注册的 quickProviders（manifest 不声明）
 * 与 themePacks 里的 source 字段干扰，只透传可声明式消费的形状；异常输入返回 undefined。
 */
function normalizeContributes(
  raw?: PluginManifest['contributes']
): PluginContributes | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const out: PluginContributes = {}
  if (Array.isArray(raw.settings) && raw.settings.length > 0) out.settings = raw.settings
  if (Array.isArray(raw.homeCards) && raw.homeCards.length > 0) out.homeCards = raw.homeCards
  if (Array.isArray(raw.railEntries) && raw.railEntries.length > 0) {
    out.railEntries = raw.railEntries
  }
  if (Array.isArray(raw.homePages) && raw.homePages.length > 0) out.homePages = raw.homePages
  if (Array.isArray(raw.mcpTools) && raw.mcpTools.length > 0) out.mcpTools = raw.mcpTools
  const hasAny =
    out.settings !== undefined || out.homeCards !== undefined || out.railEntries !== undefined || out.homePages !== undefined || out.mcpTools !== undefined
  return hasAny ? out : undefined
}

/** 若远程存在更高版本，补 latestVersion（供市场 UI 显示「更新」） */
function withUpdateHint(summary: PluginSummary, remote: MarketPluginSummary | undefined): PluginSummary {
  if (!summary.installed || !remote?.assetUrl) return summary
  if (compareVersions(remote.version, summary.version) > 0) {
    return { ...summary, latestVersion: remote.version }
  }
  return summary
}

export class PluginRegistry {
  private installed = new Map<string, InstalledPlugin>()
  /**
   * 磁盘上有安装目录、但 manifest 校验失败的插件（id → 最高版本号）。
   *
   * 典型成因：插件清单里带了新版宿主已不接受的字段（如旧版 `permissions`）。
   * 这类目录不能当「未安装」处理：用户明明装过，市场却显示「安装」，
   * 既看不出问题也无法在界面里修复。单独记下来，市场改为显示「升级」。
   */
  private brokenInstalls = new Map<string, string>()
  private dev = new Map<string, PluginSummary>()
  private devManifests = new Map<string, PluginManifest>()
  private catalogRevision = 0
  private market = new PluginMarketCatalog(
    () => {
      this.catalogRevision++
      sendShellEvent({ type: 'market-changed' })
    },
    changed => { if (!changed) sendShellEvent({ type: 'market-settled' }) }
  )
  /** ensureInstalled 进行中的远程下载，避免并发重复拉同一插件 */
  private installing = new Map<string, Promise<PluginSummary>>()
  private scanInFlight: Promise<void> | null = null
  private scanRequested = 0
  /** A targeted refresh cannot mix a new data root into an older complete snapshot. */
  private installedPathsGeneration: number | null = null
  private installedRevision = 0
  private mutationRevision = 0
  private installedEnabledSignature = ''
  /** 同名同类目重复安装的告警去重签名；仅在集合变化时重新提示，不自动处理任何插件。 */
  private duplicateWarningSignature = ''
  private buildEpochs = new Map<string, number>()
  private descriptors: readonly InstalledPluginDescriptor[] | null = null
  private readonly descriptorsById = new Map<string, InstalledPluginDescriptor>()
  private descriptorCacheHits = 0
  private descriptorCacheMisses = 0
  private descriptorCacheBuilds = 0
  /** Preserve source order across manifest updates, disable and asynchronous disk writes. */
  private themeTasks = new Map<string, Promise<void>>()
  private themeEpochs = new Map<string, number>()
  private installedListeners = new Set<() => void>()
  private installedNotificationPending = false

  onInstalledChanged(listener: () => void): () => void {
    this.installedListeners.add(listener)
    return () => this.installedListeners.delete(listener)
  }

  private changed(): void {
    this.installedRevision++
    this.catalogRevision++
    this.mutationRevision++
    this.descriptors = null
    this.descriptorsById.clear()
    if (!this.installedNotificationPending && this.installedListeners.size) {
      this.installedNotificationPending = true
      queueMicrotask(() => {
        this.installedNotificationPending = false
        for (const listener of this.installedListeners) {
          try { listener() } catch (error) { logWarn('registry', `installed listener failed: ${String(error)}`) }
        }
      })
    }
  }

  getInstalledRevision(): number { return this.installedRevision }
  getCatalogRevision(): number { return this.catalogRevision }

  /** Sampling never builds descriptors and includes no manifests or filesystem paths. */
  getDescriptorCacheMetrics() {
    return {
      hits: this.descriptorCacheHits, misses: this.descriptorCacheMisses,
      builds: this.descriptorCacheBuilds, entries: this.descriptors?.length ?? 0,
      snapshots: this.descriptors ? 1 : 0, snapshotCapacity: 1,
      installedRevision: this.installedRevision
    }
  }

  getBuildRevision(id: string): string {
    const plugin = this.installed.get(id)
    const base = this.dev.has(id)
      ? `dev:${this.dev.get(id)?.sourcePath ?? this.dev.get(id)?.rootPath ?? ''}`
      : plugin?.buildRevision ?? `${plugin?.version ?? ''}:${plugin?.rootPath ?? ''}`
    return `${base}:${this.buildEpochs.get(id) ?? 0}`
  }

  getOpenWithBuild(id: string): string | undefined {
    const dev = this.dev.get(id), installed = this.installed.get(id)
    if (dev) return JSON.stringify(['dev', dev.version, this.getBuildRevision(id)])
    return installed && JSON.stringify(['installed', installed.rootPath, installed.version, installed.buildRevision])
  }

  /** Explicit dev reload/update invalidates generations observed by pending opens and asset reads. */
  invalidateBuildRevision(id: string): string {
    this.buildEpochs.set(id, (this.buildEpochs.get(id) ?? 0) + 1)
    this.changed()
    return this.getBuildRevision(id)
  }

  /** Installed data only: no remote-market merge or full settings clone in the keystroke path. */
  getInstalledDescriptors(): readonly InstalledPluginDescriptor[] {
    if (this.descriptors) { this.descriptorCacheHits++; return this.descriptors }
    this.descriptorCacheMisses++
    this.descriptors = Object.freeze([...new Set([...this.installed.keys(), ...this.dev.keys()])].flatMap((id) => {
      const manifest = this.getManifest(id)
      const rootPath = this.getRootPath(id)
      return manifest && rootPath ? [freezeDescriptor({ id, manifest: structuredClone(manifest), ui: resolvePluginUi(manifest.ui), rootPath, buildRevision: this.getBuildRevision(id), enabled: isEnabledSync(id), dev: this.dev.has(id) })] : []
    }))
    for (const item of this.descriptors) this.descriptorsById.set(item.id, item)
    this.descriptorCacheBuilds++
    return this.descriptors
  }

  /** 复用同一份冻结清单，按插件检查运行资格时无需遍历整个目录。 */
  getInstalledDescriptor(id: string): InstalledPluginDescriptor | undefined {
    this.getInstalledDescriptors()
    return this.descriptorsById.get(id)
  }

/**
 * manifest.contributes 声明入库（禁用插件除外；启用/安装路径同样调用）。
 * theme-packs 插槽在入库后消费：逐 pack 注册进 themePackRegistry（声明式断链修复）。
 */
private syncContributes(manifest: PluginManifest, enabled: boolean): void {
  try {
    if (enabled) {
      const previousThemeIds = contributionRegistry.listSlot<ThemePack>('theme-packs')
        .filter(entry => entry.source === manifest.id).map(entry => entry.id)
      contributionRegistry.registerManifestContributes(manifest.id, manifest.contributes, this.getOpenWithBuild(manifest.id))
      this.applyThemePackContributions(manifest.id, previousThemeIds)
    } else {
      // 禁用插件的声明式贡献不显示
      contributionRegistry.unregisterBySource(manifest.id)
      this.removeThemePackContributions(manifest.id)
    }
  } catch (err) {
    logWarn('registry', `contributes sync failed for ${manifest.id}: ${(err as Error).message}`)
  }
}

/**
 * 消费 theme-packs 插槽：listSlot 中该插件的条目逐个注册进
 * themePackRegistry（source 强制绑定插件 id），完成后推 theme-packs-changed。
 * 异步 fire-and-forget：syncContributes 为同步调用点（scan/启用/安装），
 * 注册失败仅记日志，不阻塞注册表主路径。
 */
  private enqueueThemeMutation(pluginId: string, mutation: (isLatest: () => boolean) => Promise<void>): void {
    const epoch = (this.themeEpochs.get(pluginId) ?? 0) + 1
    this.themeEpochs.set(pluginId, epoch)
    const task = (this.themeTasks.get(pluginId) ?? Promise.resolve()).catch(() => {}).then(() =>
      mutation(() => this.themeEpochs.get(pluginId) === epoch)
    ).catch((error) => logWarn('registry', `theme sync failed for ${pluginId}: ${(error as Error).message}`))
    this.themeTasks.set(pluginId, task)
    void task.finally(() => {
      if (this.themeTasks.get(pluginId) === task) {
        this.themeTasks.delete(pluginId)
        this.themeEpochs.delete(pluginId)
      }
    })
  }

  /** Wait for this source's queued manifest themes before publishing appearance/Home. */
  async waitForThemeContributions(pluginId: string): Promise<void> {
    let task: Promise<void> | undefined
    do {
      task = this.themeTasks.get(pluginId)
      if (!task) return
      await task
    } while (this.themeTasks.get(pluginId) && this.themeTasks.get(pluginId) !== task)
  }

  private applyThemePackContributions(pluginId: string, previousIds: string[]): void {
    // Snapshot the contribution rows now; a later manifest update may replace the DB rows.
    const entries = contributionRegistry.listSlot<ThemePack>('theme-packs').filter(entry => entry.source === pluginId)
    this.enqueueThemeMutation(pluginId, async (isLatest) => {
      const desired = new Set(entries.map(entry => entry.id))
      // Retirement must run even for superseded operations, so a skipped intermediate
      // update cannot strand a pack from an earlier manifest. Runtime-only packs survive.
      let changed = false
      for (const id of previousIds) {
        if (!desired.has(id) && themePackRegistry.get(id)?.source === pluginId) {
          changed = await themePackRegistry.remove(id) || changed
        }
      }
      let registered = 0
      for (const entry of entries) {
        if (!isLatest()) break
        try {
          const result = await themePackRegistry.registerPluginWithStatus(entry.data, pluginId)
          if (result.changed) registered++
        } catch (err) {
          logWarn('registry', `theme pack "${entry.id}" from ${pluginId} rejected: ${(err as Error).message}`)
        }
      }
      if (isLatest() && (registered > 0 || changed)) {
        logInfo('registry', `theme packs registered from manifest: ${pluginId} (${registered})`)
        sendShellEvent({ type: 'theme-packs-changed' })
      }
    })
  }

/** 禁用插件：移除其声明式注册的主题包并广播（卸载路径已有 removeBySource，此处补禁用） */
private removeThemePackContributions(pluginId: string): void {
  this.enqueueThemeMutation(pluginId, async (isLatest) => {
    try {
      const removed = await themePackRegistry.removeBySource(pluginId)
      if (removed.length > 0 && isLatest()) {
        logInfo('registry', `theme packs removed on disable: ${pluginId} (${removed.length})`)
        sendShellEvent({ type: 'theme-packs-changed' })
      }
    } catch (err) {
      logWarn('registry', `remove theme packs failed for ${pluginId}: ${(err as Error).message}`)
    }
  })
}

  /** Shared by full scans and targeted refreshes; callers own locking and publication. */
  private async readInstalledPlugin(root: string, id: string, isCurrent: () => boolean): Promise<ScannedPlugin> {
    if (!isPackageId(id) || !isCurrent()) return {}
    const idDir = join(root, id)
    let brokenVersion: string | undefined
    try {
      if (!await existingOwnedDirectory(dirname(root), basename(root), id) || !isCurrent()) return {}
      const versions = (await readdir(idDir, { withFileTypes: true })).filter(entry => entry.isDirectory() && isPackageVersion(entry.name))
        .map(entry => entry.name).sort((left, right) => compareVersions(right, left)
          || Number(right === this.installed.get(id)?.version) - Number(left === this.installed.get(id)?.version)
          || (left < right ? -1 : left > right ? 1 : 0))
      for (const version of versions) {
        if (!isCurrent()) return {}
        const pluginDir = join(idDir, version)
        try {
          if (!await existingOwnedDirectory(dirname(root), basename(root), id, version) || !isCurrent()) continue
          const manifest = await installFromDirectory(pluginDir, { metadataOnly: true })
          if (!isCurrent()) return {}
          if (manifest.id !== id || manifest.version !== version) throw new Error('安装目录必须为 plugins/<完整 id>/<version>')
          const buildRevision = await readPluginBuildRevision(pluginDir)
          if (!isCurrent()) return {}
          return { installed: { manifest, rootPath: pluginDir, version: manifest.version, buildRevision } }
        } catch (error) {
          if (!isCurrent()) return {}
          // 有目录但读不出合法 manifest：记下最高版本，市场据此显示「升级」而不是「安装」。
          brokenVersion ??= version
          logWarn('registry', `scan skip ${id}/${version}: ${(error as Error).message}`)
        }
      }
    } catch (error) {
      if (isCurrent()) logWarn('registry', `scan skip ${id}: ${(error as Error).message}`)
    }
    return { brokenVersion }
  }

  private async scanInstalledDirectories(root: string, ids: string[], isCurrent: () => boolean) {
    const results: ScannedPlugin[] = []
    let cursor = 0
    const scanNext = async (): Promise<void> => {
      while (cursor < ids.length && isCurrent()) {
        const position = cursor++
        const id = ids[position]
        results[position] = await withInstallLock(id, () => this.readInstalledPlugin(root, id, isCurrent))
      }
    }
    await Promise.all([scanNext(), scanNext()])
    const next = new Map<string, InstalledPlugin>()
    const broken = new Map<string, string>()
    results.forEach(({ installed, brokenVersion }, position) => {
      if (installed) next.set(ids[position], installed)
      else if (brokenVersion) broken.set(ids[position], brokenVersion)
    })
    return { next, broken }
  }

  private sameInstalledBuild(previous: InstalledPlugin | undefined, next: InstalledPlugin | undefined): boolean {
    return previous === next || !!previous && !!next && previous.rootPath === next.rootPath
      && previous.version === next.version && previous.buildRevision === next.buildRevision
      && isDeepStrictEqual(previous.manifest, next.manifest)
  }

  private enabledSignature(items: Map<string, InstalledPlugin>): string {
    return JSON.stringify([...items.keys()].sort().map((id) => [id, isEnabledSync(id)]))
  }

  /** 扫描 userData/plugins 下所有已安装插件，解析 manifest 并缓存到内存 */
  scan(): Promise<void> {
    this.scanRequested++
    if (this.scanInFlight) return this.scanInFlight
    const task = (async () => {
      let request: number
      do {
        request = this.scanRequested
        const mutation = this.mutationRevision
        const root = pluginsRoot(), pathsGeneration = getAppPathsGeneration()
        const isCurrent = () => pathsGeneration === getAppPathsGeneration() && root === pluginsRoot()
        await loadDisabledIds()
        let ids: string[]
        try {
          // 只认目录：plugins/ 下与插件目录平级还有 sources.json（安装来源记录），
          // 它的名字恰好也符合包 ID 格式，不先判类型会在所有权校验里被当成
          // 非目录而报 Unsafe directory，并让整次扫描带一条误导性的警告。
          const entries = await existingOwnedDirectory(dirname(root), basename(root))
            ? await readdir(root, { withFileTypes: true })
            : []
          ids = entries.filter(entry => entry.isDirectory() && isPackageId(entry.name)).map(entry => entry.name)
        } catch (error) {
          if (isCurrent() && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
          ids = []
        }
        const { next, broken } = await this.scanInstalledDirectories(root, ids, () => isCurrent() && mutation === this.mutationRevision)
        // An installation/dev mutation or data-root switch invalidates the complete snapshot.
        if (!isCurrent() || mutation !== this.mutationRevision) {
          this.scanRequested++
          continue
        }
        const previous = this.installed
        const brokenChanged = !isDeepStrictEqual(this.brokenInstalls, broken)
        this.brokenInstalls = broken
        this.installed = next // one atomic publication: readers never see an empty/partial catalog
        this.installedPathsGeneration = pathsGeneration
        const enabledSignature = this.enabledSignature(next)
        const contentChanged = previous.size !== next.size || [...next].some(([id, item]) => !this.sameInstalledBuild(previous.get(id), item))
        if (contentChanged || brokenChanged || enabledSignature !== this.installedEnabledSignature) this.changed()
        this.installedEnabledSignature = enabledSignature
        for (const id of previous.keys()) {
          if (!next.has(id) && !this.dev.has(id)) {
            contributionRegistry.unregisterBySource(id)
            this.removeThemePackContributions(id)
          }
        }
        for (const [id, item] of next) {
          if (this.dev.has(id)) continue
          if (!this.sameInstalledBuild(previous.get(id), item)) {
            this.syncContributes(item.manifest, isEnabledSync(id))
          }
        }
        this.warnDuplicateInstallations(next)
      } while (request !== this.scanRequested)
      void this.refreshRemoteMarket()
    })()
    this.scanInFlight = task
    void task.finally(() => { if (this.scanInFlight === task) this.scanInFlight = null }).catch(() => {})
    return task
  }

  /** Called after an installer releases its lock; retain the same highest-valid-version policy. */
  async refreshInstalledPlugin(id: string): Promise<void> {
    if (!isPackageId(id)) throw new Error('invalid plugin id')
    const root = pluginsRoot(), pathsGeneration = getAppPathsGeneration()
    const isCurrent = () => pathsGeneration === getAppPathsGeneration() && root === pluginsRoot()
    let needsFullScan = false
    await withInstallLock(id, async () => {
      await loadDisabledIds()
      for (;;) {
        if (!isCurrent() || this.installedPathsGeneration !== pathsGeneration) {
          needsFullScan = true
          return
        }
        const mutation = this.mutationRevision
        const { installed: next, brokenVersion } = await this.readInstalledPlugin(root, id, isCurrent)
        if (!isCurrent()) {
          needsFullScan = true
          return
        }
        // A concurrent full scan or registry mutation may have selected a newer snapshot.
        if (mutation !== this.mutationRevision) continue
        const previous = this.installed.get(id)
        const buildChanged = !this.sameInstalledBuild(previous, next)
        if (buildChanged || this.brokenInstalls.get(id) !== brokenVersion) {
          if (brokenVersion) this.brokenInstalls.set(id, brokenVersion)
          else this.brokenInstalls.delete(id)
          if (next) this.installed.set(id, next)
          else this.installed.delete(id)
          this.changed()
          if (buildChanged && !this.dev.has(id)) {
            if (next) this.syncContributes(next.manifest, isEnabledSync(id))
            else {
              contributionRegistry.unregisterBySource(id)
              this.removeThemePackContributions(id)
            }
          }
        }
        this.installedEnabledSignature = this.enabledSignature(this.installed)
        this.warnDuplicateInstallations(this.installed)
        return
      }
    })
    // A full scan takes individual package locks; reconcile it outside this operation.
    if (needsFullScan || !isCurrent()) await this.scan()
    else void this.refreshRemoteMarket()
  }

  /** Names are presentation only; collisions never authorize deleting another owner. */
  private warnDuplicateInstallations(items: Map<string, InstalledPlugin>): void {
    const byKey = new Map<string, string[]>()
    for (const [id, item] of items) {
      if (this.dev.has(id) || !isEnabledSync(id)) continue
      const name = (item.manifest.name ?? '').trim()
      if (!name) continue
      const category = (item.manifest.category ?? '').trim()
      const key = `${name}\u0000${category}`
      const group = byKey.get(key)
      if (group) group.push(id)
      else byKey.set(key, [id])
    }
    const duplicates = [...byKey.values()].filter((group) => group.length > 1)
    const signature = duplicates.map((group) => [...group].sort().join(',')).sort().join(';')
    if (signature === this.duplicateWarningSignature) return
    this.duplicateWarningSignature = signature
    for (const group of duplicates) {
      logWarn('registry', `plugin name collision: ${group.join(' / ')}; each plugin identity and installation is retained`)
    }
  }

  getAssetRootPath(id: string): string | null { return this.getRootPath(id) }
  getAssetManifest(id: string): PluginManifest | null { return this.getManifest(id) }

  /** Theme entry provenance cannot change when an ordinary plugin View selects Vite or dist. */
  getThemeRootPath(id: string): string | null {
    if (!isEnabledSync(id)) return null
    return this.dev.has(id) ? getDevPluginSource(id)?.source.themeRootPath ?? this.getRootPath(id) : this.getRootPath(id)
  }

  /** Select one resource provenance for the entire item; never fall through per missing slot. */
  getCatalogResources(id: string): CatalogResources {
    if (this.dev.has(id)) {
      const manifest = this.devManifests.get(id)
      const dev = this.dev.get(id)!
      return manifest && dev.rootPath
        ? localCatalogResources(manifest, dev.rootPath, 'dev', dev.devSource === true)
        : { screenshots: [] }
    }
    const installed = this.installed.get(id)
    if (installed) return localCatalogResources(installed.manifest, installed.rootPath, 'installed')
    const remote = this.getRemoteEntry(id)
    return remote ? remoteCatalogResources(remote) : { screenshots: [] }
  }

  refreshRemoteMarket(force = false): Promise<void> { return this.market.refreshRemoteMarket(force) }

  getRemoteMarket(): MarketPluginSummary[] { return this.market.getRemoteMarket() }

  getMarketLoadState(): 'idle' | 'loading' | 'ready' | 'error' { return this.market.getMarketLoadState() }

  /** 启动时读磁盘市场快照；须在 kvStore 初始化后、首次 scan 前调用。 */
  loadCachedMarket(): void { this.market.loadCachedMarket() }

  getMarketStatus(refresh = false): Promise<PluginMarketStatus> { return this.market.getMarketStatus(refresh) }

  getRemoteEntry(id: string): MarketPluginSummary | undefined { return this.market.getRemoteEntry(id) }

  /** 统一 list/get 的合并顺序，安装与开发态不会丢失市场展示元数据。 */
  list(): PluginSummary[] {
    const ids = new Set([
      ...this.getRemoteMarket().map((entry) => entry.id),
      ...this.installed.keys(),
      ...this.brokenInstalls.keys(),
      ...this.dev.keys()
    ])
    return [...ids].flatMap((id) => {
      const summary = this.get(id)
      return summary ? [summary] : []
    })
  }

  /** 标签只取本地清单图标和市场配色，跳过截图、文档、贡献点与升级提示的构造。 */
  getTabAppearance(id: string): Pick<PluginSummary, 'icon' | 'glyph' | 'color'> | null {
    const manifest = this.getManifest(id)
    if (!manifest) return this.get(id)
    const dev = this.dev.get(id)
    const remote = this.getRemoteEntry(id)
    return {
      icon: manifestIconUrl(manifest) ?? dev?.icon,
      glyph: remote?.glyph ?? dev?.glyph ?? Array.from(manifest.name.trim())[0] ?? '',
      color: remote?.color ?? dev?.color ?? '#5b8cff'
    }
  }

  get(id: string): PluginSummary | null {
    const remote = this.getRemoteEntry(id)
    const dev = this.dev.get(id)
    if (dev) {
      const manifest = this.devManifests.get(id)
      const enabled = isEnabledSync(id)
      const summary: PluginSummary = {
        ...dev,
        installed: true,
        dev: true,
        latestVersion: undefined,
        enabled,
        rootPath: enabled ? dev.rootPath : undefined,
        ...(manifest ? {
          category: manifestCategory(manifest) ?? dev.category,
          icon: manifestIconUrl(manifest) ?? dev.icon,
          screenshots: manifestScreenshots(manifest),
          readmeUrl: manifest.market?.readme ? pluginProtocolUrl(id, manifest.market.readme) : undefined,
          featured: typeof manifest.market?.featured === 'boolean' ? manifest.market.featured : undefined,
          tags: marketTags(manifest.market?.tags),
          contributes: normalizeContributes(manifest.contributes)
        } : {})
      }
      // 开发目录始终负责这个入口。安装市场包不能替换正在调试的源码。
      return mergeMarketMetadata(summary, remote)
    }
    const installed = this.installed.get(id)
    if (installed) {
      const summary = manifestToSummary(installed.manifest, installed.rootPath)
      return withUpdateHint(mergeMarketMetadata(summary, remote), remote)
    }
    // 磁盘上有目录但清单读不出来：当作「已安装、需要修复」。
    // 否则市场会显示「安装」，用户看不出自己装过的插件为什么不见了。
    const brokenVersion = this.brokenInstalls.get(id)
    if (brokenVersion && remote) {
      const summary = { ...remoteToSummary(remote, isEnabledSync(id)), version: brokenVersion, installed: true, broken: true }
      // 仅损坏的安装允许用同版包修复，安装器仍须确认原目录归属。
      if (remote.assetUrl && remote.version === brokenVersion) return { ...summary, latestVersion: brokenVersion }
      return withUpdateHint(summary, remote)
    }
    if (remote) return remoteToSummary(remote, isEnabledSync(id))
    return null
  }

  getManifest(id: string): PluginManifest | null {
    const devM = this.devManifests.get(id)
    if (devM) return devM
    return this.installed.get(id)?.manifest ?? null
  }

  getInstalledPackage(id: string): Readonly<InstalledPlugin> | undefined { return this.installed.get(id) }

  /** 下载完成和文件写入都不能证明更新已生效。以运行时实际选择的目录、版本和构建为准。 */
  requireActiveMarketBuild(result: InstallResult): PluginSummary {
    const { id, version } = result.manifest
    const selected = this.installed.get(id)
    const summary = this.get(id)
    if (!summary?.installed || summary.dev || summary.version !== version || selected?.rootPath !== result.dest
      || selected.buildRevision !== result.buildRevision) {
      throw new Error(`插件 ${version} 未生效，请刷新插件列表后检查当前版本。`)
    }
    return summary
  }

  async getDevSourcePaths(): Promise<string[]> {
    const saved = await readDevPluginRecords(true)
    return [...new Set([...saved.map(record => record.path), ...[...this.dev.values()].flatMap(plugin => plugin.sourcePath ? [plugin.sourcePath] : [])])]
  }

  getRootPath(id: string): string | null {
    return this.dev.get(id)?.rootPath ?? this.installed.get(id)?.rootPath ?? null
  }

  /** 请求来源、静态文件和开发进程校验直接读注册记录，避免为每次调用拼装市场详情。 */
  isDevPlugin(id: string): boolean { return this.dev.has(id) }
  getDevUrl(id: string): string | undefined { return this.dev.get(id)?.devUrl }
  getDevSourcePath(id: string): string | undefined { return this.dev.get(id)?.sourcePath }
  getDevOutputPath(id: string): string | undefined { return this.dev.get(id)?.devOutputPath }
  isDevSource(id: string): boolean { return this.dev.get(id)?.devSource === true }

  /** 插件是否启用（同步缓存；未加载视为 true） */
  isEnabled(id: string): boolean {
    return isEnabledSync(id)
  }

  /**
   * 设置启用状态并持久化到 disabled.json。
   * 禁用时不强制关已打开 Tab（用户可自行关）；openPlugin 会拒绝新的打开。
   */
  async setPluginEnabled(id: string, enabled: boolean): Promise<PluginSummary> {
    if (!enabled) cancelDevPluginPreparation(id)
    await persistPluginEnabled(id, enabled)
    // 禁用集合变更后 list/get 需立刻反映
    await loadDisabledIds()
    this.changed()
    // 贡献点：禁用即撤下声明式贡献，启用即按当前 manifest 重放
    const manifest = this.getManifest(id)
    if (manifest) this.syncContributes(manifest, enabled)
    logInfo('registry', `${id} ${enabled ? 'enabled' : 'disabled'}`)
    sendShellEvent({ type: 'plugins-changed' })
    const summary = this.get(id)
    if (!summary) throw new Error(`plugin not found: ${id}`)
    return summary
  }

  /** Installer calls this before releasing the same-id package lock. */
  publishInstalledBuild(result: InstallResult): void {
    const previous = this.installed.get(result.manifest.id)
    if (!selectsInstalledVersion(result.manifest.version, previous?.version)) return
    this.brokenInstalls.delete(result.manifest.id)
    this.installed.set(result.manifest.id, {
      manifest: result.manifest, rootPath: result.dest,
      version: result.manifest.version || '0.0.0', buildRevision: result.buildRevision
    })
    this.changed()
    if (!this.dev.has(result.manifest.id)) this.syncContributes(result.manifest, isEnabledSync(result.manifest.id))
  }

  removeInstalledBuild(id: string): void {
    const previous = this.installed.get(id)
    const broken = this.brokenInstalls.delete(id)
    if (!previous && !broken) return
    this.installed.delete(id)
    this.changed()
    if (previous && !this.dev.has(id)) this.syncContributes(previous.manifest, false)
  }

  /**
   * 从远程市场资产安装：下载 .enestplugin → sha256 校验 → zip 安装。
   * 进度经 onProgress 回调（0–100：下载占 0–70，解压安装 70–100）。
   */
  async installFromRemote(
    id: string,
    onProgress?: (percent: number, step: string) => void
  ): Promise<PluginSummary> {
    const remote = this.getRemoteEntry(id)
    if (!remote?.assetUrl) {
      throw new Error(`no remote asset for plugin: ${id}`)
    }
    const operation = beginPluginInstall()
    const generation = getAppPathsGeneration(), root = pluginsRoot()
    onProgress?.(2, '下载安装包')
    const pkg = await downloadPluginPackage(remote.assetUrl, {
      pluginId: id,
      expectedSha256: remote.assetSha256,
      fileName: `${id.split('.').pop() ?? id}@${remote.version}.enestplugin`,
      onProgress: (p) => {
        // 下载映射到 0–70
        const pct = Math.round(p.percent * 0.7)
        onProgress?.(Math.max(2, pct), packageDownloadStep(p))
      }
    })
    try {
      if (generation !== getAppPathsGeneration()) throw new Error('Plugin installation data root changed')
      onProgress?.(72, '解压安装')
      const result = await installFromZip(pkg.path, root, (p, step) => {
        onProgress?.(72 + Math.round(p * 0.28), step)
      }, operation, (published) => this.publishInstalledBuild(published), { id, version: remote.version }, { kind: 'market' })
      await this.refreshInstalledPlugin(id)
      // 获取安装锁后重新确认生效的构建，避免清理另一项安装仍然需要的旧目录。
      await withInstallLock(id, async () => {
        if (generation !== getAppPathsGeneration()) throw new Error('Plugin installation data root changed')
        this.requireActiveMarketBuild(result)
        await this.cleanupOldVersions(id, result.dest)
      })
      const summary = this.requireActiveMarketBuild(result)
      onProgress?.(100, '安装完成')
      return summary
    } finally {
      await pkg.cleanup()
    }
  }

  /** 删除同插件下除 keepDir 外的旧版本目录 */
  private async cleanupOldVersions(id: string, keepDir: string): Promise<void> {
    const release = retainAppPaths(), root = pluginsRoot()
    try {
      const idDir = await existingOwnedDirectory(dirname(root), basename(root), id)
      if (!idDir) return
      const sources = await this.getDevSourcePaths()
      for (const version of await readdir(idDir, { withFileTypes: true })) {
        if (!version.isDirectory() || !isPackageVersion(version.name) || compareVersions(version.name, basename(keepDir)) >= 0) continue
        const dir = await ownedPackageVersion(root, id, version.name, sources, true)
        if (!dir) continue
        await rm(dir, { recursive: true, force: true })
        logInfo('registry', `removed old version dir ${dir}`)
      }
    } catch (err) {
      logWarn('registry', `cleanup old versions failed: ${(err as Error).message}`)
    } finally { release() }
  }

/** 注册开发态插件（不落盘，仅内存） */
  addDevPlugin(summary: PluginSummary, manifest?: PluginManifest): PluginSummary {
    this.dev.set(summary.id, summary)
    this.invalidateBuildRevision(summary.id)
    if (manifest) {
      this.devManifests.set(summary.id, manifest)
      this.syncContributes(manifest, isEnabledSync(summary.id))
    }
    return this.get(summary.id)!
  }

  /** Runtime transport does not replace source declarations or retire the launch that requested it. */
  updateDevRuntime(id: string, runtime: Pick<PluginSummary, 'rootPath' | 'devUrl' | 'devSource' | 'devOutputPath' | 'devKind' | 'devCommand'>): PluginSummary {
    const previous = this.dev.get(id)
    if (!previous) throw new Error('development source is no longer registered')
    this.dev.set(id, { ...previous, rootPath: runtime.rootPath, devUrl: runtime.devUrl, devSource: runtime.devSource,
      devOutputPath: runtime.devOutputPath, devKind: runtime.devKind, devCommand: runtime.devCommand })
    // 端口和启动命令只影响开发者页，重建目录会让正在打开插件的 Quick 搜索失效。
    if (previous.rootPath !== runtime.rootPath || previous.devSource !== runtime.devSource || previous.devOutputPath !== runtime.devOutputPath) {
      this.changed()
    }
    return this.get(id)!
  }

  removeDevPlugin(id: string): void {
    forgetDevPluginSource(id)
    if (!this.dev.delete(id)) return
    this.devManifests.delete(id)
    this.changed()
    const installed = this.installed.get(id)
    if (installed) { this.syncContributes(installed.manifest, isEnabledSync(id)); return }
    contributionRegistry.unregisterBySource(id)
    this.removeThemePackContributions(id)
  }

/**
 * 确保插件已安装：
 * 1. 已安装/开发态 → 直接返回（用 installed/dev map，避免禁用时 summary 缺 rootPath 误判）
 * 2. 远程市场有资产 → 下载安装（并发去重）
 * 3. 否则抛出明确错误
 */
  async ensureInstalled(id: string): Promise<PluginSummary> {
    // 已在磁盘/开发态：直接返回。禁用插件 openPlugin 已在外层拒绝，此处仍保证 rootPath 语义正确
    if (this.installed.has(id) || this.dev.has(id)) {
      return this.get(id)!
    }

    // 并发去重：同一 id 的远程安装共享同一 Promise
    const inflight = this.installing.get(id)
    if (inflight) return inflight

    const task = (async (): Promise<PluginSummary> => {
      // 自动安装也必须终结同一条下载记录。事件只由共享任务发送一次。
      const remote = this.getRemoteEntry(id)
      if (remote?.assetUrl) {
        logInfo('registry', `ensureInstalled → remote download ${id}`)
        const job = { jobId: randomUUID(), pluginId: id, name: remote.name || id }
        try {
          const installed = await this.installFromRemote(id, (progress, step) => {
            sendShellEvent({ type: 'install-progress', ...job, progress, step })
          })
          sendShellEvent({ type: 'install-result', ...job, ok: true, icon: installed.icon })
          sendShellEvent({ type: 'plugins-changed' })
          return installed
        } catch (error) {
          sendShellEvent({ type: 'install-result', ...job, ok: false,
            error: pluginErrorMessage(error, '安装失败，请在下载管理中查看日志。'), log: [String(error).slice(0, 2048)] })
          throw error
        }
      }
      throw new Error(
        `plugin not installable: ${id}（远程市场无可用资产；本地插件请在开发者控制台加载）`
      )
    })()

    this.installing.set(id, task)
    try {
      return await task
    } finally {
      this.installing.delete(id)
    }
  }
}

export const pluginRegistry = new PluginRegistry()
