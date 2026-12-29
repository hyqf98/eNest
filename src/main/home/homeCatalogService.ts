/** 把已装、开发和远程插件条目整理成 Workspace 目录与详情，不向首页暴露真实资源路径。 */
import { CONTRIB_SCHEMA_VERSION } from '@shared/types/plugin/contributions'
import type { HomeCatalog, HomeCatalogCard, HomeCatalogItem, HomeDetail, HomeRuntimeConfig } from '@shared/types/home'
import type { PluginSummary } from '@shared/types/plugin/market'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import type { CatalogResources } from '@main/plugin/market/catalogResources'
import { settingsStore } from '@main/settings/SettingsStore'
import { logWarn } from '@main/logs/logService'
import { homeCatalogResourceUrl } from './homeSecurity'

let revision = 0

export function nextHomeDataRevision(): number {
  revision += 1
  return revision
}

function offlineStatus(): { offline: boolean } {
  // A cacheless market is not proof of network failure, but avoids a blocking
  // status fetch during first paint. The next explicit refresh reconciles it.
  return { offline: pluginRegistry.getRemoteMarket().length === 0 }
}

export function getHomeConfig(): HomeRuntimeConfig {
  return {
    locale: settingsStore.getLocale() === 'en-US' ? 'en-US' : 'zh-CN',
    fileSearchEnabled: settingsStore.getFileSearchSettings()?.enabled === true,
    installedFirst: true,
    ...offlineStatus(),
    warmInstall: false,
    revision
  }
}

export function safePublicIcon(pluginId: string, resources = pluginRegistry.getCatalogResources(pluginId)): string | null {
  return resources.icon ? homeCatalogResourceUrl(pluginId, 'icon') : null
}

export function safeColor(value: string | undefined): string | undefined {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : undefined
}

export function publicText(value: string | undefined, maximum: number): string | undefined {
  if (typeof value !== 'string' || !value) return undefined
  return value.length > maximum || /[\u0000-\u001f\u007f]/.test(value) ? undefined : value
}

export function declaredHomeCards(pluginId: string, summary = pluginRegistry.get(pluginId)): Array<{ card: HomeCatalogCard; openCode?: string }> {
  if (!summary?.installed || summary.enabled === false) return []
  const manifest = pluginRegistry.getManifest(pluginId)
  const declarations = manifest?.id === pluginId ? manifest.contributes?.homeCards : undefined
  if (!Array.isArray(declarations)) return []
  const bounded = declarations.slice(0, 16)
  const counts = new Map<string, number>()
  for (const entry of bounded) {
    if (typeof entry?.id === 'string') counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1)
  }
  return bounded.flatMap(entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)
      || entry.schemaVersion !== undefined && entry.schemaVersion !== CONTRIB_SCHEMA_VERSION) return []
    const id = publicText(entry.id, 128), title = publicText(entry.title, 128)
    if (!id?.trim() || !title?.trim() || counts.get(id) !== 1) return []
    const openCode = publicText(entry.openCode, 128)
    if (entry.openCode !== undefined && entry.openCode !== '' && !openCode?.trim()) return []
    const glyph = publicText(entry.glyph, 8), color = safeColor(entry.color), explain = publicText(entry.explain, 512)
    return [{ card: {
      id, title,
      ...(glyph?.trim() && Array.from(glyph).length <= 2 ? { glyph } : {}),
      ...(color ? { color } : {}),
      ...(explain ? { explain } : {})
    }, ...(openCode ? { openCode } : {}) }]
  })
}

function catalogItem(summary: PluginSummary, resources: CatalogResources): HomeCatalogItem {
  const { id } = summary
  return {
    pluginId: id,
    name: publicText(summary.name, 256) ?? id,
    description: publicText(summary.description, 2000),
    category: publicText(summary.category, 128),
    author: publicText(summary.author, 256),
    version: publicText(summary.version, 64),
    installed: Boolean(summary.installed),
    enabled: summary.enabled !== false,
    icon: safePublicIcon(id, resources),
    color: safeColor(summary.color),
    glyph: publicText(summary.glyph, 12) || Array.from(publicText(summary.name, 256)?.trim() || id)[0],
    tags: publicTags(summary.tags),
    featured: summary.featured === true,
    latestVersion: publicText(summary.latestVersion, 64),
    installs: publicText(summary.installs, 32),
    packageSize: typeof summary.packageSize === 'number' && Number.isSafeInteger(summary.packageSize) && summary.packageSize > 0 ? summary.packageSize : undefined,
    screenshots: resources.screenshots.map((_resource, index) => homeCatalogResourceUrl(id, 'screenshot', index)),
    homeCards: declaredHomeCards(id, summary).map(({ card }) => card),
  }
}

export function catalogItems(): HomeCatalogItem[] {
  // 同一标识只产生一张卡片。开发版和安装包优先提供本地资源，市场收录情况单独从索引读取。
  return pluginRegistry.list().map(summary => ({
    ...catalogItem(summary, pluginRegistry.getCatalogResources(summary.id)),
    inMarket: Boolean(pluginRegistry.getRemoteEntry(summary.id))
  }))
}

function currentMarketState(): HomeCatalog['marketState'] {
  const state = typeof pluginRegistry.getMarketLoadState === 'function' ? pluginRegistry.getMarketLoadState() : 'idle'
  return state === 'loading' || state === 'ready' || state === 'error' ? state : undefined
}

function currentCatalog(): HomeCatalog {
  const marketState = currentMarketState()
  return {
    items: catalogItems(),
    revision: nextHomeDataRevision(),
    ...(marketState ? { marketState } : {})
  }
}

export function getHomeCatalog(reason: 'manual' | 'boot' = 'boot'): Promise<HomeCatalog> {
  // Boot/read paths are offline-first. Only explicit refresh awaits the market.
  if (reason !== 'manual') return Promise.resolve(currentCatalog())
  return pluginRegistry.refreshRemoteMarket(true)
    .catch(error => logWarn('home', `market refresh failed: ${(error as Error).message}`))
    .then(currentCatalog)
}

export async function getHomeDetail(id: string): Promise<HomeDetail | null> {
  if (typeof id !== 'string' || !id || id.length > 256) return null
  const summary = pluginRegistry.get(id)
  if (!summary) return null
  const resources = pluginRegistry.getCatalogResources(id)
  const { homeCards: _homeCards, ...detail } = catalogItem(summary, resources)
  return {
    ...detail,
    readmeUrl: resources.readme ? homeCatalogResourceUrl(id, 'readme') : undefined,
    readmeImages: resources.readmeImages ? Object.fromEntries(Object.entries(resources.readmeImages)
      .map(([path, index]) => [path, homeCatalogResourceUrl(id, 'screenshot', index)])) : undefined
  }
}

export function publicTags(tags: string[] | undefined): string[] | undefined {
  if (!Array.isArray(tags) || !tags.length) return undefined
  return tags.slice(0, 24).map(tag => publicText(tag, 64)).filter((tag): tag is string => Boolean(tag))
}
