/** 为 Workspace 路由搜索请求与用户动作；搜索结果使用当前表面持有的短期句柄，而非可重放路径。 */
import { randomBytes } from 'node:crypto'
import type { HomeAction, HomeActionResponse, HomeCatalogItem, HomeSearchEntry, HomeSearchResult } from '@shared/types/home'
import type { WorkspaceRoute } from '@shared/types/workspace'
import { publicLaunchAliases } from '@shared/input/search'
import { pluginErrorMessage } from '@shared/plugin/pluginErrorMessage'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { enqueueInstallFromUrl, enqueueInstallSource } from '@main/plugin/installQueue'
import { executePluginCommand, launchPlugin } from '@main/launcher/pluginLauncher'
import { launchLocalApp } from '@main/launcher/appLauncher'
import { scanApplications } from '@main/launcher/appScanner'
import { cancelQuickProviderSession, enrichCommandIcons, getLaunchDirectorySnapshot, onLaunchDirectoryChanged, quickOpenedIdentity, searchQuickCommands, validateQuickOpenTarget } from '@main/launcher/commandIndex'
import { createSearchInputSession } from '@main/launcher/quickInputContext'
import { quickProviderStates } from '@main/theme/quickStateService'
import { IpcChannels } from '@shared/types/ipc'
import { refreshPluginBackgrounds, stopPluginBackground } from '@main/plugin/pluginBackgroundRuntime'
import { getMainWindow, sendShellEvent } from '@main/window/createShellWindow'
import { applyWindowControl } from '@main/window/desktopWindowFrame'
import type { WebContents } from 'electron'
import type { QuickCommand, QuickInputSelection } from '@shared/types/quick'
import { logInfo, logWarn } from '@main/logs/logService'
import { pluginHost } from '@main/plugin/PluginHost'
import { uninstallPlugin } from '@main/plugin/PluginUninstaller'
import { cancelPluginDeadlineTasks } from '@main/timer/deadlineTaskService'
import { cancelFileSearch } from '@main/launcher/fileSearchService'
import { applyPluginLaunchHotkeys, releasePluginLaunchHotkey } from '@main/hotkey/pluginLaunchHotkeys'
import { openNativeModal } from '@main/window/modalSurface'
import { nextHomeDataRevision, catalogItems, declaredHomeCards, publicText, publicTags, safePublicIcon, safeColor, getHomeCatalog } from './homeCatalogService'

export { getHomeAppearanceSnapshot } from './homeAppearanceSnapshot'
export { getHomeCatalog, getHomeConfig, getHomeDetail } from './homeCatalogService'

export interface HomeActionContext {
  wcId: number
  generation: number
  owner: WebContents
  stateOwner?: { source: string; packId: string }
  isCurrent(): boolean
  setHomeVisible(visible: boolean): void
  navigateWorkspace(route: WorkspaceRoute): Promise<void>
}

interface SearchFlight {
  command: QuickCommand | { kind: 'market'; pluginId: string }
  wcId: number
  generation: number
  expiresAt: number
}

interface HomeSearchSession {
  generation: number
  id: string
  signature: string
  directoryRevision: string
  items: HomeSearchEntry[]
  catalogEntries: Map<string, { signature: string; handle: string }>
  providerHandles: Set<string>
  queryRevision: number
  providerEpoch: number
  opening?: AbortController
  input: ReturnType<typeof createSearchInputSession>
}
const homeSearchSessions = new Map<number, HomeSearchSession>()
const homePasteGestures = new Map<number, number>()
const homeFileGestures = new Map<number, number>()
export function consumeHomeFileGesture(id: number): boolean {
  const recent = homeFileGestures.get(id)
  homeFileGestures.delete(id)
  return recent !== undefined && performance.now() - recent <= 1000
}
export function hasHomeSearchMedia(id: number): boolean { return !!homeSearchSessions.get(id)?.input.list().length }
function searchSession(context: Pick<HomeActionContext, 'wcId' | 'generation'>): HomeSearchSession {
  let session = homeSearchSessions.get(context.wcId)
  if (!session || session.generation !== context.generation) {
    invalidateHomeSearchHandles(context.wcId)
    session = { generation: context.generation, id: `workspace:${context.wcId}:${context.generation}`, signature: '', directoryRevision: '', items: [],
      catalogEntries: new Map(), providerHandles: new Set(), queryRevision: 0, providerEpoch: 0, input: createSearchInputSession() }
    homeSearchSessions.set(context.wcId, session)
  }
  return session
}

