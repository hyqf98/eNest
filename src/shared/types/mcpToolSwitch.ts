/**
 * MCP 工具开关配置。
 *
 * 宿主原本只有「插件启用 / 禁用」这一层粒度：插件一启用，它声明的所有 MCP 工具
 * 就对外部 AI 客户端可见。这个配置补上两层更细的裁决：
 *
 * 1. 插件级：整个插件的 MCP 工具都不对外暴露（插件本身照常运行）。
 * 2. 单工具级：只关掉其中某个方法。
 *
 * 存的是「被关掉」而不是「被打开」，因为声明即授权的语义不能反过来：
 * 插件新声明的工具默认可用，不需要用户先去某个列表里逐个开启。
 */
export interface McpToolSwitch {
  /** 整个插件的 MCP 工具都不暴露；缺省视为暴露。 */
  disabled?: boolean
  /** 单独关闭的工具 id；插件级关闭时这里不再有意义。 */
  disabledTools?: string[]
}

/** 每插件开关表（键 = pluginId），与 pluginLaunch 同构，按插件归属持久化。 */
export type McpToolSwitchSettings = Record<string, McpToolSwitch>

/** 写入载荷：disabled 传 null 表示恢复暴露；disabledTools 传数组表示覆盖。 */
export interface McpToolSwitchPatch {
  pluginId: string
  disabled?: boolean | null
  disabledTools?: string[]
}

/** 工具 id 上限与目录侧一致；过长的 id 不可能命中声明，直接丢弃。 */
const TOOL_ID_MAX = 64

/**
 * 归一化一条开关记录：只保留布尔 disabled 与去重后的工具 id。
 * 设置可能来自旧版本或手改的库，这里兜住脏数据而不是让目录侧崩。
 */
export function normalizeMcpToolSwitch(raw: unknown): McpToolSwitch | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const source = raw as Record<string, unknown>
  const out: McpToolSwitch = {}
  if (source.disabled === true) out.disabled = true
  const tools = source.disabledTools
  if (Array.isArray(tools)) {
    const ids = Array.from(new Set(tools.filter(
      (id): id is string => typeof id === 'string' && !!id && id.length <= TOOL_ID_MAX
    )))
    if (ids.length) out.disabledTools = ids
  }
  return out
}

/**
 * 归一化整张开关表：丢掉无效条目与空条目。
 * 库里的旧值可能带 `{disabled:false}` 这类无意义记录，留着会让目录侧多做一次判断。
 */
export function normalizeMcpToolSwitchSettings(raw: unknown): McpToolSwitchSettings {
  const out: McpToolSwitchSettings = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [pluginId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!pluginId.trim()) continue
    const normalized = normalizeMcpToolSwitch(value)
    if (normalized && (normalized.disabled || normalized.disabledTools?.length)) out[pluginId] = normalized
  }
  return out
}

/** 单个工具是否对外暴露：插件级关闭优先，其次看单工具名单。 */
export function isMcpToolExposed(switches: McpToolSwitchSettings, pluginId: string, toolId: string): boolean {
  const entry = switches[pluginId]
  if (!entry) return true
  if (entry.disabled) return false
  return !entry.disabledTools?.includes(toolId)
}


