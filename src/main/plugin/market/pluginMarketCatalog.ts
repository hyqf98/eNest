/** 缓存远程市场快照并合并并发刷新；网络不可用时保留上次可信结果。 */
import { isDeepStrictEqual } from 'node:util'
import { fetchRemoteMarket, type MarketPluginSummary } from '@main/plugin/market/marketClient'
import { logInfo, logWarn } from '@main/logs/logService'
import type { PluginMarketStatus } from '@shared/types/plugin/market'

export class PluginMarketCatalog {
  /** 远程 eNest_plugin 市场缓存；断网时沿用上次成功结果 */
  private remoteMarket: MarketPluginSummary[] = []
  private remoteById = new Map<string, MarketPluginSummary>()
  private remoteFetchedAt = 0
  /** 拉取失败后的冷却截止时间，避免 GitHub 不可达时反复 SSL 失败刷屏 */
  private remoteFailUntil = 0
  /** 进行中的远程市场请求，去重并发 scan 触发的多次 fetch */
  private remoteFetchInFlight: Promise<void> | null = null

  constructor(private readonly onChange?: () => void) {}

  /** 拉取 eNest_plugin registry；成功则覆盖 remoteMarket */
  async refreshRemoteMarket(force = false): Promise<void> {
    const ttl = 5 * 60 * 1000
    const failCooldownMs = 45 * 1000
    if (!force && !this.remoteFailUntil && Date.now() - this.remoteFetchedAt < ttl) return
    // GitHub/代理不可达时进入冷却，避免每次 scan 都打 SSL 握手失败
    if (!force && Date.now() < this.remoteFailUntil) return
    if (this.remoteFetchInFlight) return this.remoteFetchInFlight
    this.remoteFetchInFlight = (async () => {
      try {
        const list = await fetchRemoteMarket()
        if (list.length) {
          this.remoteFetchedAt = Date.now()
          this.remoteFailUntil = 0
          if (!isDeepStrictEqual(list, this.remoteMarket)) {
            const byId = new Map<string, MarketPluginSummary>()
            // Preserve the first-match behavior of the catalog's previous Array.find lookup.
            for (const entry of list) if (!byId.has(entry.id)) byId.set(entry.id, entry)
            this.remoteMarket = list
            this.remoteById = byId
            try { this.onChange?.() } catch (error) { logWarn('registry', `market listener failed: ${String(error)}`) }
          }
          logInfo('registry', `remote market ok: ${list.length} plugins`)
        } else {
          this.remoteFailUntil = Date.now() + failCooldownMs
          logWarn('registry', 'remote market empty or unreachable, keep verified catalog and installed plugins')
        }
      } catch (err) {
        this.remoteFailUntil = Date.now() + failCooldownMs
        logWarn('registry', `remote market failed: ${(err as Error).message}`)
      } finally {
        this.remoteFetchInFlight = null
      }
    })()
    return this.remoteFetchInFlight
  }

  getRemoteMarket(): MarketPluginSummary[] {
    return this.remoteMarket
  }

  async getMarketStatus(refresh = false): Promise<PluginMarketStatus> {
    await this.refreshRemoteMarket(refresh)
    return {
      state: this.remoteFailUntil ? 'offline' : 'ready',
      catalogCount: this.remoteMarket.length,
      ...(this.remoteFetchedAt ? { fetchedAt: this.remoteFetchedAt } : {})
    }
  }

  getRemoteEntry(id: string): MarketPluginSummary | undefined {
    return this.remoteById.get(id)
  }
}