const searchHandles = new Map<string, SearchFlight>()
const SEARCH_HANDLE_TTL_MS = 120_000
const SEARCH_HANDLE_LIMIT = 262_144

function pruneSearchHandles(now = Date.now()): void {
  for (const [handle, flight] of searchHandles) {
    if (flight.expiresAt <= now) searchHandles.delete(handle)
  }
  while (searchHandles.size > SEARCH_HANDLE_LIMIT) {
    searchHandles.delete(searchHandles.keys().next().value!)
  }
}

export function invalidateHomeSearchHandles(wcId?: number): void {
  if (wcId !== undefined) cancelFileSearch(wcId)
  for (const [handle, flight] of searchHandles) {
    if (wcId === undefined || flight.wcId === wcId) searchHandles.delete(handle)
  }
  for (const [id, session] of homeSearchSessions) if (wcId === undefined || id === wcId) {
    cancelFileSearch(id)
    session.opening?.abort(); session.input.clear(); cancelQuickProviderSession(session.id); homeSearchSessions.delete(id); homePasteGestures.delete(id)
  }
}

function cancelHomeProviders(session: HomeSearchSession): void {
  session.providerEpoch++
  for (const handle of session.providerHandles) searchHandles.delete(handle)
  session.providerHandles.clear()
  cancelQuickProviderSession(session.id)
}

/** Hiding a Workspace retires paste/provider authority, not its immutable name directory. */
export function suspendHomeSearch(wcId: number): void {
  homeFileGestures.delete(wcId)
  cancelFileSearch(wcId)
  const session = homeSearchSessions.get(wcId)
  if (session) { session.opening?.abort(); cancelHomeProviders(session); session.input.clear() }
  homePasteGestures.delete(wcId)
}

function makeSearchHandle(): string {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const handle = randomBytes(24).toString('base64url')
    if (!searchHandles.has(handle)) return handle
  }
  // The 192-bit handle space makes this practically unreachable; refusing is safer than reusing.
  throw new Error('unable to allocate home search handle')
}

/**
 * 图标只有两种来源：
 * - 插件：宿主按 manifest 声明的槽位换成 `enest-home://catalog/...`；
 * - 本机应用：宿主抽取的 data URL，只经 `enriched` 阶段回填（见 `searchHome`），
 *   目录阶段一律不给，避免把 96² 位图塞进每条目录条目。
 * 其它形态（远程 URL、任意文件路径）一律不进入渲染层。
 *
 * 放行的 MIME 与 Quick 的 `safeQuickIcon` 一致：Linux 主题图标常常只有 SVG，
 * 只认 png/jpeg 会让那批应用在首页继续退回首字母。
 */
const APP_ICON_DATA_URL = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml|x-icon)(?:\+xml)?;base64,[a-z0-9+/=]+$/i

function publicSearchItem(item: QuickCommand, handle: string, appIcon?: string, catalog?: HomeCatalogItem): HomeSearchEntry {
  const summary = catalog ?? (item.pluginId ? pluginRegistry.get(item.pluginId) : null)
  const installed = item.kind === 'plugin' ? summary?.installed === true : undefined
  const enabled = item.kind === 'plugin' ? summary?.enabled !== false : undefined
  const icon = item.kind === 'app'
    ? (appIcon && APP_ICON_DATA_URL.test(appIcon) && appIcon.length <= 1_048_576 ? appIcon : null)
    : catalog ? catalog.icon : item.pluginId ? safePublicIcon(item.pluginId) : null
  return {
    handle,
    stateKey: item.stateKey,
    provider: item.group === 'provider',
    kind: item.kind,
    title: publicText(item.title, 256) ?? '',
    // App subtitles are filesystem paths; expose only a neutral type label.
    subtitle: item.kind === 'app' ? '' : publicText(item.subtitle, 512) ?? '',
    icon,
    color: catalog ? catalog.color : safeColor(summary?.color),
    glyph: publicText(summary?.glyph, 12) ?? publicText(item.title, 256)?.slice(0, 1) ?? '',
    pluginId: item.pluginId,
    installed,
    enabled,
    disabled: item.kind === 'plugin' ? enabled === false : undefined,
    tags: catalog ? catalog.tags : publicTags(summary?.tags),
    aliases: publicLaunchAliases(item.aliases ?? [item.title]),
    action: item.action,
    content: item.content,
    textInput: item.textInput
  }
}

