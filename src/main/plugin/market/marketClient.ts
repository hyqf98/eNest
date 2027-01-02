/**
 * marketClient — 远程插件市场（eNest_plugin 仓库）
 * 优先读取匹配平台的市场索引，缺失时回退通用索引；在流式下载发布包时验证大小和摘要。
 * Node fetch 沿用宿主代理，不使用插件视图的 Electron 会话或 Cookie。
 */
import { createHash } from 'node:crypto'
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatBytes } from '@shared/format/bytes'
import { parseRemoteMarket, type MarketPluginSummary } from '@main/plugin/market/marketMetadata'
import { logInfo, logWarn } from '@main/logs/logService'
import { getActiveProxy } from '@main/proxy/proxyService'
import { MARKET_REPO_OWNER, MARKET_REPO_NAME, type CatalogResource } from './catalogResources'
import { fetchMarketResource } from './marketResources'
import { marketRegistryNames } from '@main/plugin/pluginDistribution'

export { MARKET_REPO_OWNER, MARKET_REPO_NAME } from './catalogResources'
export type { MarketPluginSummary } from '@main/plugin/market/marketMetadata'

/** GitHub Release latest 下载基址（registry.json 与 .enestplugin 资产同源） */
const RELEASE_BASE = `https://github.com/${MARKET_REPO_OWNER}/${MARKET_REPO_NAME}/releases/latest/download/`

/**
 * 市场索引的候选地址，按可用性排序。
 *
 * 顺序按「不开代理也能通」实测确定（2026-12-11，本机直连）：
 * - `raw.githubusercontent.com` 直连 5/5 失败，放到最后；
 * - `cdn.jsdelivr.net` 直连也失败，故用 fastly / gcore / testingcf 三个节点；
 * - GitHub Release 直链直连可通（跳转终点 release-assets 偶发超时），保留作首选项，
 *   因为它和插件包同源，拿到索引后下载插件包不必再换通道。
 *
 * jsDelivr 读的是仓库文件，`registry.json` 在仓库里有，插件包（.enestplugin）只在
 * Release 上，所以 jsDelivr 只能救索引，救不了插件包下载。
 */
const JSDELIVR_NODES = ['fastly.jsdelivr.net', 'gcore.jsdelivr.net', 'testingcf.jsdelivr.net']

const REGISTRY_URLS = [
  ...marketRegistryNames().map(name => `${RELEASE_BASE}${name}`),
  ...JSDELIVR_NODES.map(node => `https://${node}/gh/${MARKET_REPO_OWNER}/${MARKET_REPO_NAME}@main/registry.json`),
  `https://raw.githubusercontent.com/${MARKET_REPO_OWNER}/${MARKET_REPO_NAME}/main/registry.json`
]

async function fetchMarketHttps(url: string, signal: AbortSignal): Promise<Response> {
  let target = new URL(url)
  for (let hop = 0; hop <= 5; hop++) {
    if (target.protocol !== 'https:' || target.username || target.password) throw new Error('Market downloads require credential-free HTTPS')
    const response = await fetch(target.href, { method: 'GET', redirect: 'manual', credentials: 'omit', signal })
    if (![301, 302, 303, 307, 308].includes(response.status)) return response
    const location = response.headers.get('location')
    await response.body?.cancel()
    if (!location) throw new Error('Invalid market redirect')
    target = new URL(location, target)
  }
  throw new Error('Too many market redirects')
}

