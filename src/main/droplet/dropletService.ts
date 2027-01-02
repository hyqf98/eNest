/**
 * 水滴屏的服务层：持有消息队列与进行中的活动，校验配额，把状态送给渲染页。
 *
 * 活动挂在插件的运行实例上：实例退役（关窗口、休眠、崩溃、卸载）时它的活动和未显示的消息一起消失，
 * 不会留下永远不结束的假活动。消息与活动只放内存，宿主退出即清。
 *
 * 渲染页只拿到宿主发放的不透明句柄，点击时由这里按句柄反查所属插件与功能码；页面不能自报插件身份。
 * 本模块不持有原生窗口，经 DropletPort 与窗口层通信。
 */
import { randomBytes } from 'node:crypto'
import type { DropletActivityItem, DropletDemoScene, DropletEvent, DropletLevel, DropletMessageItem, DropletRequest, DropletState } from '@shared/types/droplet'
import { NOTIFICATION_BODY_LIMIT, NOTIFICATION_QUEUE_LIMIT, NOTIFICATION_TITLE_LIMIT, normalizeNotification, pluginErrorText, systemNotificationText } from '@shared/notifications/notification'
import { getRuntimeScope, type PluginRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { settingsStore } from '@main/settings/SettingsStore'
import { getAppearance } from '@main/theme/appearanceService'
import { getCatalogPluginIcon } from '@main/launcher/catalogIcons'
import { logWarn, writeLog } from '@main/logs/logService'
import { dropletDemo, type DemoActivity } from './dropletDemo'

/** 每插件的消息限流窗口与条数，与应用内通知一致。 */
const RATE_WINDOW_MS = 10_000
const RATE_LIMIT = 10
/** 每插件与全局的同时进行活动数。 */
const MAX_PLUGIN_ACTIVITIES = 3
const MAX_ACTIVITIES = 12
/** 一条消息的停留时间；长正文改为常驻，留给用户读完再关。 */
const MESSAGE_STAY_MS = 6000
const LONG_BODY = 500
const LEVELS: readonly DropletLevel[] = ['info', 'success', 'warn', 'error']

/** 窗口层提供的能力：让水滴出现、把状态送进渲染页、按渲染页量出的尺寸调整命中区域。 */
export interface DropletPort {
  isVisible(): boolean
  present(preview: boolean): Promise<boolean>
  hide(): void
  send(event: DropletEvent): void
  /** 渲染页量出了展开内容的尺寸；窗口层据此换算命中区域。 */
  measure(measured: unknown): void
}

/**
 * 打开插件的回调，由接入模块注入 PluginHost 的实现。
 * 服务层不直接引入 PluginHost：它是被静态引入的核心模块，这里再动态引入会让打包工具
 * 把服务层连同处理器一起划进按需加载的代码块，启动时就注册不到。
 */
export type DropletOpenPlugin = (pluginId: string, code: string, still: () => boolean) => Promise<unknown>
let openPlugin: DropletOpenPlugin | null = null
export function setDropletOpenPlugin(next: DropletOpenPlugin | null): void { openPlugin = next }

/** 插件条目绑定到具体运行实例。演示条目没有插件归属，只能在当前水滴内操作。 */
interface Owner { pluginId: string; scope: PluginRuntimeScope; pluginName: string }
interface Message extends DropletMessageItem { owner: Owner | null; code: string | null }
interface Activity extends DropletActivityItem { owner: Owner | null; code: string | null; release: () => void }
interface Entry { message?: Message; activity?: Activity }

let port: DropletPort | null = null
let revision = 0
let sequence = 0
const messages: Message[] = []
const activities: Activity[] = []
const handles = new Map<string, Entry>()
const rates = new WeakMap<PluginRuntimeScope, number[]>()
const iconCache = new Map<string, Promise<string | undefined>>()
let stayTimer: ReturnType<typeof setTimeout> | null = null
let progressTimer: ReturnType<typeof setTimeout> | undefined
const changedActivities = new Set<Activity>()

export function setDropletPort(next: DropletPort | null): void { port = next }
export function isDropletEnabled(): boolean { return settingsStore.isDropletEnabled() }
export function hasDropletContent(): boolean { return messageShown || activities.length > 0 }

function buildState(): DropletState {
  return {
    revision,
    settlingHandle,
    // 只把正在显示的队首给渲染页；收回期间不给，其余在宿主排队。
    messages: messageShown && messages.length ? [publicMessage(messages[0])] : [],
    activities: activities.map(publicActivity),
    // 面板展开：有进行中的活动，或有消息正在显示。
    expanded: hasDropletContent(),
    appearance: getAppearance(),
    locale: settingsStore.getLocale()
  }
}
function publicMessage({ owner: _owner, code: _code, ...item }: Message): DropletMessageItem { return item }
function publicActivity({ owner: _owner, code: _code, release: _release, ...item }: Activity): DropletActivityItem { return item }

function cancelProgress(): void {
  if (progressTimer) clearTimeout(progressTimer)
  progressTimer = undefined
  changedActivities.clear()
}

/** 下载可逐块报告进度。合并约 1/30 秒内同一活动的更新，完整快照和结束事件优先。 */
function queueProgress(activity: Activity): void {
  changedActivities.add(activity)
  if (progressTimer) return
  progressTimer = setTimeout(() => {
    const changes = Array.from(changedActivities, ({ handle, title, progress }) => ({ handle, title, progress }))
    cancelProgress()
    if (isDropletEnabled()) port?.send({ type: 'progress', revision: ++revision, changes })
  }, 1000 / 30)
  progressTimer.unref()
}

let wasExpanded = false

/** 没有内容时只给正在显示的窗口发退场状态。首次展示完成后才开始计算消息停留时间。 */
async function publish(preview = false): Promise<boolean> {
  cancelProgress()
  if (!port || !isDropletEnabled()) return false
  const active = hasDropletContent()
  if (!active && !settlingHandle) {
    if (!wasExpanded) return false
    // 最后一项活动直接结束、插件退役时也要等形变结束。
    beginSettling(`activity:${revision}`)
  }
  wasExpanded = active
  revision++
  try {
    port.send({ type: 'state', state: buildState() })
    if (!active) return !!settlingHandle
    const head = messageShown ? messages[0] : undefined
    const shown = await port.present(preview)
    if (shown && head && messageShown && messages[0] === head && !stayTimer) scheduleStay()
    return shown
  } catch (error) {
    logWarn('droplet', `state publish failed: ${String(error)}`)
    return false
  }
}

/** 窗口恢复、外观与语言变化都占用一个版本，旧的异步快照不得覆盖新状态。 */
export function refreshDropletState(): void { void publish() }

// ── 校验 ──

function text(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string') throw new Error(`droplet ${name} must be a string`)
  if (value.length > max) throw new Error(`droplet ${name} too long`)
  return value.trim()
}
function progressOf(value: unknown): number | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) throw new Error('droplet progress must be a number between 0 and 1')
  return value
}
function objectOf(raw: unknown, what: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`invalid droplet ${what}`)
  return raw as Record<string, unknown>
}
/** 功能码必须是本插件声明过的非组件命令功能，与托盘卡片同一条规则。 */
function declaredCode(pluginId: string, value: unknown): string | null {
  if (value === undefined) return null
  const code = text(value, 'code', 80)
  const feature = pluginRegistry.getManifest(pluginId)?.features?.find(item => item.code === code)
  if (!code || !feature || feature.widget === true || feature.activation?.type !== 'command') throw new Error('droplet code is not a declared command feature')
  return code
}
function ownerOf(pluginId: string): Owner {
  const scope = getRuntimeScope(pluginId)
  if (!scope || !scope.isCurrent() || scope.signal.aborted || scope.isClosing) throw new Error('droplet owner is not running')
  return { pluginId, scope, pluginName: pluginRegistry.getManifest(pluginId)?.name ?? pluginId }
}
function current(owner: Owner): boolean {
  return owner.scope.isCurrent() && !owner.scope.isClosing && !owner.scope.signal.aborted && pluginRegistry.isEnabled(owner.pluginId)
}