export async function searchHome(
  request: { query?: unknown; scope?: unknown; limit?: unknown; phase?: unknown; ids?: unknown; knownRevision?: unknown; queryRevision?: unknown },
  context: Pick<HomeActionContext, 'wcId' | 'generation' | 'isCurrent'>
): Promise<HomeSearchResult> {
  if (!context.isCurrent() || request?.scope === 'files') return { items: [], revision: nextHomeDataRevision() }
  const session = searchSession(context)
  const current = () => context.isCurrent() && homeSearchSessions.get(context.wcId) === session
  const query = typeof request?.query === 'string' ? request.query.slice(0, 4096) : ''
  if (request?.phase === 'providers') {
    const sequence = typeof request.queryRevision === 'number' && Number.isSafeInteger(request.queryRevision) ? request.queryRevision : session.queryRevision + 1
    if (sequence < session.queryRevision) return { items: [], revision: nextHomeDataRevision(), queryRevision: sequence }
    if (sequence > session.queryRevision) session.opening?.abort()
    session.queryRevision = sequence
    cancelHomeProviders(session)
    const providerEpoch = session.providerEpoch
    const commands = query.trim() ? await searchQuickCommands(query, 100, request.scope === 'plugin' || request.scope === 'installed' ? 'plugin' : undefined, 'providers', undefined, { sessionId: session.id }) : []
    if (!current() || sequence !== session.queryRevision || providerEpoch !== session.providerEpoch) return { items: [], revision: nextHomeDataRevision(), queryRevision: sequence }
    const items = commands.slice(0, 100).map(command => {
      const handle = makeSearchHandle()
      searchHandles.set(handle, { command, wcId: context.wcId, generation: context.generation, expiresAt: Date.now() + SEARCH_HANDLE_TTL_MS })
      session.providerHandles.add(handle)
      return publicSearchItem(command, handle)
    })
    return { items, revision: nextHomeDataRevision(), queryRevision: sequence }
  }
  if (request?.phase === 'enriched') {
    /*
     * 图标回填：目录阶段为了体积/时序不带应用位图，这里只按调用方已持有的
     * handle 取图。handle 是宿主签名过的飞行记录（含代次与过期时间），
     * 所以渲染层递回来的 id 只能命中它已经看得到的条目——应用图标的目标
     * 始终来自飞行记录里的 `path`，不会变成任意文件读取。
     */
    const ids: unknown[] = Array.isArray(request?.ids) ? request.ids : []
    const requested = [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length <= 512))].slice(0, 100)
    const flights = requested.map(handle => [handle, searchHandles.get(handle)] as const)
      .filter((entry): entry is readonly [string, SearchFlight] => {
        const flight = entry[1]
        return Boolean(flight) && flight!.wcId === context.wcId && flight!.generation === context.generation
          && flight!.expiresAt > Date.now()
      })
    const needsIcons = flights.filter(([, flight]) => flight.command.kind === 'app')
    if (!needsIcons.length) return { items: [], revision: nextHomeDataRevision() }
    // 只把应用命令交给原生提图；插件图标在目录阶段已经是宿主代理 URL。
    const enriched = await enrichCommandIcons(needsIcons.map(([, flight]) => flight.command as QuickCommand))
    if (!current()) return { items: [], revision: nextHomeDataRevision() }
    const icons = new Map(enriched.map((command, index) => [needsIcons[index][0], command.icon]))
    const items = flights
      .filter(([, flight]) => flight.command.kind === 'app')
      .map(([handle, flight]) => publicSearchItem(flight.command as QuickCommand, handle, icons.get(handle)))
    return { items, revision: nextHomeDataRevision() }
  }
  const directory = await getLaunchDirectorySnapshot()
  if (!current()) return { items: [], revision: nextHomeDataRevision() }
  const signature = `${directory.revision}:${pluginRegistry.getCatalogRevision()}`
  if (session.signature !== signature) {
    const catalog = catalogItems()
    const byId = new Map(catalog.map(item => [item.pluginId, item]))
    const previous = session.catalogEntries, entries: HomeSearchSession['catalogEntries'] = new Map()
    const publish = (key: string, command: SearchFlight['command']): string => {
      const signature = JSON.stringify(command), existing = previous.get(key)
      if (existing?.signature === signature && searchHandles.has(existing.handle)) {
        entries.set(key, existing)
        return existing.handle
      }
      const handle = makeSearchHandle()
      searchHandles.set(handle, { command, wcId: context.wcId, generation: context.generation, expiresAt: Number.POSITIVE_INFINITY })
      entries.set(key, { signature, handle })
      return handle
    }
    const items: HomeSearchEntry[] = []
    for (const command of directory.items) {
      const plugin = command.pluginId ? byId.get(command.pluginId) : undefined
      if (command.kind === 'plugin' && (!plugin?.installed || plugin.enabled === false)) continue
      items.push(publicSearchItem(command, publish(command.id, command), undefined, plugin))
      if (items.length === 65_536) break
    }
    // 仅本地存在的插件仍可通过启动命令搜索，市场结果与浏览目录使用相同的收录范围。
    for (const item of catalog.filter(item => item.inMarket).slice(0, 4096)) items.push({
      ...item, handle: publish(`market:${item.pluginId}`, { kind: 'market', pluginId: item.pluginId }),
      kind: 'market', title: item.name, subtitle: item.description,
      aliases: [item.name, item.pluginId, item.description, item.category, item.author, ...(item.tags ?? [])].filter((value): value is string => typeof value === 'string')
    })
    for (const [key, previousEntry] of previous) if (entries.get(key) !== previousEntry) searchHandles.delete(previousEntry.handle)
    session.items = items
    session.catalogEntries = entries
    session.signature = signature
    session.directoryRevision = randomBytes(16).toString('base64url')
    pruneSearchHandles()
  }
  const directoryRevision = session.directoryRevision
  return { items: request?.knownRevision === directoryRevision ? [] : session.items, revision: nextHomeDataRevision(), directoryRevision,
    unchanged: request?.knownRevision === directoryRevision }
}

