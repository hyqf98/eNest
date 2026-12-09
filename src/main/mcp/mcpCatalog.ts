/**
 * 为已启用、可调用的已装插件生成 MCP 工具目录；目录和 Schema 缓存绑定当前构建。
 *
 * 目录缓存只跟「插件集合 + 构建版本」走，不含用户开关。开关在每次读取时另行裁决，
 * 这样设置页总能看见被关掉的工具（否则关掉一个就再也点不回来），
 * 外部客户端拿到的列表和执行入口则都走同一套过滤。
 */
import { createHash } from 'node:crypto'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { pluginHost } from '@main/plugin/PluginHost'
import { settingsStore } from '@main/settings/SettingsStore'
import { collectMcpToolDeclarationIssues } from '@shared/mcp/tools'
import type { McpCatalogPage, McpCatalogQuery, McpCatalogStatePage, McpCatalogTool } from '@shared/types/mcpSettings'
import { isMcpToolExposed, type McpToolSwitchSettings } from '@shared/types/mcpToolSwitch'
import { MCP_MAX_BYTES, McpFailure } from './mcpErrors'
import { validateMcpSchema } from './mcpSchemaValidator'

export interface CatalogEntry { tool: McpCatalogTool; buildRevision: string; schemaKey: string }
interface CatalogSnapshot { signature: string; entries: Promise<CatalogEntry[]> }
let cached: CatalogSnapshot | undefined

function catalogSnapshot(): CatalogSnapshot {
  const descriptors = pluginRegistry.getInstalledDescriptors().filter(item => item.enabled && !pluginHost.isBlockedForOpen(item.id))
  const signature = JSON.stringify(descriptors.map(item => [item.id, item.buildRevision]))
  if (cached?.signature === signature) return cached
  const entries = (async () => {
    const entries: CatalogEntry[] = []
    for (const item of descriptors) {
      const tools = item.manifest.contributes?.mcpTools
      if (!tools?.length || collectMcpToolDeclarationIssues(tools).length) continue
      const group: CatalogEntry[] = []
      for (const tool of tools) {
        const schemaKey = createHash('sha256').update(JSON.stringify([item.id, item.buildRevision, tool])).digest('hex')
        if (!await validateMcpSchema(`${schemaKey}:in`, tool.inputSchema, undefined, true)
          || tool.outputSchema && !await validateMcpSchema(`${schemaKey}:out`, tool.outputSchema, undefined, true)) { group.length = 0; break }
        group.push({ tool: { ...structuredClone(tool), pluginId: item.id, pluginName: item.manifest.name }, buildRevision: item.buildRevision, schemaKey })
      }
      entries.push(...group)
    }
    return entries.sort((a, b) => a.tool.pluginId.localeCompare(b.tool.pluginId) || a.tool.id.localeCompare(b.tool.id))
  })()
  cached = { signature, entries }
  void entries.catch(() => { if (cached?.entries === entries) cached = undefined })
  return cached
}

async function readCatalog(): Promise<{ signature: string; catalog: CatalogEntry[] }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const snapshot = catalogSnapshot(), catalog = await snapshot.entries
    if (catalogSnapshot() === snapshot) return { signature: snapshot.signature, catalog }
  }
  throw new McpFailure('busy', 'Plugin catalog is changing')
}

function switches(): McpToolSwitchSettings { return settingsStore.getMcpToolSwitches() }

/** 执行面与外部列表共用的目录：已按开关过滤，被关掉的工具在这里不存在。 */
export async function getMcpCatalog(): Promise<CatalogEntry[]> {
  const { catalog } = await readCatalog()
  const current = switches()
  return catalog.filter(entry => isMcpToolExposed(current, entry.tool.pluginId, entry.tool.id))
}

/**
 * 插件是否有可能对外提供 MCP 工具（忽略用户开关）。
 * 注册握手用它判断「这个插件根本不该注册」，避免把开关当成注册条件：
 * 插件级关掉时注册仍成立，用户重新打开后无需重载插件就能调用。
 */