// ── 图标 ──

/**
 * 只支持「用插件自己的清单图标」：宿主读成 data URL 后挂到条目上，调用方不能指定包内路径。
 * 图标读取是异步的，读到后补发一次状态，已显示的条目会带上图标。
 */
function attachIcon(pluginId: string, item: Message | Activity): void {
  const buildRevision = pluginRegistry.getBuildRevision(pluginId)
  const key = `${pluginId}\0${buildRevision}`
  let pending = iconCache.get(key)
  if (!pending) {
    // 仅合并在途读取，已完成的图标由目录缓存持有；读取失败后也能重试。
    pending = getCatalogPluginIcon(pluginId).finally(() => {
      if (iconCache.get(key) === pending) iconCache.delete(key)
    })
    iconCache.set(key, pending)
  }
  void pending.then(icon => {
    // 插件在读取期间升级或停用，或者条目已经不在屏幕上，就不补发。
    if (!icon || pluginRegistry.getBuildRevision(pluginId) !== buildRevision) return
    const entry = handles.get(item.handle)
    if (entry?.message !== item && entry?.activity !== item) return
    item.icon = icon
    if (entry.activity || (messageShown && messages[0] === item)) publish()
  }).catch(() => undefined)
}

// ── 消息队列 ──

function checkRate(scope: PluginRuntimeScope): void {
  const now = Date.now()
  const recent = (rates.get(scope) ?? []).filter(time => now - time < RATE_WINDOW_MS)
  if (recent.length >= RATE_LIMIT) throw new Error('droplet rate limit: 10 per 10 seconds')
  recent.push(now); rates.set(scope, recent)
}
function checkQueue(): void {
  if (messages.length >= NOTIFICATION_QUEUE_LIMIT) throw new Error('droplet queue limit reached')
}
function pushMessage(owner: Owner | null, title: string, body: string, level: DropletLevel, code: string | null, withIcon: boolean): Message {
  const message: Message = { id: `dm${++sequence}`, handle: randomBytes(8).toString('hex'), pluginName: owner?.pluginName ?? 'eNest', title, body, level,
    durationMs: body.length > LONG_BODY ? 0 : MESSAGE_STAY_MS, actionable: code !== null, createdAt: Date.now(), owner, code }
  handles.set(message.handle, { message })
  messages.push(message)
  if (withIcon && owner) attachIcon(owner.pluginId, message)
  return message
}
function removeMessage(message: Message): void {
  handles.delete(message.handle)
  const index = messages.indexOf(message)
  if (index >= 0) messages.splice(index, 1)
}
/** 队首消息的停留计时；只在正在显示且非常驻时计时。 */
function scheduleStay(): void {
  if (stayTimer) clearTimeout(stayTimer)
  stayTimer = null
  const head = messageShown ? messages[0] : undefined
  if (!head || head.durationMs === 0) return
  stayTimer = setTimeout(() => { stayTimer = null; collapse() }, head.durationMs)
  stayTimer.unref?.()
}