function publicHostResult(result: { ok: boolean; error?: string; cancelled?: boolean }): { ok: boolean; error?: string } {
  if (result.ok) return { ok: true }
  if (result.cancelled) return { ok: false, error: 'cancelled' }
  // 技术异常保留在宿主日志，主题只接收可展示的原因。取消仍是调用方识别的回执。
  const detail = (result.error ?? '').trim()
  if (detail === 'cancelled') return { ok: false, error: detail }
  logWarn('home', `host operation failed: ${detail}`)
  return { ok: false, error: pluginErrorMessage(detail, '操作失败，请重试。') }
}

function focusMainWindow(): void {
  const window = getMainWindow()
  if (!window || window.isDestroyed()) return
  window.show()
  if (window.isMinimized()) window.restore()
  window.focus()
}

async function confirmHomeAction(context: HomeActionContext, message: string, detail: string, danger = false): Promise<boolean> {
  if (!context.isCurrent() || context.owner.isDestroyed()) return false
  return openNativeModal(context.owner, {
    kind: 'confirm',
    options: { title: '插件管理', message: `${message}\n${detail.slice(0, 1000)}`, confirmLabel: '继续', danger }
  })
}

async function installPlugin(id: string, context: HomeActionContext): Promise<HomeActionResponse> {
  const summary = pluginRegistry.get(id)
  if (!summary) return { ok: false, error: `plugin not found: ${id}` }
  if (summary.installed) return { ok: true }
  // 只回传公开任务标识，目录卡片按任务结果解锁，避免同名插件互相影响。
  if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
  const remote = pluginRegistry.getRemoteEntry(id)
  if (!remote?.assetUrl) return { ok: false, error: `plugin not installable: ${id}` }
  const job = enqueueInstallFromUrl(remote.assetUrl, {
    name: remote.name || id,
    sha256: remote.assetSha256,
    identity: { id, version: remote.version }
  })
  logInfo('home', `queued remote install job=${job.id}`)
  return { ok: true, job: { id: job.id, name: job.name } }
}

function openedFact(command: QuickCommand): Pick<HomeActionResponse, 'opened'> {
  try {
    const stateKey = command.stateKey || (command.kind === 'plugin'
      ? quickOpenedIdentity({ kind: 'plugin', pluginId: command.pluginId ?? '', code: command.code, entryId: command.entryId })
      : command.kind === 'app' ? quickOpenedIdentity({ kind: 'app', path: command.path ?? '' })
        : command.action ? quickOpenedIdentity({ kind: 'action', action: command.action }) : null)
    return stateKey ? { opened: { stateKey, at: Date.now() } } : {}
  } catch { return {} }
}

