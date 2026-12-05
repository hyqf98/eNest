/** 把已装、开发和远程插件条目整理成 Workspace 目录与详情，不向首页暴露真实资源路径。 */
import { CONTRIB_SCHEMA_VERSION } from '@shared/types/plugin/contributions'
import { PLUGIN_PERMISSIONS } from '@shared/types/plugin/permissions'
import type { HomeCatalog, HomeCatalogCard, HomeCatalogItem, HomeDetail, HomeRuntimeConfig } from '@shared/types/home'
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
  const general = settingsStore.getAll().general
  return {
    locale: general.locale === 'en-US' ? 'en-US' : 'zh-CN',
    fileSearchEnabled: general.fileSearch?.enabled === true,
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

export function declaredHomeCards(pluginId: string): Array<{ card: HomeCatalogCard; openCode?: string }> {
  const summary = pluginRegistry.get(pluginId)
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

export function catalogItem(id: string): HomeCatalogItem | null {
  const summary = pluginRegistry.get(id)
  if (!summary) return null
  const resources = pluginRegistry.getCatalogResources(id)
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
    glyph: publicText(summary.glyph, 12) ?? publicText(summary.name, 256)?.slice(0, 1) ?? '',
    tags: publicTags(summary.tags),
    featured: summary.featured === true,
    latestVersion: publicText(summary.latestVersion, 64),
    installs: publicText(summary.installs, 32),
    packageSize: typeof summary.packageSize === 'number' && Number.isSafeInteger(summary.packageSize) && summary.packageSize > 0 ? summary.packageSize : undefined,
    screenshots: resources.screenshots.map((_resource, index) => homeCatalogResourceUrl(id, 'screenshot', index)),
    // 只有真的提供了 preview 资源的插件才带这两个字段；
    // 首页「小组件」区块据此判断该插件能否作为小组件列出。
    homeCards: declaredHomeCards(id).map(({ card }) => card),
  }
}

export function catalogItems(): HomeCatalogItem[] {
  return pluginRegistry.list()
    .map(item => catalogItem(item.id))
    .filter((item): item is HomeCatalogItem => item !== null)
}

export function getHomeCatalog(reason: 'manual' | 'boot' = 'boot'): Promise<HomeCatalog> {
  // Boot/read paths are offline-first. Only explicit refresh awaits the market.
  if (reason !== 'manual') return Promise.resolve({ items: catalogItems(), revision: nextHomeDataRevision() })
  return pluginRegistry.refreshRemoteMarket(true)
    .catch(error => logWarn('home', `market refresh failed: ${(error as Error).message}`))
    .then(() => ({ items: catalogItems(), revision: nextHomeDataRevision() }))
}

export async function getHomeDetail(id: string): Promise<HomeDetail | null> {
  if (typeof id !== 'string' || !id || id.length > 256) return null
  const summary = pluginRegistry.get(id)
  const item = catalogItem(id)
  if (!summary || !item) return null
  const resources: CatalogResources = pluginRegistry.getCatalogResources(id)
  const { homeCards: _homeCards, ...detail } = item
  return {
    ...detail,
    permissions: summary.permissions?.filter(permission => PLUGIN_PERMISSIONS.includes(permission)).slice(0, 64),
    readmeUrl: resources.readme ? homeCatalogResourceUrl(id, 'readme') : undefined,
    readmeImages: resources.readmeImages ? Object.fromEntries(Object.entries(resources.readmeImages)
      .map(([path, index]) => [path, homeCatalogResourceUrl(id, 'screenshot', index)])) : undefined
  }
}

export function publicTags(tags: string[] | undefined): string[] | undefined {
  if (!Array.isArray(tags) || !tags.length) return undefined
  return tags.slice(0, 24).map(tag => publicText(tag, 64)).filter((tag): tag is string => Boolean(tag))
}