// ── 插件调用 ──

export function dropletNotify(pluginId: string, raw: unknown): string {
  if (!isDropletEnabled()) throw new Error('droplet is disabled')
  const owner = ownerOf(pluginId)
  const input = objectOf(raw, 'message')
  const title = text(input.title, 'title', NOTIFICATION_TITLE_LIMIT)
  const body = input.body === undefined ? '' : text(input.body, 'body', NOTIFICATION_BODY_LIMIT)
  if (!title && !body) throw new Error('droplet message required')
  const level = input.level === undefined ? 'info' : input.level
  if (!LEVELS.includes(level as DropletLevel)) throw new Error('invalid droplet level')
  if (input.icon !== undefined && input.icon !== true) throw new Error('droplet icon only accepts true for the package icon')
  const code = declaredCode(pluginId, input.code)
  checkQueue()
  // 全部校验通过后才计入限流；被拒绝的调用不占额度。
  checkRate(owner.scope)
  const display = level === 'error' ? pluginErrorText(title, body, owner.pluginName) : { title, body }
  const message = pushMessage(owner, display.title, display.body, level as DropletLevel, code, input.icon === true)
  // 退场时只入队。若上次窗口加载失败，新消息也会唤起原队首，避免长消息一直堵住队列。
  if (showHead() || (messageShown && !port?.isVisible())) void publish()
  return message.id
}

/** 水滴屏是否开着；关着时 ui.toast 的行为完全不变。 */
export function dropletTakesOver(): boolean { return isDropletEnabled() }