async function activateSearchResult(handle: string, context: HomeActionContext, query?: string, selection?: QuickInputSelection): Promise<HomeActionResponse> {
  if (typeof handle !== 'string' || handle.length > 512) return { ok: false, error: 'invalid search handle' }
  const flight = searchHandles.get(handle)
  if (!flight || flight.wcId !== context.wcId || flight.generation !== context.generation || flight.expiresAt <= Date.now()) {
    if (flight && flight.expiresAt <= Date.now()) searchHandles.delete(handle)
    return { ok: false, error: 'search result expired' }
  }
  if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
  const session = searchSession(context)
  if (session.providerHandles.delete(handle)) searchHandles.delete(handle)
  const command = flight.command
  if (command.kind === 'market') {
    if (!pluginRegistry.get(command.pluginId)) return { ok: false, error: 'plugin is no longer available' }
    await context.navigateWorkspace({ page: 'detail', pluginId: command.pluginId })
    // The owned navigation deliberately advances activity; it already awaited the route ACK.
    return { ok: true }
  }
  if (command.kind === 'app') {
    if (!await validateQuickOpenTarget({ kind: 'app', path: command.path ?? '' })) return { ok: false, error: 'application is unavailable' }
    if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
    await launchLocalApp(command.path ?? '')
    return { ok: true, ...openedFact(command) }
  }
  if (command.kind === 'plugin') {
    const summary = pluginRegistry.get(command.pluginId ?? '')
    if (!summary?.installed || summary.enabled === false) return { ok: false, error: 'plugin is not installed or enabled' }
    const inputEpoch = session.input.epoch, queryRevision = session.queryRevision
    session.opening?.abort()
    const opening = new AbortController()
    session.opening = opening
    const guard = () => !opening.signal.aborted && context.isCurrent() && homeSearchSessions.get(context.wcId) === session
      && inputEpoch === session.input.epoch && queryRevision === session.queryRevision
    const result = await executePluginCommand(command, {
      source: 'workspace', defaultTarget: 'shell', sessionId: session.id, signal: opening.signal,
      query: typeof query === 'string' ? query.slice(0, 4096) : '', guard,
      prepareInput: selection ? async () => {
        return session.input.build(command.pluginId ?? '', selection, () => { if (!guard()) throw new Error('Home search retired') })
      } : undefined
    }).finally(() => { if (session.opening === opening) session.opening = undefined })
    if (!result.ok) return publicHostResult(result)
    if (session.input.epoch === inputEpoch) session.input.clear()
    // A completed command may stay hidden; the launcher owns presentation changes.
    return { ok: true, ...openedFact(command) }
  }
  if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
  if (command.action === 'refresh-apps') {
    const result = await scanApplications(true)
    return result.complete ? { ok: true, ...openedFact(command) } : publicHostResult({ ok: false, error: result.errors[0] })
  }
  // A native home overlay must not show shell DOM dialogs.
  focusMainWindow()
  if (command.action === 'open-settings') {
    // 设置由原生壳渲染层独占；请求宿主切换视图，而不是导航 Workspace 路由。
    sendShellEvent({ type: 'set-view', view: 'settings' })
  } else if (command.action === 'open-market') {
    await context.navigateWorkspace({ page: 'catalog' })
  } else return { ok: false, error: 'unsupported action' }
  return { ok: true, ...openedFact(command) }
}

async function launchHomePlugin(pluginId: string, context: HomeActionContext, cardId?: string): Promise<{ ok: boolean; error?: string }> {
  const summary = pluginRegistry.get(pluginId)
  if (!summary?.installed || summary.enabled === false) return { ok: false, error: 'plugin is not installed or enabled' }
  const manifest = pluginRegistry.getManifest(pluginId)
  if (!manifest || manifest.id !== pluginId) return { ok: false, error: 'plugin is no longer available' }
  const buildRevision = pluginRegistry.getBuildRevision(pluginId)
  const declaration = cardId === undefined ? undefined : declaredHomeCards(pluginId).find(({ card }) => card.id === cardId)
  if (cardId !== undefined && !declaration) return { ok: false, error: 'home card is no longer available' }
  const fingerprint = JSON.stringify(declaration)
  const guard = (): boolean => {
    if (!context.isCurrent() || pluginRegistry.getBuildRevision(pluginId) !== buildRevision || pluginRegistry.getManifest(pluginId) !== manifest) return false
    const current = pluginRegistry.get(pluginId)
    if (!current?.installed || current.enabled === false) return false
    return cardId === undefined || JSON.stringify(declaredHomeCards(pluginId).find(({ card }) => card.id === cardId)) === fingerprint
  }
  const result = await launchPlugin({ pluginId, source: 'settings', mode: 'shell', guard,
    ...(declaration?.openCode ? { enter: { code: declaration.openCode } } : {}) })
  // 接受启动请求时，插件可能刚开始导航。首页由主壳按活动标签的实际状态交接。
  return result.ok || context.isCurrent() ? publicHostResult(result) : { ok: false, error: 'home surface retired' }
}

