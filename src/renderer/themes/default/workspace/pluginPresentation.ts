// 声明默认主题可呈现的插件字段，并把目录字节数格式化为用户可读的包体大小。
import type { PluginSummary } from '@shared/types/plugin/market'
import type { HomeCatalogCard } from '@shared/types/home'

/** Real package bytes only; decimal KB/MB/GB units, with no fabricated missing size. */
export function formatPluginPackageSize(bytes?: number): string | undefined {
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes <= 0) return undefined
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const
  let value = bytes
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit += 1
  }
  // Round before promotion so a near-boundary size reads "1 MB", not "1000 KB".
  value = Number(value.toFixed(unit === 0 ? 0 : 1))
  if (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit += 1
  }
  return `${value} ${units[unit]}`
}

/** Public rendering slots shared by the host adapters and isolated default Workspace. */
export type PluginPresentation = Pick<PluginSummary,
  'id' | 'name' | 'description' | 'version' | 'author' | 'category' | 'installs' | 'color' | 'glyph' |
  'icon' | 'screenshots' | 'readmeUrl' | 'readmeImages' | 'featured' | 'tags' | 'packageSize' |
  'permissions' | 'installed' | 'enabled' | 'latestVersion'> & {
  /** 插件声明的首页卡片（`contributes.homeCards`）；宿主已校验，主题只负责呈现。 */
  homeCards?: HomeCatalogCard[]
}
