/**
 * 托盘贡献开关与卡片排序。
 *
 * 插件在清单里声明托盘菜单项和卡片后，用户可以在设置页按插件、按项关闭。
 * 存的是「被关掉」而不是「被打开」：插件新声明的项默认显示，不需要用户逐个开启。
 */
export interface TraySwitch {
  /** 整个插件的托盘贡献都不显示（插件本身照常运行）。 */
  disabled?: boolean
  /** 只关菜单，或只关某张卡片（卡片 id）。插件级关闭时这里不再有意义。 */
  disabledItems?: string[]
  /** 卡片显示顺序（卡片 id）；只在插件声明了多张卡片时有意义。 */
  cardOrder?: string[]
}

/** 每插件开关表（键 = pluginId），按插件归属持久化。 */
export type TraySwitchSettings = Record<string, TraySwitch>

/** 插件和卡片标识均不含冒号，永久顺序不依赖每次呼出时签发的句柄。 */
export function trayCardKey(pluginId: string, cardId: string): string {
  return pluginId + ':' + cardId
}

export function normalizeTrayOrder(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return Array.from(new Set(value.filter((key): key is string =>
    typeof key === 'string' && /^[A-Za-z0-9._-]{1,256}:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(key))))
}

/** 仅交换本次参与排序的槽位，临时关闭的卡片与其他插件仍留在原位。 */
export function mergeTrayOrder(previous: string[], ordered: string[]): string[] {
  const moving = new Set(ordered)
  let next = 0
  const merged = previous.map(key => moving.has(key) ? ordered[next++] : key)
  return merged.concat(ordered.slice(next))
}

/** 只关菜单时写入的保留值；卡片 id 不会与它冲突（校验要求 id 以字母或数字开头）。 */
export const TRAY_MENU_ITEM_KEY = 'menu'

/** id 上限与清单校验一致；过长的 id 不可能命中声明，直接丢弃。 */
const ITEM_ID_MAX = 64

/** 归一化一条开关记录：只保留布尔 disabled、去重后的 id 与排序。 */
export function normalizeTraySwitch(raw: unknown): TraySwitch | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const source = raw as Record<string, unknown>
  const out: TraySwitch = {}
  if (source.disabled === true) out.disabled = true
  const ids = (value: unknown): string[] | null => {
    if (!Array.isArray(value)) return null
    const list = Array.from(new Set(value.filter((id): id is string => typeof id === 'string' && !!id && id.length <= ITEM_ID_MAX)))
    return list.length ? list : null
  }
  const items = ids(source.disabledItems)
  if (items) out.disabledItems = items
  const order = ids(source.cardOrder)
  if (order) out.cardOrder = order
  return out
}

/** 归一化整张开关表：丢掉无效条目与空条目。 */
export function normalizeTraySwitchSettings(raw: unknown): TraySwitchSettings {
  const out: TraySwitchSettings = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [pluginId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!pluginId.trim()) continue
    const normalized = normalizeTraySwitch(value)
    if (normalized && (normalized.disabled || normalized.disabledItems?.length || normalized.cardOrder?.length)) out[pluginId] = normalized
  }
  return out
}

/** 某插件在托盘里是否整体可用。 */
export function isTrayPluginEnabled(switches: TraySwitchSettings, pluginId: string): boolean {
  return switches[pluginId]?.disabled !== true
}

/** 菜单项或卡片是否显示；`menu` 表示整个菜单组。 */
export function isTrayItemEnabled(switches: TraySwitchSettings, pluginId: string, itemId: string): boolean {
  if (!isTrayPluginEnabled(switches, pluginId)) return false
  return !switches[pluginId]?.disabledItems?.includes(itemId)
}

/**
 * 按用户排序重排卡片：排过序的卡片在前、按记录的顺序，没排过的保持声明顺序跟在后面，
 * 记录里已不存在的 id 忽略。
 */
export function orderTrayCards<T extends { id: string }>(switches: TraySwitchSettings, pluginId: string, cards: T[]): T[] {
  const order = switches[pluginId]?.cardOrder
  if (!order?.length) return cards
  const rank = new Map(order.map((id, index) => [id, index]))
  return cards
    .map((card, index) => ({ card, index, rank: rank.has(card.id) ? rank.get(card.id)! : order.length + index }))
    .sort((a, b) => a.rank - b.rank)
    .map(entry => entry.card)
}