export async function isPluginMcpEligible(pluginId: string): Promise<boolean> {
  const { catalog } = await readCatalog()
  return catalog.some(entry => entry.tool.pluginId === pluginId)
}

function parseQuery(input: McpCatalogQuery): void {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['pluginId', 'query', 'cursor', 'limit'].includes(key))
    || input.pluginId !== undefined && (typeof input.pluginId !== 'string' || input.pluginId.length > 256)
    || input.query !== undefined && (typeof input.query !== 'string' || input.query.length > 256)
    || input.cursor !== undefined && (typeof input.cursor !== 'string' || input.cursor.length > 512)
    || input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100)) throw new McpFailure('invalid-arguments')
}

/** 分页与字节预算对两种投影完全一致，只有工具字段和过滤规则不同。 */
function pageOf<T extends McpCatalogTool>(
  items: Array<{ tool: T }>, input: McpCatalogQuery, revisionSeed: unknown
): { tools: T[]; nextCursor?: string } {
  const query = input.query?.trim().toLocaleLowerCase() ?? ''
  const revision = createHash('sha256').update(JSON.stringify([revisionSeed, input.pluginId, query])).digest('hex')
  let offset = 0
  if (input.cursor) {
    try {
      const parsed = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8'))
      if (parsed.revision !== revision || !Number.isSafeInteger(parsed.offset) || parsed.offset < 0) throw new Error()
      offset = parsed.offset
    } catch { throw new McpFailure('invalid-arguments', 'Catalog changed; restart pagination') }
  }
  const matching = items.filter(({ tool }) => (!input.pluginId || tool.pluginId === input.pluginId)
    && (!query || `${tool.pluginName} ${tool.id} ${tool.title ?? ''} ${tool.description}`.toLocaleLowerCase().includes(query)))
  const tools: T[] = []
  let bytes = 1024, end = offset
  for (; end < matching.length && tools.length < (input.limit ?? 20); end++) {
    const tool = matching[end].tool
    // The generic MCP result carries both text and structuredContent.
    const size = Buffer.byteLength(JSON.stringify(tool)) * 2
    if (bytes + size > MCP_MAX_BYTES - 8192) break
    tools.push(tool); bytes += size
  }
  return {
    tools,
    ...(end < matching.length
      ? { nextCursor: Buffer.from(JSON.stringify({ revision, offset: end })).toString('base64url') }
      : {})
  }
}

/** 外部 MCP 客户端看到的工具列表：被关掉的不出现。 */
export async function listMcpTools(input: McpCatalogQuery = {}): Promise<McpCatalogPage> {
  parseQuery(input)
  const { signature, catalog } = await readCatalog()
  const current = switches()
  const visible = catalog.filter(entry => isMcpToolExposed(current, entry.tool.pluginId, entry.tool.id))
  // 开关进 revision：列表翻页途中改了开关，旧游标必须失效，否则会跳过或重复条目。
  return pageOf(visible, input, [signature, current])
}

/**
 * 设置页看到的工具列表：包含被关掉的工具并带上 enabled，供开关渲染。
 * 只有原生壳的 IPC 能走到这里，普通插件与主题没有这条桥。
 */
export async function listMcpToolStates(input: McpCatalogQuery = {}): Promise<McpCatalogStatePage> {
  parseQuery(input)
  const { signature, catalog } = await readCatalog()
  const current = switches()
  const states = catalog.map(entry => ({
    tool: {
      ...entry.tool,
      enabled: isMcpToolExposed(current, entry.tool.pluginId, entry.tool.id)
    }
  }))
  // 开关表随分页结果一起回：设置页要把「插件级关闭」显示成整组关闭，
  // 只看逐条 enabled 无法区分「整组关了」和「一条条关到一条不剩」。
  return { ...pageOf(states, input, [signature, current]), switches: current }
}