export async function runHomeAction(action: HomeAction, context: HomeActionContext): Promise<HomeActionResponse> {
  if (!action || typeof action !== 'object') return { ok: false, error: 'invalid action' }
  if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
  const pluginId = 'pluginId' in action && typeof action.pluginId === 'string' ? action.pluginId.trim() : ''
  if (pluginId.length > 256) return { ok: false, error: 'invalid plugin id' }
  try {
    if (action.type === 'searchState') {
      if (!context.stateOwner) return { ok: false, error: 'home state owner unavailable' }
      if (action.operation === 'read') return { ok: true, state: quickProviderStates.read(context.stateOwner) }
      if (action.operation === 'write' && typeof action.expectedRevision === 'number') {
        return { ok: true, state: quickProviderStates.write(context.stateOwner, action.expectedRevision, action.value) }
      }
      return { ok: false, error: 'invalid state operation' }
    }
    if (action.type === 'searchInput') {
      const session = searchSession(context)
      if (action.operation === 'list') return { ok: true, input: session.input.list() }
      if (action.operation === 'clear') {
        session.opening?.abort()
        return { ok: true, input: session.input.remove(typeof action.id === 'string' ? action.id : undefined) }
      }
      if (action.operation !== 'read-clipboard') return { ok: false, error: 'invalid input operation' }
      const gesture = homePasteGestures.get(context.wcId)
      homePasteGestures.delete(context.wcId)
      if (gesture === undefined || performance.now() - gesture > 1000) return { ok: false, error: 'native paste gesture required' }
      session.opening?.abort()
      await session.input.readClipboard()
      if (!context.isCurrent() || homeSearchSessions.get(context.wcId) !== session) return { ok: false, error: 'home surface retired' }
      return { ok: true, input: session.input.list() }
    }
    if (action.type === 'cancelSearch') {
      const session = searchSession(context)
      if (!Number.isSafeInteger(action.queryRevision) || action.queryRevision < 0) return { ok: false, error: 'invalid query revision' }
      if (action.queryRevision >= session.queryRevision) {
        session.opening?.abort()
        session.queryRevision = action.queryRevision
        cancelHomeProviders(session)
      }
      return { ok: true }
    }
    if (action.type === 'navigate') {
      await context.navigateWorkspace(action.route)
      return { ok: true }
    }
    if (action.type === 'activateSearchResult') return await activateSearchResult(action.handle, context, action.query, action.input)
    if (action.type === 'openHomeCard') {
      if (!pluginId || typeof action.cardId !== 'string' || !action.cardId.trim() || action.cardId.length > 128
        || Object.keys(action).some(key => !['type', 'pluginId', 'cardId'].includes(key))) return { ok: false, error: 'invalid home card request' }
      // Never accept a launch code or payload from the theme; declarations remain host-owned.
      return await launchHomePlugin(pluginId, context, action.cardId)
    }
    if (action.type === 'openPlugin') {
      if (!pluginId) return { ok: false, error: 'plugin id required' }
      return await launchHomePlugin(pluginId, context)
    }
    if (action.type === 'installPlugin') {
      if (!pluginId) return { ok: false, error: 'plugin id required' }
      return await installPlugin(pluginId, context)
    }
    /**
     * 安装入口：仓库地址、本地文件夹或安装包。
     *
     * 首页只提交来源种类与来源字符串。本地来源不带路径时由宿主打开系统选择器，选中目标即授权；
     * 仓库来源由宿主克隆到自己的临时目录。路径字符串不充当授权，这里不做任何存在性判断。
     * 异步等待选择器或入队之后再次校验首页是否仍是当前表面，旧首页的请求不能把任务交给新实例。
     */
    if (action.type === 'installSource') {
      const kind = action.kind
      if (kind !== 'repository' && kind !== 'folder' && kind !== 'package' && kind !== 'auto') return { ok: false, error: 'invalid install source kind' }
      if (action.source !== undefined && (typeof action.source !== 'string' || action.source.length > 4096)) return { ok: false, error: 'invalid install source' }
      if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
      let job
      try {
        job = await enqueueInstallSource(kind, action.source)
      } catch (error) {
        return { ok: false, error: pluginErrorMessage(error, '无法读取安装来源，请检查地址或重新选择文件。') }
      }
      if (!job) return { ok: false, error: 'cancelled' }
      if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
      return { ok: true, job: { id: job.id, name: job.name } }
    }
    if (action.type === 'updatePlugin' || action.type === 'setPluginEnabled' || action.type === 'uninstallPlugin') {
      if (!pluginId) return { ok: false, error: 'plugin id required' }
      const summary = pluginRegistry.get(pluginId)
      if (!summary?.installed) return { ok: false, error: 'plugin is not installed' }
      const updating = action.type === 'updatePlugin'
      if (updating && summary.dev) return { ok: false, error: '当前使用开发版，请在开发目录更新插件。' }
      if (updating && !summary.latestVersion) return { ok: false, error: '当前没有可用的新版本。' }
      const originalBuild = updating ? pluginRegistry.getBuildRevision(pluginId) : undefined
      const target = updating ? pluginRegistry.getRemoteEntry(pluginId) : undefined
      const repairing = updating && summary.latestVersion === summary.version
      if (action.type === 'setPluginEnabled' && typeof action.enabled !== 'boolean') return { ok: false, error: 'enabled must be a boolean' }
      const label = repairing ? '修复' : updating ? '更新' : action.type === 'uninstallPlugin' ? '卸载' : action.enabled ? '启用' : '停用'
      const uninstall = action.type === 'uninstallPlugin'
      const detail = repairing ? `\n本机插件文件损坏，将重新下载并安装 ${summary.version}。`
        : updating ? `\n${summary.version} → ${summary.latestVersion}\n已打开的插件会自动重新加载，请先保存内容。`
        : uninstall ? '\n将关闭插件及其服务，删除安装包、私有文件、密钥、设置、快捷键和网页登录数据。此操作无法撤销。' : ''
      if (!await confirmHomeAction(context, `${label}插件 ${summary.name}？`, `ID：${pluginId}${detail}`, uninstall)) {
        return { ok: false, error: 'cancelled' }
      }
      if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
      const current = pluginRegistry.get(pluginId)
      if (!current?.installed) return { ok: false, error: 'plugin is not installed' }
      if (updating) {
        // 原生确认期间本机或市场都可能换版，只下载用户刚才确认的目标。
        const remote = pluginRegistry.getRemoteEntry(pluginId)
        if (!remote?.assetUrl || current.dev || current.latestVersion !== remote.version || remote.version !== summary.latestVersion
          || remote.assetSha256 !== target?.assetSha256 || remote.assetUrl !== target?.assetUrl
          || pluginRegistry.getBuildRevision(pluginId) !== originalBuild) {
          return { ok: false, error: '插件版本已变化，请查看最新版本后再更新。' }
        }
        const job = enqueueInstallFromUrl(remote.assetUrl, {
          name: remote.name || pluginId,
          sha256: remote.assetSha256,
          identity: { id: pluginId, version: remote.version }
        })
        return { ok: true, job: { id: job.id, name: job.name } }
      }
      if (action.type === 'uninstallPlugin') {
        return publicHostResult(await uninstallPlugin(pluginId))
      }
      const release = !action.enabled ? pluginHost.blockPlugin(pluginId) : () => {}
      try {
        if (!action.enabled) {
          stopPluginBackground(pluginId, 'plugin disabled')
          await cancelPluginDeadlineTasks(pluginId)
          if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
          await pluginHost.closePlugin(pluginId)
        }
        if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
        await pluginRegistry.setPluginEnabled(pluginId, action.enabled)
      } finally { release() }
      if (action.enabled) applyPluginLaunchHotkeys()
      else releasePluginLaunchHotkey(pluginId)
      void refreshPluginBackgrounds()
      sendShellEvent({ type: 'plugins-changed' })
      return { ok: true }
    }
    if (action.type === 'openMarket') {
      if (pluginId && !pluginRegistry.get(pluginId)) return { ok: false, error: `plugin not found: ${pluginId}` }
      focusMainWindow()
      await context.navigateWorkspace(pluginId ? { page: 'detail', pluginId } : { page: 'catalog' })
      return { ok: true }
    }
    if (action.type === 'openSettings') {
      if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
      focusMainWindow()
      // 设置由原生壳渲染层独占；请求宿主切换视图，而不是导航 Workspace 路由。
      sendShellEvent({ type: 'set-view', view: 'settings' })
      return { ok: true }
    }
    if (action.type === 'refreshApps') {
      if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
      const result = await scanApplications(true)
      return context.isCurrent()
        ? publicHostResult({ ok: result.complete, error: result.errors[0] })
        : { ok: false, error: 'home surface retired' }
    }
    if (action.type === 'refreshCatalog') {
      if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
      await getHomeCatalog(action.reason === 'boot' ? 'boot' : 'manual')
      return context.isCurrent()
        ? { ok: true }
        : { ok: false, error: 'home surface retired' }
    }
    if (action.type === 'setHomeVisible') {
      if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
      context.setHomeVisible(action.visible === true)
      return { ok: true }
    }
    /**
     * 窗口控制（Windows/Linux 的自绘红绿灯）。只接受三种既定语义，落到主窗上；
     * 首页拿不到任意窗口句柄。macOS 走系统原生按钮，不会发这个动作。
     */
    if (action.type === 'window') {
      if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
      if (action.control !== 'close' && action.control !== 'minimize' && action.control !== 'zoom') {
        return { ok: false, error: 'unsupported window control' }
      }
      return applyWindowControl(getMainWindow(), action.control) ? { ok: true } : { ok: false, error: 'main window unavailable' }
    }
    // 首页只提交标签标识，宿主复核后激活或关闭对应的插件会话。
    if (action.type === 'tabActivate') {
      if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
      if (typeof action.tabId !== 'string' || action.tabId.length > 300) return { ok: false, error: 'invalid tab id' }
      pluginHost.activatePlugin(action.tabId, undefined, true)
      return { ok: true }
    }
    if (action.type === 'tabClose') {
      if (!context.isCurrent()) return { ok: false, error: 'home surface retired' }
      if (typeof action.tabId !== 'string' || action.tabId.length > 300) return { ok: false, error: 'invalid tab id' }
      await pluginHost.closePlugin(action.tabId)
      return { ok: true }
    }
    return { ok: false, error: 'unsupported action' }
  }
  catch (error) {
    return publicHostResult({ ok: false, error: error instanceof Error ? error.message : String(error) })
  }
}