async function fetchJson(url: string): Promise<unknown> {
  try {
    // Node undici fetch（不走 Chromium net/c-ares）：主进程外部请求须避开内置解析器，
    // 见 index.ts host-resolver-rules 注释；沿用 proxyService 配置的全局 undici dispatcher。
    // 单地址超时压到 8 秒：候选有 5 个，直连时首个 GitHub 地址常整段超时，
    // 等满 15 秒再切下一个用户要干等，宁可早点放弃换下一个节点。
    const proxy = getActiveProxy()
    const res = await fetchMarketHttps(url, AbortSignal.timeout(8_000))
    if (!res.ok) {
      await res.body?.cancel()
      // 按平台的索引只在发布了该平台专属包时才有。没有就是 404，
      // 属于预期的降级（下一个候选是通用索引），记成信息而不是警告，
      // 否则每次启动都有一条黄色警告，看起来像市场坏了。
      const platformVariant = /registry-[a-z0-9]+-[a-z0-9]+\.json$/i.test(url)
      const detail = `market ${url} → HTTP ${res.status} (proxy=${proxy.type})`
      if (platformVariant && res.status === 404) logInfo('registry', `${detail}，改用通用索引`)
      else logWarn('registry', detail)
      return null
    }
    return await res.json()
  } catch (err) {
    const proxy = getActiveProxy()
    logWarn('registry', `market ${url} → ${(err as Error).message} (proxy=${proxy.type})`)
    return null
  }
}

/** The legacy shell path uses the same registered descriptor, limits and cache as Workspace. */
export async function fetchMarketReadme(resource: Extract<CatalogResource, { source: 'remote' }>): Promise<string> {
  if (resource.kind !== 'readme') throw new Error('invalid README resource')
  const result = await fetchMarketResource(resource)
  return Buffer.from(result.body).toString('utf8')
}

/**
 * 拉取远程市场列表；全部失败时返回空数组（保留已验证缓存与已安装插件）。
 * 不在此处抛错，避免断网导致市场页崩溃。
 */
export async function fetchRemoteMarket(): Promise<MarketPluginSummary[]> {
  for (const url of REGISTRY_URLS) {
    const data = await fetchJson(url)
    const plugins = parseRemoteMarket(data, url, RELEASE_BASE)
    if (plugins.length) return plugins
  }
  return []
}

// —— 资产下载 ——

/** 通用单包上限；允许插件自带各平台原生依赖，仍限制下载与解压预算。 */
export const MAX_PLUGIN_PACKAGE_BYTES = 256 * 1024 * 1024
/** 下载总超时：3 分钟 */
export const DOWNLOAD_TIMEOUT_MS = 3 * 60 * 1000

export interface DownloadProgress {
  /** 0–100，按已下载字节 / Content-Length 估算；无长度时用 0 */
  percent: number
  received: number
  total: number | null
}

/** 面板第一行展示下载量，第二行百分比包含解压和安装。 */
export function packageDownloadStep({ received, total }: DownloadProgress): string {
  const amount = formatBytes(received, 'zh-CN')
  return total ? `${amount} / ${formatBytes(total, 'zh-CN')}` : `已下载 ${amount}`
}

export interface DownloadedPackage {
  /** 临时文件绝对路径（调用方安装完后须 cleanup） */
  path: string
  cleanup: () => Promise<void>
}

/**
 * 插件包的镜像前缀，按实测可用性排序（2026-12-11 直连测试）。
 * 只在直连 GitHub 失败时使用；下载内容仍按 registry 里的 sha256 校验，
 * 镜像返回错误内容会被拒绝，不会装进坏包。
 */
const PACKAGE_MIRRORS = ['https://gh-proxy.com/', 'https://ghproxy.net/']

/** 把 GitHub 原始地址套到镜像前缀上；非 GitHub 地址不镜像。 */
function mirrorCandidates(url: string): string[] {
  try {
    const parsed = new URL(url)
    if (parsed.hostname !== 'github.com') return []
  } catch {
    return []
  }
  return PACKAGE_MIRRORS.map(prefix => `${prefix}${url}`)
}

/**
 * 下载 .enestplugin 到系统临时目录。
 * - 初始地址与重定向均要求 HTTPS。
 * - 走 Node fetch，沿用 proxyService 设置的环境代理。
 * - 大小上限 / 超时 / 必填 sha256；失败或调用方结束时 cleanup 临时文件。
 */