/**
 * 把 ui.toast 的内容转送到水滴。通知载荷允许 message、type 等旧字段和富文本，这里统一成水滴的纯文本消息；
 * 转送后可点击收放。显式系统通知、限流或队列满时返回 false，由调用方走原通知渠道。
 */
export function dropletNotifyFromToast(pluginId: string, raw: unknown, source: string): boolean {
  let normalized: ReturnType<typeof normalizeNotification>
  try { normalized = normalizeNotification(raw) } catch { return false }
  if (normalized.channel === 'system') return false
  try {
    dropletNotify(pluginId, {
      // 没有标题时用插件名顶上，水滴上至少看得出是谁发的。
      title: normalized.title || source || 'eNest', body: systemNotificationText(normalized.body, normalized.format), level: normalized.level
    })
    return true
  } catch (error) {
    logWarn('droplet', `toast relay dropped for ${pluginId}: ${String(error)}`)
    return false
  }
}

export function dropletStartActivity(pluginId: string, raw: unknown): string {
  if (!isDropletEnabled()) throw new Error('droplet is disabled')
  const owner = ownerOf(pluginId)
  const input = objectOf(raw, 'activity')
  const title = text(input.title, 'title', NOTIFICATION_TITLE_LIMIT)
  if (!title) throw new Error('droplet activity title is required')
  if (input.icon !== undefined && input.icon !== true) throw new Error('droplet icon only accepts true for the package icon')
  const own = activities.filter(item => item.owner?.scope === owner.scope).length
  if (own >= MAX_PLUGIN_ACTIVITIES || activities.length >= MAX_ACTIVITIES) throw new Error('droplet activity quota exceeded')
  const progress = progressOf(input.progress)
  const code = declaredCode(pluginId, input.code)
  const id = `da${++sequence}`
  // 进行中的活动算作实例的活动，插件不会在活动未结束时被休眠。
  const activity: Activity = { id, handle: randomBytes(8).toString('hex'), pluginName: owner.pluginName, title, progress,
    actionable: code !== null, createdAt: Date.now(), owner, code, release: owner.scope.acquireActivity(`droplet:${id}`) }
  activities.push(activity)
  handles.set(activity.handle, { activity })
  if (input.icon === true) attachIcon(pluginId, activity)
  publish()
  return id
}
export function dropletUpdateActivity(pluginId: string, id: unknown, raw: unknown): boolean {
  const activity = findActivity(pluginId, id)
  if (!activity) return false
  const input = objectOf(raw, 'patch')
  const title = input.title === undefined ? activity.title : text(input.title, 'title', NOTIFICATION_TITLE_LIMIT)
  const progress = input.progress === undefined ? activity.progress : progressOf(input.progress)
  if (activity.title === title && activity.progress === progress) return true
  activity.title = title
  activity.progress = progress
  queueProgress(activity)
  return true
}
export function dropletEndActivity(pluginId: string, id: unknown, raw: unknown): boolean {
  const activity = findActivity(pluginId, id)
  if (!activity) return false
  // 先取结果再移除：结果校验失败时活动保持原状，调用方可以修正后重试。
  const result = raw === undefined ? undefined : objectOf(raw, 'result')
  const resultTitle = result ? text(result.title, 'title', NOTIFICATION_TITLE_LIMIT) : ''
  const { code, icon } = activity
  removeActivity(activity)
  const before = revision
  if (result && resultTitle) {
    // 完成消息走插件的正常限流与队列；被限流时活动照常结束，只是不留下这条消息。
    try { dropletNotify(pluginId, { title: resultTitle, body: '', level: 'success', ...(code ? { code } : {}), ...(icon ? { icon: true } : {}) }) }
    catch (error) { logWarn('droplet', `completion message dropped for ${pluginId}: ${String(error)}`) }
  }
  // 完成消息已带上移除后的活动清单，只有排队或未发出消息时才需要单独刷新。
  if (revision === before) publish()
  return true
}
function findActivity(pluginId: string, id: unknown): Activity | null {
  const owner = ownerOf(pluginId)
  if (typeof id !== 'string') return null
  // 只认本实例创建的活动；实例换代后旧活动已随之清掉。
  return activities.find(item => item.id === id && item.owner?.scope === owner.scope) ?? null
}
function removeActivity(activity: Activity): void {
  const index = activities.indexOf(activity)
  if (index >= 0) activities.splice(index, 1)
  handles.delete(activity.handle)
  // 水滴屏活动的存续时长与业务总耗时不同。仅记录长活动，标题、路径和输出留在插件内。
  const elapsed = Date.now() - activity.createdAt
  if (activity.owner && elapsed >= 500) {
    writeLog({ kind: 'performance', source: 'droplet', level: 'info', pluginId: activity.owner.pluginId,
      message: `水滴屏活动已结束，持续 ${elapsed} 毫秒` })
  }
  try { activity.release() } catch { /* 实例已退役时租约已随之失效 */ }
}
/** 实例退役：清掉它的活动与未显示的消息。由 pluginRuntimeResources 登记。 */
export function releasePluginDroplets(pluginId: string): void {
  const previousCount = activities.length
  for (const activity of [...activities]) if (activity.owner?.pluginId === pluginId) removeActivity(activity)
  const shown = messageShown ? messages[0] : undefined
  for (const message of [...messages]) if (message.owner?.pluginId === pluginId) removeMessage(message)
  // 正在显示的那条被清掉了：按「收回」处理，渲染页收回后由 settled 接着展开下一条（如果还有）。
  if (shown && !messages.includes(shown)) collapse(shown)
  else if (activities.length !== previousCount) publish()
}