export function bindHomeContents(contents: WebContents, isActive: () => boolean): void {
  const id = contents.id
  const eligible = () => !contents.isDestroyed() && isActive() && contents.isFocused() && contents.focusedFrame === contents.mainFrame
  let mouseDown = 0
  contents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && !input.isAutoRepeat && !input.isComposing && ['Enter', ' '].includes(input.key) && eligible()) homeFileGestures.set(id, performance.now())
    const command = input.meta || process.platform !== 'darwin' && input.control
    if (input.type === 'keyDown' && !input.isAutoRepeat && !input.isComposing && command && input.key.toLowerCase() === 'v' && eligible()) {
      homePasteGestures.set(id, performance.now())
    }
  })
  contents.on('before-mouse-event', (_event, input) => {
    if (input.button !== 'left') return
    if (input.type === 'mouseDown') { homePasteGestures.delete(id); mouseDown = eligible() ? performance.now() : 0 }
    else if (input.type === 'mouseUp') {
      if (mouseDown && performance.now() - mouseDown <= 1000 && eligible()) { homePasteGestures.set(id, performance.now()); homeFileGestures.set(id, performance.now()) }
      mouseDown = 0
    }
  })
  const clearGesture = () => { homePasteGestures.delete(id); homeFileGestures.delete(id); mouseDown = 0 }
  contents.on('blur', clearGesture)
  contents.on('did-start-navigation', clearGesture)
  const unsubscribe = onLaunchDirectoryChanged(() => {
    if (!contents.isDestroyed()) contents.send(IpcChannels.HomeEvent, { command: { type: 'searchDirectoryChanged' } })
  })
  contents.once('destroyed', () => { clearGesture(); unsubscribe(); invalidateHomeSearchHandles(id) })
}