export async function downloadPluginPackage(
  url: string,
  opts: {
    /** Known registry identity, not inferred from an arbitrary URL or display name. */
    pluginId?: string
    expectedSha256?: string | null
    fileName?: string
    onProgress?: (p: DownloadProgress) => void
  } = {}
): Promise<DownloadedPackage> {
  const maxBytes = MAX_PLUGIN_PACKAGE_BYTES
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`invalid asset url: ${url}`)
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('Market downloads require credential-free HTTPS')
  const expected = (opts.expectedSha256 ?? '').trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('Market package requires a valid SHA-256 digest')

  const safeName = (opts.fileName || parsed.pathname.split('/').pop() || 'plugin.enestplugin')
    .replace(/[^\w.@+-]+/g, '_')
    .slice(0, 120)
  const tmpDir = await mkdtemp(join(tmpdir(), 'enest-dl-'))
  const dest = join(tmpDir, safeName.endsWith('.enestplugin') ? safeName : `${safeName}.enestplugin`)

  const cleanup = async (): Promise<void> => {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {
      logWarn('market', `cleanup temp failed: ${tmpDir}`)
    })
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)

  /** 从单个地址取流、边写边校验；镜像和直连共用同一套校验。 */
  const attempt = async (source: string): Promise<void> => {
    logInfo('market', `download ← ${source}`)
    // 同 fetchJson：Node undici fetch，避开 Chromium c-ares（见 index.ts host-resolver-rules）
    const res = await fetchMarketHttps(source, controller.signal)
    if (!res.ok) {
      await res.body?.cancel()
      throw new Error(`download failed: HTTP ${res.status}`)
    }
    const lengthHeader = res.headers.get('content-length')
    const total = lengthHeader ? Number(lengthHeader) : null
    if (total != null && total > maxBytes) {
      throw new Error(`package too large: ${total} bytes (limit ${maxBytes})`)
    }

    const body = res.body
    if (!body) {
      throw new Error('download failed: empty body')
    }

    const reader = body.getReader()
    const file = await open(dest, 'wx')
    const digest = createHash('sha256')
    let received = 0
    try { for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        received += value.byteLength
        if (received > maxBytes) {
          try {
            await reader.cancel()
          } catch {
            /* ignore */
          }
          throw new Error(`package too large: exceeded ${maxBytes} bytes`)
        }
        digest.update(value)
        await file.writeFile(value)
        opts.onProgress?.({
          percent: total ? Math.min(99, Math.round((received / total) * 100)) : 0,
          received,
          total
        })
      }
    }

    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); await file.close() }
    if (received === 0) {
      throw new Error('download failed: empty file')
    }

    const actualSha = digest.digest('hex')
    if (actualSha !== expected) throw new Error(`sha256 mismatch: expected ${expected.slice(0, 12)}… got ${actualSha.slice(0, 12)}…`)
    logInfo('market', `sha256 ok ${actualSha.slice(0, 12)}…`)

    opts.onProgress?.({ percent: 100, received, total: total ?? received })
    logInfo('market', `download ok → ${dest} (${received} bytes)`)
  }

  try {
    // 直连优先，失败后按序试镜像。已下载的半个文件要先删掉，否则 wx 会因文件已存在失败。
    const sources = [url, ...mirrorCandidates(url)]
    let lastError: unknown = null
    for (const [index, source] of sources.entries()) {
      try {
        await attempt(source)
        return { path: dest, cleanup }
      } catch (err) {
        lastError = err
        if ((err as Error).name === 'AbortError') break
        await rm(dest, { force: true }).catch(() => {})
        if (index < sources.length - 1) logWarn('market', `download from ${source} failed: ${(err as Error).message}; trying next source`)
      }
    }
    throw lastError ?? new Error('download failed')
  } catch (err) {
    await cleanup()
    if ((err as Error).name === 'AbortError') {
      throw new Error(`download timeout after ${DOWNLOAD_TIMEOUT_MS}ms`)
    }
    throw err
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}