/** 预览被替换或关闭时，同时撤销进度和完成计时。 */
const demoTimers = new Set<ReturnType<typeof setTimeout>>()

function pushDemoActivity(demo: DemoActivity): void {
  const activity: Activity = {
    id: `da${++sequence}`, handle: randomBytes(8).toString('hex'), pluginName: 'eNest', title: demo.title,
    progress: demo.indeterminate ? null : 0, actionable: false, createdAt: Date.now(), owner: null, code: null, release: () => {}
  }
  activities.push(activity)
  handles.set(activity.handle, { activity })
  const tick = () => {
    demoTimers.delete(timer)
    if (!activities.includes(activity)) return
    const elapsed = Date.now() - activity.createdAt
    if (elapsed < demo.durationMs) {
      if (!demo.indeterminate) {
        activity.progress = Math.max(0, elapsed / demo.durationMs)
        queueProgress(activity)
      }
      schedule(Math.min(200, demo.durationMs - elapsed))
      return
    }
    removeActivity(activity)
    if (demo.completion && messages.length < NOTIFICATION_QUEUE_LIMIT) {
      pushMessage(null, demo.completion, '', 'success', null, false).durationMs = 3000
      showHead()
    }
    publish()
  }
  let timer: ReturnType<typeof setTimeout>
  const schedule = (delay: number) => {
    timer = setTimeout(tick, delay)
    timer.unref()
    demoTimers.add(timer)
  }
  schedule(demo.indeterminate ? demo.durationMs : 200)
}

/** 点击播放只替换演示条目。先整组检查配额，避免失败时残留一半演示或移除插件消息。 */
export async function runDropletDemo(scene: unknown): Promise<boolean> {
  if (!isDropletEnabled() || typeof scene !== 'string') return false
  const demo = dropletDemo(scene as DropletDemoScene, settingsStore.getLocale())
  if (!demo || activities.filter(item => item.owner).length + demo.activities.length > MAX_ACTIVITIES
    || messages.filter(item => item.owner).length + demo.messages.length > NOTIFICATION_QUEUE_LIMIT) return false
  clearDemos()
  const shown = messageShown ? messages[0] : undefined
  for (const activity of [...activities]) if (!activity.owner) removeActivity(activity)
  for (const message of [...messages]) if (!message.owner) removeMessage(message)
  if (shown && !shown.owner) collapse(shown)
  for (const item of demo.messages) {
    pushMessage(null, item.title, item.body, item.level, null, false).durationMs = item.durationMs
  }
  for (const activity of demo.activities) pushDemoActivity(activity)
  showHead()
  return publish(true)
}

function clearDemos(): void {
  for (const timer of demoTimers) clearTimeout(timer)
  demoTimers.clear()
}

// ── 展开与收回 ──

