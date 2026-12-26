/**
 * 托盘面板的服务层：决定面板里放哪些卡片、打开时向插件取内容、把内容送进面板。
 *
 * 卡片与菜单项来自清单声明（contributes.trayCards / trayMenu），存放在贡献点注册表，
 * 插件不必提前运行。打开面板时宿主以命令激活唤起插件、发查询事件，插件回传内容；
 * 回传按请求编号与运行代次校验，超时或超限只让这一张卡片显示「暂时无法显示」。
 *
 * 本模块不持有原生窗口。窗口层在启动时调 bindTrayPanel 一次性接入。
 */
import { randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { TrayCardContribution, TrayMenuContribution } from '@shared/types/plugin/contributions'
import type { TrayPanelAppearance, TrayPanelCard, TrayPanelEvent, TrayPanelRequest, TrayPanelResult, TrayPanelState, TrayContributionEntry } from '@shared/types/tray'
import { TRAY_CARD_GAP, TRAY_CARD_PLACEHOLDER_HEIGHT, clampTrayCardHeight, trayCardRows } from '@shared/tray/geometry'
import { isTrayItemEnabled, mergeTrayOrder, orderTrayCards, trayCardKey, TRAY_MENU_ITEM_KEY } from '@shared/types/traySwitch'
import { listTrayCardContributions, listTrayMenuContributions } from '@main/contrib/ContributionRegistry'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { acquirePluginActivity } from '@main/plugin/activityRegistry'
import { acquireNonInteractive } from '@main/plugin/pluginInteractionPolicy'
import { getRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { settingsStore } from '@main/settings/SettingsStore'
import { getAppearance } from '@main/theme/appearanceService'
import { publicAppearance } from '@main/theme/quickThemeProtocol'
import { consumeCardGesture, issueCardGrant, resolveCardGrant, revokeCardGrants } from './trayCardProtocol'
import { logWarn, writeLog } from '@main/logs/logService'

/** 唤起插件与等待回传分别计时；超时只影响这一张卡片。 */
const ACTIVATION_TIMEOUT_MS = 15_000
const QUERY_TIMEOUT_MS = 2500
const GRANT_BATCH_SIZE = 4
/** 单张卡片一次回传的上限，与 Quick 搜索源回传一致。 */
const MAX_DATA_BYTES = 256 * 1024
/** 每张卡片上次上报的高度；键 = 插件 id + 卡片 id。只在内存里，重启后回到占位高度。 */
const rememberedHeights = new Map<string, number>()

/** 窗口层提供的能力：显示/收起面板、把事件送进面板渲染页、卡片高度变化后重算窗口。 */
export interface TrayPanelPort {
  open(pluginId: string, code: string, cardId: string, current: () => boolean): Promise<void>
  hide(reason?: 'escape' | 'explicit'): void
  send(event: TrayPanelEvent): void
  /** 面板内容总高变了（卡片上报高度或清单变化），窗口层据此重算并保持贴着图标。 */
  resize(): void
}

/** 一张当前可显示的卡片：声明、来源与本次会话的授权句柄。 */
interface LiveCard {
  pluginId: string
  data: TrayCardContribution
  /** 宿主发放的不透明句柄，面板会话内有效；渲染页只能用它指代卡片。 */
  handle: string
  grantKey: string
  url: string
  /** 每次打开只计第一份数据，持续采样不重复写性能日志。 */
  openedAt?: number
  /** 卡片页面和插件并行准备。每张卡片只保留本次打开中尚未交付的一份结果。 */
  connectedAt?: number
  firstReply?: CardReply
  activation?: AbortController
  refreshTimer?: ReturnType<typeof setTimeout>
}

let port: TrayPanelPort | null = null
let revision = 0
let preparation = 0
let session: LiveCard[] = []
const handles = new Map<string, LiveCard>()

/** 按语言取文案；没有对应语言时回退到默认文案。 */
export function trayText(defaultText: string, localized: Record<string, string> | undefined): string {
  const locale = settingsStore.getLocale()
  return localized?.[locale] ?? localized?.[locale.split('-')[0]] ?? defaultText
}

/** 插件是否仍可提供托盘内容：已安装、已启用，且清单里还有这条声明。 */
function declaredCard(pluginId: string, cardId: string): TrayCardContribution | null {
  const plugin = pluginRegistry.get(pluginId)
  const declared = pluginRegistry.getManifest(pluginId)?.contributes?.trayCards?.filter(card => card.id === cardId).at(-1)
  return plugin?.installed && pluginRegistry.isEnabled(pluginId) && declared ? declared : null
}

/** 兼容旧的插件内排序。全局排序只覆盖已排过的卡片，新声明的卡片依次追加。 */
function orderedCards(switches = settingsStore.getTraySwitches()) {
  const byPlugin = new Map<string, TrayCardContribution[]>()
  for (const row of listTrayCardContributions()) {
    const declared = declaredCard(row.source, row.id)
    if (!declared) continue
    byPlugin.set(row.source, [...(byPlugin.get(row.source) ?? []), declared])
  }
  const positions = new Map(settingsStore.getTrayCardOrder().map((id, index) => [id, index]))
  const cards = [...byPlugin].flatMap(([pluginId, declared]) =>
    orderTrayCards(switches, pluginId, declared).map(data => ({ pluginId, data, key: trayCardKey(pluginId, data.id) })))
  // 只合并从未排过序的新卡片。拖动保存过的位置优先，允许用户主动拆开一对卡片。
  const sorted: typeof cards = []
  let pendingHalf = -1
  for (const card of cards) {
    if (positions.has(card.key) || card.data.width !== 'half') sorted.push(card)
    else if (pendingHalf < 0) pendingHalf = sorted.push(card) - 1
    else { sorted.splice(pendingHalf + 1, 0, card); pendingHalf = -1 }
  }
  return sorted.sort((a, b) => (positions.get(a.key) ?? positions.size) - (positions.get(b.key) ?? positions.size))
}

/** 当前可显示的卡片；同时发放本次会话的授权。 */
async function readLiveCards(current: () => boolean, openedAt: number): Promise<LiveCard[]> {
  const switches = settingsStore.getTraySwitches()
  const ordered = orderedCards(switches).filter(({ pluginId, data }) => isTrayItemEnabled(switches, pluginId, data.id))
  const previous = new Map(session.map(card => [card.grantKey, card]))
  const cards: LiveCard[] = []
  // 同一批入口并行读盘，结果按设置顺序提交。未变更的卡片保留句柄和已挂载的页面。
  for (let start = 0; start < ordered.length && current(); start += GRANT_BATCH_SIZE) {
    const batch = ordered.slice(start, start + GRANT_BATCH_SIZE)
    const grants = await Promise.all(batch.map(({ pluginId, data }) => issueCardGrant(pluginId, data.id, current)))
    for (const [index, grant] of grants.entries()) {
      if (!grant) continue
      const { pluginId, data } = batch[index]
      const old = previous.get(grant.key)
      if (old && isDeepStrictEqual(old.data, data)) cards.push(old)
      else cards.push({ pluginId, data, handle: randomBytes(8).toString('hex'), grantKey: grant.key, url: grant.url, openedAt })
    }
  }
  // 读盘期间可能发生拖拽；保留新取得的授权，提交时再看当前的显示顺序。
  const positions = new Map(settingsStore.getTrayCardOrder().map((key, index) => [key, index]))
  const rank = (card: LiveCard) => positions.get(trayCardKey(card.pluginId, card.data.id)) ?? positions.size
  return cards.sort((a, b) => rank(a) - rank(b))
}

/** 是否有卡片可显示；决定左键单击是弹面板还是恢复主窗。 */
export function hasTrayCards(): boolean {
  const switches = settingsStore.getTraySwitches()
  return listTrayCardContributions().some(row => {
    const declared = declaredCard(row.source, row.id)
    return !!declared && isTrayItemEnabled(switches, row.source, declared.id)
  })
}

/** 插件启用的卡片和菜单在应用运行期间始终需要托盘入口。 */
export function hasTrayContributions(): boolean {
  return hasTrayCards() || readTrayMenuGroups().length > 0
}

/** 右键菜单里的插件分组：每个插件一组，组内按清单顺序。点击时再调一次重新核对。 */
export function readTrayMenuGroups(): Array<{ pluginId: string; pluginName: string; items: TrayMenuContribution[] }> {
  const switches = settingsStore.getTraySwitches()
  const groups: Array<{ pluginId: string; pluginName: string; items: TrayMenuContribution[] }> = []
  for (const row of listTrayMenuContributions()) {
    const manifest = pluginRegistry.getManifest(row.source)
    const plugin = pluginRegistry.get(row.source)
    // 以当前清单为准：升级后清单里已经删掉的项不再出现。
    if (!plugin?.installed || !pluginRegistry.isEnabled(row.source) || !manifest?.contributes?.trayMenu?.some(item => item.id === row.id)) continue
    if (!isTrayItemEnabled(switches, row.source, TRAY_MENU_ITEM_KEY)) continue
    let group = groups.find(entry => entry.pluginId === row.source)
    if (!group) groups.push(group = { pluginId: row.source, pluginName: manifest.name, items: [] })
    if (!group.items.some(item => item.id === row.id)) group.items.push(row.data)
  }
  // 注册表按 id 排序存放；同一插件内改按清单声明的顺序。
  for (const group of groups) {
    const order = pluginRegistry.getManifest(group.pluginId)?.contributes?.trayMenu ?? []
    group.items.sort((a, b) => order.findIndex(item => item.id === a.id) - order.findIndex(item => item.id === b.id))
  }
  return groups
}

/** 面板复用宿主背景，隔离卡片只拿安全颜色和字体栈，不下发媒体和字体地址。 */
export function trayPanelAppearance(appearance = getAppearance()): TrayPanelAppearance {
  const { mode, tokens, fonts, components } = publicAppearance(appearance)
  return {
    appearance,
    cardTheme: {
      mode,
      tokens: {
        ...tokens,
        '--font-body': fonts.body,
        '--font-heading': fonts.heading || fonts.body,
        '--font-mono': fonts.mono,
        '--font-scale': String(fonts.scale),
        '--appearance-card-radius': `${components.cardRadius}px`
      }
    }
  }
}

/** 面板渲染页读取当前状态。 */
export function readTrayPanelState(): TrayPanelState {
  return {
    revision,
    locale: settingsStore.getLocale(),
    cards: session.map((card): TrayPanelCard => ({
      handle: card.handle,
      title: trayText(card.data.title, card.data.titles),
      url: card.url,
      width: card.data.width,
      height: rememberedHeights.get(`${card.pluginId}:${card.data.id}`) ?? TRAY_CARD_PLACEHOLDER_HEIGHT
    })),
    ...trayPanelAppearance()
  }
}

/** 两张短卡共享一行时取较高值。窗口层按点击屏幕的实际宽度计算行数。 */
export function trayPanelContentHeight(panelWidth: number): number {
  const cards = session.map(card => ({
    width: card.data.width,
    height: rememberedHeights.get(trayCardKey(card.pluginId, card.data.id)) ?? TRAY_CARD_PLACEHOLDER_HEIGHT
  }))
  const rows = trayCardRows(cards, panelWidth)
  return rows.reduce((sum, row) => sum + Math.max(...row.map(card => card.height)), 0)
    + Math.max(0, rows.length - 1) * TRAY_CARD_GAP
}

export function canSortTrayCards(): boolean { return session.length > 1 }

function lookupCard(handle: unknown): LiveCard | null {
  return typeof handle === 'string' ? handles.get(handle) ?? null : null
}

interface PendingQuery {
  pluginId: string
  scope: NonNullable<ReturnType<typeof getRuntimeScope>>
  finish(data?: unknown): void
}
interface CardReply {
  reqId: string
  data: unknown
  scope: ReturnType<typeof getRuntimeScope>
  startedAt: number
  activatedAt?: number
  returnedAt: number
}
const pending = new Map<string, PendingQuery>()

/** 只接收当前插件运行代次的回传。跳过或超限用 undefined 标记，null 仍是合法的空数据。 */
export function resolveTrayCardQuery(pluginId: string, reqId: string, data: unknown): boolean {
  const hit = pending.get(reqId)
  if (!hit || hit.pluginId !== pluginId || !hit.scope.isCurrent() || hit.scope.signal.aborted) return false
  let accepted = false
  try { accepted = data !== undefined && Buffer.byteLength(JSON.stringify(data)) <= MAX_DATA_BYTES } catch { /* 无法序列化 */ }
  hit.finish(accepted ? data : undefined)
  return accepted
}

/** 订阅好返回通道再发请求。面板收起、插件退役或计时结束都回收同一份等待记录。 */
async function readCardData(card: LiveCard, reqId: string, signal: AbortSignal, scope: CardReply['scope']): Promise<unknown> {
  const { pluginHost } = await import('@main/plugin/PluginHost')
  if (signal.aborted || !scope?.isCurrent() || scope.isClosing || scope.signal.aborted || !pluginHost.getWebContents(card.pluginId)) return
  const release = acquireNonInteractive(scope, 'tray-card')
  try {
    return await new Promise<unknown>(resolve => {
      const finish = (value?: unknown): void => {
        pending.delete(reqId)
        clearTimeout(timer)
        scope.signal.removeEventListener('abort', abort)
        signal.removeEventListener('abort', abort)
        resolve(value)
      }
      const abort = (): void => finish()
      const timer = setTimeout(abort, QUERY_TIMEOUT_MS)
      timer.unref?.()
      scope.signal.addEventListener('abort', abort, { once: true })
      signal.addEventListener('abort', abort, { once: true })
      pending.set(reqId, { pluginId: card.pluginId, scope, finish })
      pluginHost.sendEvent(card.pluginId, { type: 'tray-card-query', reqId, cardId: card.data.id })
    })
  } finally { release() }
}

/** 从命令唤起一直到卡片回传都持有活动，避免后台插件在两步之间被回收。 */
async function queryCardContent(card: LiveCard): Promise<void> {
  const current = () => handles.get(card.handle) === card && !!resolveCardGrant(card.grantKey)
  if (!current()) return
  const reqId = randomBytes(12).toString('hex')
  const release = acquirePluginActivity(card.pluginId, `tray:${reqId}`, 'Tray card query')
  const controller = new AbortController()
  card.activation = controller
  const timer = setTimeout(() => controller.abort(), ACTIVATION_TIMEOUT_MS)
  timer.unref?.()
  const startedAt = performance.now()
  let activatedAt: number | undefined
  let scope: CardReply['scope']
  let data: unknown
  try {
    // 每次刷新都走同一个命令准备阶段，允许插件在收到短时查询前取得最新的整份数据。
    const { invokePluginActivation, commandOutcome } = await import('@main/launcher/pluginActivation')
    const outcome = commandOutcome(await invokePluginActivation(card.pluginId, 'command', {
      code: card.data.code, reason: 'launcher', signal: controller.signal, guard: current
    }))
    clearTimeout(timer)
    if (outcome.type !== 'done') throw new Error('Tray card activation must finish without presenting a view')
    activatedAt = performance.now()
    scope = getRuntimeScope(card.pluginId)
    if (current()) data = await readCardData(card, reqId, controller.signal, scope)
  } catch (error) {
    if (current()) logWarn('tray', `card query ${card.pluginId}/${card.data.id}: ${String(error)}`)
  } finally {
    clearTimeout(timer)
    release()
  }
  if (!current()) return
  if (scope && (!scope.isCurrent() || scope.signal.aborted || scope.isClosing)) data = undefined
  const reply = { reqId, data, scope, startedAt, activatedAt, returnedAt: performance.now() }
  if (card.connectedAt !== undefined) return deliverReply(card, reply)
  // 卡片文件损坏或脚本挂起时也按期释放回传内容，避免等待用户手动收起面板。
  card.firstReply = reply
  card.refreshTimer = setTimeout(() => {
    card.firstReply = undefined
    card.refreshTimer = undefined
  }, QUERY_TIMEOUT_MS)
  card.refreshTimer.unref?.()
}

/** 子框完成握手才向它交付内容，刷新计时也从此刻开始。 */
function deliverReply(card: LiveCard, reply: CardReply): void {
  const { reqId, data, startedAt, activatedAt, returnedAt } = reply
  port?.send({ type: 'card-data', handle: card.handle, reqId, data: data ?? null, failed: data === undefined })
  if (card.openedAt !== undefined) {
    const openedAt = card.openedAt
    const now = performance.now()
    const timeline = [
      '等待查询 ' + Math.round(startedAt - openedAt),
      '激活 ' + Math.round((activatedAt ?? returnedAt) - startedAt),
      '取数 ' + Math.round(returnedAt - (activatedAt ?? returnedAt)),
      '页面握手距打开 ' + Math.round((card.connectedAt ?? now) - openedAt)
    ]
    writeLog({ kind: 'performance', source: 'tray-card', level: data === undefined ? 'warn' : 'info', pluginId: card.pluginId,
      message: `卡片 ${card.data.id} ${data === undefined ? '取数失败' : '数据就绪'} ${Math.round(now - openedAt)} 毫秒，${timeline.join(' 毫秒，')} 毫秒` })
    card.openedAt = undefined
  }
  // 上次查询完成后再开始计时，慢采样不堆积。失败需由用户重试，收起面板时撤销计时器。
  const interval = card.data.refreshIntervalMs
  if (data === undefined || !interval || interval < 3000 || interval > 60000) return
  card.refreshTimer = setTimeout(() => {
    card.refreshTimer = undefined
    if (handles.get(card.handle) !== card || !resolveCardGrant(card.grantKey)) return
    waiting.add(card)
    startReadyQueries()
  }, interval)
  card.refreshTimer.unref?.()
}

/** 激活器同一插件只接收一个请求，全部插件最多并行四个。 */
const waiting = new Set<LiveCard>()
const queryingPlugins = new Set<string>()

/** 只在用户呼出并显示面板后启动。卡片的脚本和样式加载期间，插件可以准备首份数据。 */
export function startTrayPanelQueries(): void {
  for (const card of session) {
    if (card.connectedAt === undefined && !card.activation && !card.firstReply) waiting.add(card)
  }
  startReadyQueries()
}

function startReadyQueries(): void {
  for (const card of waiting) {
    if (queryingPlugins.size >= 4) break
    if (queryingPlugins.has(card.pluginId)) continue
    waiting.delete(card)
    queryingPlugins.add(card.pluginId)
    void queryCardContent(card).catch(error => logWarn('tray', `query failed: ${String(error)}`)).finally(() => {
      card.activation = undefined
      queryingPlugins.delete(card.pluginId)
      startReadyQueries()
    })
  }
}

/** 只清理已经退出面板的卡片，连同计时器和绑定的实例监听一起释放。 */
function replaceSession(cards: LiveCard[]): void {
  handles.clear()
  for (const card of cards) handles.set(card.handle, card)
  for (const previous of session) {
    if (handles.has(previous.handle)) continue
    if (previous.openedAt !== undefined && performance.now() - previous.openedAt > 500) {
      const stage = previous.connectedAt === undefined ? '等待卡片页面握手' : '等待插件数据'
      writeLog({ kind: 'performance', source: 'tray-card-cancel', level: 'info', pluginId: previous.pluginId,
        message: '收起时仍在' + stage + '，已等待 ' + Math.round(performance.now() - previous.openedAt) + ' 毫秒' })
    }
    waiting.delete(previous)
    previous.firstReply = undefined
    clearTimeout(previous.refreshTimer)
    previous.activation?.abort()
  }
  session = cards
  revokeCardGrants(new Set(cards.map(card => card.grantKey)))
  revision++
}

/** 收起或重新准备后，前一次读盘不能复活旧会话。 */
export async function prepareTrayPanel(openedAt = performance.now()): Promise<boolean | null> {
  const generation = ++preparation
  const cards = await readLiveCards(() => generation === preparation, openedAt)
  if (generation !== preparation) return null
  replaceSession(cards)
  return cards.length > 0
}

/** 面板收起：撤销全部授权，旧句柄不能再请求任何东西。 */
export function releaseTrayPanel(): void {
  preparation++
  replaceSession([])
}

/** 处理面板渲染页的请求。来源已由受限表面校验；这里按句柄找卡片，再核对声明与运行代次。 */
export async function handleTrayPanelRequest(raw: unknown): Promise<TrayPanelResult> {
  const request = raw as TrayPanelRequest
  if (!request || typeof request !== 'object' || request.type === 'panel-ready') return { ok: false, error: 'invalid' }
  if (request.type === 'dismiss') { port?.hide('explicit'); return { ok: true } }
  const card = lookupCard(request.handle)
  if (!card || !resolveCardGrant(card.grantKey)) return { ok: false, error: 'stale' }
  if (request.type === 'card-move') return moveCard(card, request)
  if (request.type === 'card-height') {
    const height = clampTrayCardHeight(request.height)
    if (height === null) return { ok: false, error: 'invalid' }
    const key = `${card.pluginId}:${card.data.id}`
    if (height !== rememberedHeights.get(key)) {
      rememberedHeights.set(key, height)
      // 面板总高由宿主按「各卡片高度 + 间距 + 留白」算出，不信任渲染页自报的总高度。
      port?.resize()
    }
    return { ok: true }
  }
  // 先收到握手时等待在途查询。返回早于握手时，只接收本次会话、同代插件的短时结果。
  if (request.type === 'card-ready') {
    card.connectedAt = performance.now()
    const reply = card.firstReply
    if (reply) {
      card.firstReply = undefined
      clearTimeout(card.refreshTimer)
      card.refreshTimer = undefined
      if (performance.now() - reply.returnedAt < QUERY_TIMEOUT_MS && reply.scope === getRuntimeScope(card.pluginId)
        && (!reply.scope || reply.scope.isCurrent() && !reply.scope.isClosing && !reply.scope.signal.aborted)) {
        deliverReply(card, reply)
        return { ok: true }
      }
    }
    if (!card.activation && !card.refreshTimer) waiting.add(card)
    startReadyQueries()
    return { ok: true }
  }
  if (request.type === 'card-open') return openFromCard(card, request.code)
  return { ok: false, error: 'invalid' }
}

/** 卡片请求打开插件主界面：功能码必须是该插件声明过的命令功能，收起面板后打开。 */
async function openFromCard(card: LiveCard, code = card.data.code): Promise<TrayPanelResult> {
  if (!port || !consumeCardGesture(card.grantKey)) return { ok: false, error: 'interaction-required' }
  const declared = pluginRegistry.getManifest(card.pluginId)?.features?.find(feature => feature.code === code)
  if (!code || declared?.widget === true || declared?.activation?.type !== 'command') {
    logWarn('tray', `card open rejected: undeclared code from ${card.pluginId}`)
    return { ok: false, error: 'invalid code' }
  }
  const runtime = getRuntimeScope(card.pluginId)
  const build = pluginRegistry.getBuildRevision(card.pluginId)
  // 点击到打开之间插件可能被停用、升级或换代，提交前再核对一次。
  const current = (): boolean => pluginRegistry.isEnabled(card.pluginId) && pluginRegistry.getBuildRevision(card.pluginId) === build
    && (!runtime || runtime.isCurrent() && getRuntimeScope(card.pluginId) === runtime)
  if (!current()) return { ok: false, error: 'stale' }
  port.hide('explicit')
  await port.open(card.pluginId, code, card.data.id, current)
  return { ok: true }
}

/** 设置页读取：每个注册了托盘内容的插件一行。 */
export function readTrayContributions(): TrayContributionEntry[] {
  const switches = settingsStore.getTraySwitches()
  const entries = new Map<string, TrayContributionEntry>()
  const ensure = (pluginId: string): TrayContributionEntry => {
    let entry = entries.get(pluginId)
    if (!entry) entries.set(pluginId, entry = {
      pluginId, pluginName: pluginRegistry.getManifest(pluginId)?.name ?? pluginId,
      hasMenu: false, hasCards: false, disabled: [], cardOrder: [], cardTitles: []
    })
    return entry
  }
  for (const row of listTrayMenuContributions()) {
    if (pluginRegistry.getManifest(row.source)?.contributes?.trayMenu?.some(item => item.id === row.id)) ensure(row.source).hasMenu = true
  }
  for (const { pluginId, data } of orderedCards(switches)) {
    ensure(pluginId).cardTitles.push({ id: data.id, title: trayText(data.title, data.titles) })
  }
  const out: TrayContributionEntry[] = []
  for (const [pluginId, entry] of entries) {
    entry.hasCards = entry.cardTitles.length > 0
    const state = switches[pluginId]
    entry.disabled = [
      ...(state?.disabled ? ['plugin'] : []),
      ...(state?.disabledItems ?? []).filter(id => id === TRAY_MENU_ITEM_KEY || entry.cardTitles.some(card => card.id === id))
    ]
    entry.cardOrder = entry.cardTitles.map(card => card.id)
    out.push(entry)
  }
  return out
}

/** 设置页写入开关。target 为 'plugin'、'menu' 或卡片 id。 */
export async function writeTraySwitch(pluginId: string, target: string, disabled: boolean): Promise<void> {
  const current = settingsStore.getTraySwitches()[pluginId]
  const next = { disabled: current?.disabled === true, disabledItems: [...(current?.disabledItems ?? [])], cardOrder: current?.cardOrder }
  if (target === 'plugin') next.disabled = disabled === true
  else {
    const key = target === 'menu' ? TRAY_MENU_ITEM_KEY : target
    if (target !== 'menu' && !declaredCard(pluginId, key)) throw new Error('未知的托盘卡片')
    next.disabledItems = disabled ? Array.from(new Set([...next.disabledItems, key])) : next.disabledItems.filter(id => id !== key)
  }
  await settingsStore.setTraySwitch(pluginId, next)
  changed?.()
}

/** 只改当前可见集合的相对位置，不让已隐藏或其他插件的卡片丢失原有位置。 */
function saveOrder(keys: string[]): void {
  const all = orderedCards().map(card => card.key)
  const declared = new Set(all)
  if (!keys.every(key => declared.has(key))) throw new Error('托盘卡片已变动')
  settingsStore.commitTrayCardOrder(mergeTrayOrder(all, keys))
}

function moveCard(card: LiveCard, request: Extract<TrayPanelRequest, { type: 'card-move' }>): TrayPanelResult {
  const from = session.indexOf(card), to = request.to
  if (request.revision !== revision || from < 0 || session.some(item => !resolveCardGrant(item.grantKey))) return { ok: false, error: 'stale' }
  if (!Number.isSafeInteger(to) || to < 0 || to >= session.length) return { ok: false, error: 'invalid' }
  if (from === to) return { ok: true }
  const next = [...session]
  next.splice(from, 1)
  next.splice(to, 0, card)
  try { saveOrder(next.map(item => trayCardKey(item.pluginId, item.data.id))) }
  catch { return { ok: false, error: 'save failed' } }
  // 原位发布，同一批卡片不重建授权。正在读盘的清单在提交时也会重新取最新顺序。
  session = next
  revision++
  port?.resize()
  port?.send({ type: 'state', state: readTrayPanelState() })
  changed?.('order')
  return { ok: true }
}

/** 设置页写入卡片排序；必须恰好覆盖该插件声明的全部卡片。 */
export async function writeTrayCardOrder(pluginId: string, cardIds: string[]): Promise<void> {
  const declared = (pluginRegistry.getManifest(pluginId)?.contributes?.trayCards ?? []).map(card => card.id)
  if (!declared.length || cardIds.length !== declared.length || declared.some(id => !cardIds.includes(id))) throw new Error('卡片排序必须包含全部卡片')
  saveOrder(cardIds.map(id => trayCardKey(pluginId, id)))
  changed?.()
}

let changed: ((change?: 'order') => void) | null = null

/** 窗口层启动时调用一次：接入面板端口，并登记「设置变更后要做什么」。 */
export function bindTrayPanel(next: TrayPanelPort, onChange: (change?: 'order') => void): void {
  port = next
  changed = onChange
}
