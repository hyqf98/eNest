/**
 * 缓存远程市场快照：启动先读上次成功的磁盘缓存，启动阶段只联网拉取一次，
 * 之后扫描、安装与状态查询都读内存缓存；只有用户手动刷新（force）才重新联网。
 * 联网结果与当前目录内容不同才通知首页，避免首屏无谓重画。
 */
import { isDeepStrictEqual } from 'node:util'
import { fetchRemoteMarket, type MarketPluginSummary } from '@main/plugin/market/marketClient'
import { kvGet, kvSet } from '@main/db/sqliteService'
import { logInfo, logWarn } from '@main/logs/logService'
import type { PluginMarketStatus } from '@shared/types/plugin/market'

/** 上一次成功拉取的 registry 快照；字段已解析成绝对地址，读取时只需校验形状。 */
const CACHE_KEY = 'market:cache:v1'

const isCachedEntry = (value: unknown): value is MarketPluginSummary => {
  if (!value || typeof value !== 'object') return false
  const entry = value as Record<string, unknown>
  return typeof entry.id === 'string' && entry.id.length > 0
    && typeof entry.name === 'string' && typeof entry.version === 'string'
}

export class PluginMarketCatalog {
  /** 远程 eNest_plugin 市场缓存；断网时沿用上次成功结果 */
  private remoteMarket: MarketPluginSummary[] = []
  private remoteById = new Map<string, MarketPluginSummary>()
  private remoteFetchedAt = 0
  /** 本次运行最后一次拉取是否失败；有磁盘缓存时目录仍可用 */
  private remoteFailed = false
  /** 启动加载阶段独立于目录内容；完成后首页据此收起加载动画或给出失败提示 */
  private remoteLoadState: 'idle' | 'loading' | 'ready' | 'error' = 'idle'
  /** 启动拉取只做一次：之后扫描与状态查询都读缓存，用户手动刷新才重新联网 */
  private bootFetchAttempted = false
  /** 进行中的远程市场请求，去重并发 scan 触发的多次 fetch */
  private remoteFetchInFlight: Promise<void> | null = null

  constructor(
    private readonly onChange?: () => void,
    /** 每次拉取结束都通知；changed=false 包含内容未变和加载失败 */
    private readonly onSettled?: (changed: boolean) => void
  ) {}

  /**
   * 启动时先填上次成功拉取的快照，让离线首屏也有市场目录。
   * 必须在 kvStore 初始化之后调用；读失败按无缓存处理。
   * 这里不通知订阅者：首页尚未加载，由它首次取目录时直接读到。
   */
  loadCachedMarket(): void {
    if (this.remoteMarket.length) return
    try {
      const raw = kvGet(CACHE_KEY)
      if (!raw) return
      const cached = JSON.parse(raw) as { fetchedAt?: unknown; plugins?: unknown }
      if (!Array.isArray(cached.plugins)) return
      const list = cached.plugins.filter(isCachedEntry)
      if (!list.length) return
      this.apply(list, typeof cached.fetchedAt === 'number' && cached.fetchedAt > 0 ? cached.fetchedAt : 0)
      logInfo('registry', `remote market cache: ${list.length} plugins`)
    } catch (error) {
      logWarn('registry', `remote market cache unreadable: ${(error as Error).message}`)
    }
  }

  /** 拉取 eNest_plugin registry；启动只拉一次，成功则覆盖内存与磁盘缓存 */
  async refreshRemoteMarket(force = false): Promise<void> {
    // 进行中的请求一律共用：并发的扫描、状态查询与手动刷新等同一个结果，不重复联网。
    if (this.remoteFetchInFlight) return this.remoteFetchInFlight
    // 「只拉一次」只约束启动路径：之后的扫描与状态查询都读缓存。
    // 手动刷新不受此限——启动那次可能已经失败或正在超时，用户等的是新结果。
    if (!force) {
      if (this.bootFetchAttempted) return
      this.bootFetchAttempted = true
    }
    this.remoteLoadState = 'loading'
    const flight = this.fetchMarket()
    this.remoteFetchInFlight = flight
    try { await flight } finally { if (this.remoteFetchInFlight === flight) this.remoteFetchInFlight = null }
  }

  private async fetchMarket(): Promise<void> {
    let changed = false
    try {
      const list = await fetchRemoteMarket()
      if (list.length) {
        this.remoteFailed = false
        changed = this.apply(list, Date.now())
        this.remoteLoadState = 'ready'
        this.saveCachedMarket()
        logInfo('registry', `remote market ok: ${list.length} plugins`)
        if (changed) {
          try { this.onChange?.() } catch (error) { logWarn('registry', `market listener failed: ${String(error)}`) }
        }
      } else {
        this.remoteFailed = true
        this.remoteLoadState = 'error'
        logWarn('registry', 'remote market empty or unreachable, keep verified catalog and installed plugins')
      }
    } catch (err) {
      this.remoteFailed = true
      this.remoteLoadState = 'error'
      logWarn('registry', `remote market failed: ${(err as Error).message}`)
    }
    try { this.onSettled?.(changed) } catch (error) { logWarn('registry', `market settle listener failed: ${String(error)}`) }
  }

  /**
   * 市场条目按 id 建索引；保留首个匹配，和旧目录的 Array.find 行为一致。
   * 返回目录内容是否发生变化；联网与读缓存共用同一份校验结果。
   */
  private apply(list: MarketPluginSummary[], fetchedAt: number): boolean {
    const byId = new Map<string, MarketPluginSummary>()
    // Preserve the first-match behavior of the catalog's previous Array.find lookup.
    for (const entry of list) if (!byId.has(entry.id)) byId.set(entry.id, entry)
    if (fetchedAt) this.remoteFetchedAt = fetchedAt
    if (isDeepStrictEqual(list, this.remoteMarket)) return false
    this.remoteMarket = list
    this.remoteById = byId
    return true
  }

  private saveCachedMarket(): void {
    try {
      kvSet(CACHE_KEY, JSON.stringify({ fetchedAt: this.remoteFetchedAt, plugins: this.remoteMarket }))
    } catch (error) {
      // 缓存写失败只影响下次启动的首屏，不能因此让本次拉取结果作废。
      logWarn('registry', `remote market cache write failed: ${(error as Error).message}`)
    }
  }

  getRemoteMarket(): MarketPluginSummary[] {
    return this.remoteMarket
  }

  getMarketLoadState(): 'idle' | 'loading' | 'ready' | 'error' {
    return this.remoteLoadState
  }

  async getMarketStatus(refresh = false): Promise<PluginMarketStatus> {
    await this.refreshRemoteMarket(refresh)
    return {
      state: this.remoteFailed ? 'offline' : 'ready',
      catalogCount: this.remoteMarket.length,
      ...(this.remoteFetchedAt ? { fetchedAt: this.remoteFetchedAt } : {})
    }
  }

  getRemoteEntry(id: string): MarketPluginSummary | undefined {
    return this.remoteById.get(id)
  }
}