/**
 * 展开态的状态机。面板是否展开由两件事决定：有活动（常驻展开），或有消息正在显示。
 * `messageShown` 表示队首消息正在显示；`settlingHandle` 标明等待哪条退场动画结束。
 * 收回期间来的新消息只入队，等 settled 到了再展开，避免收回和展开两段动画打架。
 */
let messageShown = false
let settlingHandle: string | undefined
let settleTimer: ReturnType<typeof setTimeout> | undefined

function beginSettling(handle: string): void {
  clearTimeout(settleTimer)
  settlingHandle = handle
  // 窗口重载或动画中断时，旧回执不会收起下一条消息。
  settleTimer = setTimeout(() => dropletSettled(handle), 1200)
  settleTimer.unref()
}

/** 收回正在显示的队首消息（它随之出队）。渲染页把卡片淡出后经 settled 回话。 */
function collapse(head = messages[0]): void {
  if (stayTimer) clearTimeout(stayTimer)
  stayTimer = null
  if (head && messageShown) {
    removeMessage(head)
    messageShown = false
    beginSettling(head.handle)
  }
  publish()
}
/** 退场时收到新任务或新消息就继续显示，只有空队列才能隐藏窗口。 */
function dropletSettled(handle: string): void {
  if (!settlingHandle || handle !== settlingHandle) return
  clearTimeout(settleTimer)
  settleTimer = undefined
  settlingHandle = undefined
  if (showHead()) publish()
  else if (!hasDropletContent()) port?.hide()
}

/** 上一条消息离场期间，新消息先排队。 */
function showHead(): boolean {
  if (messageShown || settlingHandle || !messages.length) return false
  messageShown = true
  return true
}

/** 用户按 Esc：收掉正在显示的消息和排队中的消息，活动不受影响（那是插件的任务状态）。 */
export function collapseDroplet(): void {
  const head = messages[0]
  for (const message of [...messages]) removeMessage(message)
  collapse(head)
}

// ── 渲染页请求 ──

export function readDropletState(): DropletState { return buildState() }

/** 处理渲染页请求。来源已由受限表面校验；这里按句柄找条目，再核对功能码与运行代次。 */
export async function handleDropletRequest(raw: unknown): Promise<void> {
  const request = raw as DropletRequest
  if (!request || typeof request !== 'object') return
  if (request.type === 'measure') { port?.measure?.(request); return }
  if (request.type === 'settled') { dropletSettled(request.handle); return }
  if (request.type === 'dismiss') {
    const entry = typeof request.handle === 'string' ? handles.get(request.handle) : undefined
    // 只认队首：排队中的消息用户还看不到，不能被伪造的句柄删掉。
    if (messageShown && entry?.message && entry.message === messages[0]) collapse()
    return
  }
  if (request.type === 'open') {
    const entry = typeof request.handle === 'string' ? handles.get(request.handle) : undefined
    if (entry?.message && (!messageShown || entry.message !== messages[0])) return
    const item = entry?.message ?? entry?.activity
    // 功能码是宿主在创建时校验后存下的，这里不取渲染页给的任何字段。
    if (item && item.actionable && item.code && item.owner) {
      await openFrom(item.owner, item.code)
      if (entry?.message && messageShown && messages[0] === entry.message) collapse()
    }
  }
}
/** 只按点击项已核验的功能码打开插件，点击活动不会关掉另一条消息。 */
async function openFrom(owner: Owner, code: string): Promise<void> {
  if (!current(owner) || !openPlugin) return
  const { pluginId } = owner
  const installedRevision = pluginRegistry.getInstalledRevision()
  // 点击到打开之间插件可能被停用、升级或换代，提交前再核对一次。
  const still = (): boolean => pluginRegistry.isEnabled(pluginId) && pluginRegistry.getInstalledRevision() === installedRevision && current(owner)
  if (!still()) return
  await openPlugin(pluginId, code, still)
}

/** 开关关闭或窗口销毁时清空；重新打开后从空状态开始。 */
export function resetDroplet(): void {
  cancelProgress()
  clearDemos()
  if (stayTimer) clearTimeout(stayTimer)
  stayTimer = null
  for (const activity of [...activities]) removeActivity(activity)
  handles.clear(); messages.length = 0; iconCache.clear()
  clearTimeout(settleTimer)
  settleTimer = undefined
  settlingHandle = undefined
  wasExpanded = false
  messageShown = false
}
