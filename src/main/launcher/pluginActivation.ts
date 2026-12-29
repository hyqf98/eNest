/** 调度无前台呈现的插件激活，等待当前运行代次接受请求并校验结果；仅启动器可提交视图动作。 */
import { randomUUID } from 'node:crypto'
import { app, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { IpcChannels } from '@shared/types/ipc'
import type { PluginActivationDispatch, PluginActivationReason, PluginActivationResult, PluginCommandOutcome } from '@shared/types/pluginLaunch'
import type { WidgetPlacement } from '@shared/types/auxiliary'
import type { PluginEnterPayload } from '@shared/types/plugin/lifecycle'
import { pluginHost, type McpRuntime } from '@main/plugin/PluginHost'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { getRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { assertSurfaceSender } from '@main/ipc/ipcSecurity'
import { isPluginPageUrl } from '@main/plugin/pluginSessionPolicy'
import { acquirePluginActivity } from '@main/plugin/activityRegistry'
import { acquireActivation, grantAuxiliaryInteraction, grantWidgetOpen, retireInteractionEpoch, setActivationContext, hasNonInteractiveLease, getHostRpcCount, hasNativeInteraction, onDocumentRetired, whenHostRpcIdle, isIndexSyncActivation } from '@main/plugin/pluginInteractionPolicy'
import { settingsStore } from '@main/settings/SettingsStore'
import { pluginSettingsBridge } from '@main/settings/PluginSettingsBridge'
import { acquireQuickInteraction } from '@main/window/createQuickWindow'
import { prepareShortcutScreen, type ShortcutScreen } from '@main/screen/screenService'
import { isPluginSettingKey } from '@shared/plugin/settingsKeys'
import { logWarn } from '@main/logs/logService'
import { initializeLaunchIndex, getLaunchIndexState, replaceLaunchIndex, onLaunchIndexDirty } from './launchIndex'

interface Registration { runtime: McpRuntime; id: string; handlers: Set<string> }
interface Job {
  id: string; pluginId: string; kind: PluginActivationDispatch['kind']; controller: AbortController
  runtime?: McpRuntime; registration?: Registration; cancelled: boolean; dispatched: boolean; settled: boolean
  release(): void; releaseActivation(): void; resolve(value: unknown): void; reject(error: Error): void
  timer?: ReturnType<typeof setTimeout>; detach(): void
  settledListeners: Set<() => void>
  nonInteractive: boolean; draining?: boolean; detachRetirement?: () => void
  /** 同一构建内的文档换代（开发页整页重载）等待新文档就绪，最多顺延一次。 */
  documentReloads?: number; documentReload?: Promise<void>
}
const registrations = new Map<string, Registration>()
const jobs = new Map<string, Job>()
const ready = new Map<string, Set<() => void>>()
const stoppedResidents = new Map<string, { buildRevision: string; disabled: boolean }>()
const residentDesired = new Map<string, { buildRevision: string; enabled: boolean }>()
const residentSettingChanges = new Map<string, number>()
let settingRevision = 0
const synchronizedAttempts = new Map<string, { key: string; count: number }>()
const settingMutations = new Set<string>()
let registered = false, stopping = false, pumping = false, pumpRequested = false
let pumpTimer: ReturnType<typeof setTimeout> | undefined
let indexWaitTimer: ReturnType<typeof setTimeout> | undefined
const same = (a: McpRuntime, b: McpRuntime | null) => !!b && a.scope === b.scope && a.documentEpoch === b.documentEpoch && a.buildRevision === b.buildRevision
/**
 * 代次已作废（导航/重载/关闭中）时的迟到 IPC：
 * 旧文档在卸载前仍会发出 register/result，宿主此时已换或销毁 runtime。
 * 这属于预期的竞态，不是越权——调用方按"未注册"处理即可，不该在主进程抛错。
 */
class RetiredRuntimeError extends Error {
  constructor() { super('Retired activation sender'); this.name = 'RetiredRuntimeError' }
}
function identity(event: IpcMainEvent | IpcMainInvokeEvent): { pluginId: string; runtime: McpRuntime } {
  const pluginId = pluginHost.getPluginIdByWebContentsId(event.sender.id)
  if (!pluginId || event.sender.isDestroyed() || event.senderFrame !== event.sender.mainFrame
    || !isPluginPageUrl(event.senderFrame.url, pluginId, pluginRegistry.getDevUrl(pluginId))) throw new Error('Unauthorized activation sender')
  const runtime = pluginHost.getMcpRuntime(pluginId)
  if (!runtime || runtime.contents !== event.sender) throw new RetiredRuntimeError()
  return { pluginId, runtime }
}
function finish(job: Job, error?: Error, value?: unknown): void {
  if (job.settled) return
  if (job.nonInteractive && job.runtime && getHostRpcCount(job.runtime.scope)) {
    if (!job.draining) {
      job.draining = true
      void whenHostRpcIdle(job.runtime.scope).then(() => { job.draining = false; finish(job, error, value) })
    }
    return
  }
  job.settled = true
  if (job.timer) clearTimeout(job.timer)
  job.detachRetirement?.()
  job.detach(); job.release(); job.releaseActivation()
  if (jobs.get(job.pluginId) === job) jobs.delete(job.pluginId)
  for (const listener of job.settledListeners) listener()
  job.settledListeners.clear()
  if (!job.cancelled) { if (error) job.reject(error); else job.resolve(value) }
  if (!pumping) schedulePump()
}
function cancel(job: Job, reason: string): void {
  if (job.cancelled || job.settled) return
  job.cancelled = true
  if (job.timer) clearTimeout(job.timer)
  job.controller.abort(new Error(reason))
  job.detach(); job.release()
  job.reject(new Error(reason))
  if (job.runtime) retireInteractionEpoch(job.runtime.scope)
  if (job.dispatched && job.runtime && job.registration && !job.runtime.contents.isDestroyed()) {
    job.runtime.contents.send(IpcChannels.PluginActivationCancel, { requestId: job.id, registrationId: job.registration.id })
  } else finish(job)
  // A dispatched handler owns its slot until its actual ACK or runtime retirement.
}
/** 开发页整页重载只换文档、不换构建：尚未分发的打开请求等待新文档就绪。 */
function waitForReloadedDocument(job: Job, runtime: McpRuntime): Promise<void> | null {
  if (job.documentReloads || job.dispatched || job.cancelled || job.settled) return null
  const build = runtime.buildRevision
  const replacement = new Promise<void>((resolve, reject) => {
    let finished = false
    const clean = () => {
      job.settledListeners.delete(settled)
      job.controller.signal.removeEventListener('abort', aborted)
      if (timer) clearTimeout(timer)
    }
    const done = () => { if (!finished) { finished = true; clean(); resolve() } }
    const failed = (error: Error) => { if (!finished) { finished = true; clean(); reject(error) } }
    const settled = () => failed(new Error('Plugin activation cancelled'))
    const aborted = () => failed(job.controller.signal.reason instanceof Error ? job.controller.signal.reason : new Error('Plugin activation cancelled'))
    const timer = setTimeout(() => failed(new Error('Plugin runtime retired')), 15_000)
    timer.unref?.()
    job.settledListeners.add(settled)
    job.controller.signal.addEventListener('abort', aborted, { once: true })
    const check = () => {
      if (finished || job.settled) return clean()
      const next = pluginHost.getMcpRuntime(job.pluginId)
      if (!next || next.scope !== runtime.scope || next.documentEpoch <= runtime.documentEpoch) return
      if (next.buildRevision !== build || pluginRegistry.getBuildRevision(job.pluginId) !== build) return failed(new Error('Plugin runtime retired'))
      done()
    }
    // 退休通知只负责叫醒检查；真正确认新文档的是 getMcpRuntime 的当前文档校验。
    const off = pluginHost.onMcpRuntimeRetired(id => { if (id === job.pluginId) setTimeout(check, 0) })
    const previous = job.detach
    job.detach = () => { previous(); off() }
    check()
  })
  job.documentReloads = (job.documentReloads ?? 0) + 1
  job.documentReload = replacement
  return replacement
}
function waitReady(pluginId: string, runtime: McpRuntime, signal: AbortSignal): Promise<Registration> {
  return new Promise((resolve, reject) => {
    const callbacks = ready.get(pluginId) ?? new Set<() => void>()
    let offRetired = () => {}
    const clean = () => { callbacks.delete(check); if (!callbacks.size) ready.delete(pluginId); signal.removeEventListener('abort', abort); offRetired() }
    const abort = () => { clean(); reject(signal.reason ?? new Error('Activation cancelled')) }
    const check = () => {
      if (signal.aborted) return abort()
      if (!same(runtime, pluginHost.getMcpRuntime(pluginId))) { clean(); reject(new Error('Activation runtime replaced')); return }
      const registration = registrations.get(pluginId)
      if (registration && same(runtime, registration.runtime)) { clean(); resolve(registration) }
    }
    callbacks.add(check); ready.set(pluginId, callbacks)
    signal.addEventListener('abort', abort, { once: true })
    // 文档换代后新文档会重新注册；旧记录因代次不符被忽略，这里等待新记录到达。
    offRetired = pluginHost.onMcpRuntimeRetired(id => { if (id === pluginId) setTimeout(check, 0) })
    // 热实例可能同步就绪。先订阅再检查，确保同步完成也能注销退役监听。
    check()
  })
}

export interface ActivationOptions extends PluginEnterPayload {
  reason: PluginActivationReason
  entryId?: string
  enabled?: boolean
  guard?: () => boolean
  signal?: AbortSignal
  /** Host only: a verified settings action, never an automatic reconciliation or plugin message. */
  interactive?: boolean
  widgetPlacement?: WidgetPlacement
  /** 仅由全局按键回调提供，不读取插件 payload 的屏幕参数。 */
  shortcut?: ShortcutScreen
  onDispatch?: () => void
}

function afterActivationSettles(job: Job, kind: PluginActivationDispatch['kind'], options: ActivationOptions): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const clean = () => { clearTimeout(timer); job.settledListeners.delete(open); options.signal?.removeEventListener('abort', abort) }
    const abort = () => { clean(); reject(new Error('Plugin activation cancelled')) }
    const open = () => { clean(); resolve(invokePluginActivation(job.pluginId, kind, options)) }
    const timer = setTimeout(() => { clean(); reject(new Error('Plugin activation is busy')) }, 15_000)
    timer.unref?.()
    if (options.signal?.aborted) { abort(); return }
    job.settledListeners.add(open)
    options.signal?.addEventListener('abort', abort, { once: true })
  })
}

/** No placement changes occur here. Only a validated view result may be committed by the launcher. */
export function invokePluginActivation(pluginId: string, kind: PluginActivationDispatch['kind'], options: ActivationOptions): Promise<unknown> {
  const widget = pluginRegistry.getManifest(pluginId)?.features?.find(feature => feature.code === options.code)?.widget === true
  if (widget !== (options.reason === 'widget') || widget !== !!options.widgetPlacement || widget && kind !== 'command') return Promise.reject(new Error('Widget requires the native placement picker'))
  if (options.signal?.aborted || options.guard?.() === false) return Promise.reject(new Error('Plugin activation cancelled'))
  if (options.shortcut && (kind !== 'command' || options.reason !== 'shortcut' || !options.guard)) return Promise.reject(new Error('Invalid screen shortcut'))
  const foregroundCommand = kind === 'command' && !['mcp', 'launcher', 'index-sync', 'resident-restore', 'resident-setting'].includes(options.reason)
  // 托盘唤起也要等插件读完首屏设置，但执行期间仍持有非交互租约。
  const launcherCommand = kind === 'command' && options.reason === 'launcher'
  const running = jobs.get(pluginId)
  // 收起后快速重开时，旧卡片的取消回执可能尚未送达。等它真实释放槽位，再重新核对新请求。
  if (!stopping && running && ((running.kind === 'index-sync' && (foregroundCommand || launcherCommand))
    || (launcherCommand && running.cancelled && running.nonInteractive))) {
    return afterActivationSettles(running, kind, options)
  }
  if (stopping || running || jobs.size >= 4) return Promise.reject(new Error('Plugin activation is busy'))
  const existing = getRuntimeScope(pluginId)
  if (options.shortcut && existing && hasNonInteractiveLease(existing)) return Promise.reject(new Error('插件正在处理后台任务，请稍后重试'))
  // Never turn a live UI's concurrent save queue into a global read-only context.
  if (kind === 'index-sync' && existing && !isIndexSyncActivation(existing)) return Promise.reject(new Error('Index synchronization requires a dedicated hidden activation'))
  return new Promise((resolve, reject) => {
    const releaseActivity = acquirePluginActivity(pluginId, `activation:${randomUUID()}`, 'Plugin feature activation')
    let releaseInteraction = () => {}
    const job: Job = { id: randomUUID(), pluginId, kind, controller: new AbortController(), cancelled: false, dispatched: false, settled: false,
      resolve, reject, release: () => { releaseActivity(); releaseInteraction() }, releaseActivation: () => {}, detach: () => {}, settledListeners: new Set(), nonInteractive: options.reason === 'mcp' || options.reason === 'launcher' }
    jobs.set(pluginId, job)
    const abort = () => cancel(job, 'Plugin activation cancelled')
    options.signal?.addEventListener('abort', abort, { once: true })
    job.detach = () => options.signal?.removeEventListener('abort', abort)
    // 开发服务、依赖与构建各有取消和超时。页面的 15 秒就绪计时从真正开始加载时算起。
    const preparingDevView = kind === 'prepare-view' && pluginRegistry.isDevPlugin(pluginId)
    const startReadinessTimer = () => {
      job.timer = setTimeout(() => cancel(job, 'Plugin activation readiness timed out'), 15_000)
      job.timer.unref?.()
    }
    if (!preparingDevView) startReadinessTimer()
    void (async () => {
      try {
        const attachShortcut = options.shortcut && prepareShortcutScreen(options.shortcut, job.controller.signal,
          () => !job.settled && !job.cancelled && options.guard?.() === true)
        const resident = options.reason === 'resident-restore' || options.reason === 'resident-setting'
        const context = kind === 'index-sync' ? 'index-sync' : resident ? 'resident' : 'command'
        let runtime = await pluginHost.ensureRunningForActivation(pluginId, context, job.controller.signal)
        job.runtime = runtime
        if (job.cancelled || options.guard?.() === false) throw new Error('Plugin activation retired')
        if (preparingDevView) startReadinessTimer()
        if (job.nonInteractive) {
          if (hasNativeInteraction() || (!launcherCommand && getHostRpcCount(runtime.scope))) throw new Error('Plugin has pending native requests')
          job.releaseActivation = acquireActivation(runtime.scope, job.controller.signal, true)
          // 前台插件只在托盘命令和数据查询期间受限，返回时恢复原有交互资格。
          if (!launcherCommand || !pluginHost.isPluginForeground(pluginId)) pluginHost.restrictMcpInteraction(pluginId, runtime)
        }
        if (kind === 'index-sync' && !isIndexSyncActivation(runtime.scope)) throw new Error('Index synchronization context changed')
        let registration = await waitReady(pluginId, runtime, job.controller.signal)
        job.registration = registration
        if (job.documentReload) {
          await job.documentReload
          job.documentReload = undefined
          if (job.cancelled || options.guard?.() === false) throw new Error('Plugin activation retired')
          const reloaded = pluginHost.getMcpRuntime(pluginId)
          if (!reloaded || reloaded.scope !== runtime.scope) throw new Error('Plugin runtime retired')
          job.runtime = runtime = reloaded
          job.registration = registration = await waitReady(pluginId, reloaded, job.controller.signal)
        }
        if (job.cancelled || options.guard?.() === false || !same(job.runtime, pluginHost.getMcpRuntime(pluginId))) throw new Error('Plugin activation retired')
        // 首屏读取设置/历史可能早于视图准备或常驻命令。只在就绪时限内等普通请求，不接管原生对话框。
        const mayWaitForStartup = foregroundCommand || launcherCommand || kind === 'prepare-view' || (resident && !hasNativeInteraction())
        if (mayWaitForStartup && !(job.nonInteractive ? hasNativeInteraction() : hasNonInteractiveLease(job.runtime.scope)) && getHostRpcCount(job.runtime.scope)) {
          await Promise.race([whenHostRpcIdle(job.runtime.scope), new Promise<never>((_, reject) => {
            const abort = () => reject(new Error('Plugin activation cancelled'))
            if (job.controller.signal.aborted) abort()
            else job.controller.signal.addEventListener('abort', abort, { once: true })
          })])
          if (job.cancelled || options.guard?.() === false || !same(job.runtime, pluginHost.getMcpRuntime(pluginId))) throw new Error('Plugin activation retired')
        }
        // Do not interrupt an in-flight native dialog or a non-interactive MCP job.
        if ((job.nonInteractive ? hasNativeInteraction() : hasNonInteractiveLease(job.runtime.scope)) || kind !== 'index-sync' && getHostRpcCount(job.runtime.scope)) throw new Error('Plugin has pending native requests')
        if (!registration.handlers.has(kind)) {
          const preparedRuntime = job.runtime
          if (kind === 'prepare-view' && preparedRuntime) { setActivationContext(preparedRuntime.scope, context); finish(job); return }
          throw new Error(`Plugin has no ${kind} handler`)
        }
        const activeRuntime = job.runtime
        if (!activeRuntime) throw new Error('Plugin runtime retired')
        if (!job.nonInteractive) job.releaseActivation = acquireActivation(activeRuntime.scope, job.controller.signal)
        if (kind !== 'index-sync') {
          setActivationContext(activeRuntime.scope, context)
          if (resident) pluginHost.setResidentLease(pluginId, options.enabled !== false)
          if (options.widgetPlacement) releaseInteraction = grantWidgetOpen(activeRuntime.scope, options.widgetPlacement, job.controller.signal)
          else if (!job.nonInteractive && (!resident || options.interactive === true)) releaseInteraction = grantAuxiliaryInteraction(activeRuntime.scope, 60_000)
          if (attachShortcut) {
            const releaseGesture = releaseInteraction
            const releaseShortcut = attachShortcut(activeRuntime.scope)
            releaseInteraction = () => { releaseShortcut(); releaseGesture() }
          }
        }
        if (job.timer) clearTimeout(job.timer)
        const duration = kind === 'index-sync' ? 15_000 : 60_000
        job.timer = setTimeout(() => cancel(job, 'Plugin activation timed out'), duration)
        job.timer.unref?.()
        job.dispatched = true
        options.onDispatch?.()
        activeRuntime.contents.send(IpcChannels.PluginActivationDispatch, {
          requestId: job.id, registrationId: registration.id, kind, reason: options.reason, deadlineAt: Date.now() + duration,
          ...(options.shortcut ? { shortcutDisplayId: options.shortcut.display.id } : {}),
          code: options.code, type: options.type, payload: options.payload, input: options.input, entryId: options.entryId, enabled: options.enabled
        } satisfies PluginActivationDispatch)
      } catch (error) { finish(job, error instanceof Error ? error : new Error(String(error))) }
    })()
  })
}

export function commandOutcome(value: unknown): PluginCommandOutcome {
  if (value && typeof value === 'object' && (value as { type?: unknown }).type === 'done') return { type: 'done' }
  if (value && typeof value === 'object' && (value as { type?: unknown }).type === 'view') {
    const target = (value as { target?: unknown }).target
    if (target === 'shell' || target === 'quick') return { type: 'view', target }
  }
  throw new Error('Invalid plugin command outcome')
}

function desiredResident(pluginId: string): { enabled: boolean; code: string } | null {
  const manifest = pluginRegistry.getManifest(pluginId), declaration = manifest?.activation?.resident
  if (!declaration || !isPluginSettingKey(declaration.setting) || !pluginRegistry.isEnabled(pluginId)) return null
  // The boolean field may come from a declared settings section or solely from the
  // resident declaration itself (plugin-owned settings UI, no shell settings tab).
  const field = manifest.contributes?.settings?.flatMap(section => section.items).find(item => item.key === declaration.setting && ['switch', 'boolean', 'bool'].includes(item.type))
  if (!field && typeof declaration.default !== 'boolean') return null
  const fallbackDefault = field?.default ?? declaration.default
  const feature = manifest.features?.find(feature => feature.code === declaration.code)
  if (feature?.widget || feature?.activation?.type !== 'command') return null
  const settings = settingsStore.getPluginSettings(pluginId)
  const enabled = Object.hasOwn(settings, declaration.setting) ? settings[declaration.setting] === true : fallbackDefault === true
  return { enabled, code: declaration.code }
}

/** True when `key` is the plugin's declared resident setting (writable even without a settings section). */
export function isResidentSettingKey(pluginId: string, key: string): boolean {
  const declaration = pluginRegistry.getManifest(pluginId)?.activation?.resident
  return declaration?.setting === key && isPluginSettingKey(key)
}

function awaitSettlement(job: Job | undefined): Promise<void> {
  if (!job || job.settled) return Promise.resolve()
  return new Promise(resolve => {
    const finish = () => { clearTimeout(timer); job.settledListeners.delete(finish); resolve() }
    const timer = setTimeout(finish, 2000)
    timer.unref?.()
    job.settledListeners.add(finish)
  })
}

export function hasPluginActivation(pluginId: string): boolean { return jobs.has(pluginId) }

/**
 * 源码重载在改写开发态元数据前先等待进行中的激活结算：
 * dev server 冷启动自身写产物（子构建、缓存）会触发 source-change，
 * 若此时 re-register 使 buildRevision 过期，会把刚发起的激活判为 retired。
 * 就绪超时兜底 15s：分发后的 ACK 由结果链路结算，此处不做更长等待。
 */
export function awaitPluginActivation(pluginId: string): Promise<void> {
  const job = jobs.get(pluginId)
  if (!job || job.settled) return Promise.resolve()
  return new Promise(resolve => {
    const finish = () => { clearTimeout(timer); job.settledListeners.delete(finish); resolve() }
    const timer = setTimeout(finish, 15_000)
    timer.unref?.()
    job.settledListeners.add(finish)
  })
}

/** Trusted native settings only. A successful return means both the command and durable setting committed. */
export async function setResidentSettingFromUser(
  event: IpcMainInvokeEvent, pluginId: string, key: string, value: unknown,
  options: { guard?: () => boolean; signal?: AbortSignal } = {}
): Promise<boolean> {
  const declaration = pluginRegistry.getManifest(pluginId)?.activation?.resident
  if (declaration?.setting !== key) return false
  assertSurfaceSender(event, IpcChannels.ShellSetPluginSetting)
  const previous = desiredResident(pluginId), frame = event.senderFrame
  if (!previous || !frame || typeof value !== 'boolean' || !(pluginSettingsBridge.isWritableKey(pluginId, key) || isResidentSettingKey(pluginId, key))) throw new Error('Invalid resident setting')
  if (settingMutations.has(pluginId)) throw new Error('Resident setting is busy')
  const build = pluginRegistry.getBuildRevision(pluginId), sourceUrl = frame.url
  const fingerprint = () => {
    const settings = settingsStore.getPluginSettings(pluginId)
    return JSON.stringify([Object.hasOwn(settings, key), settings[key]])
  }
  const oldValue = fingerprint(), controller = new AbortController()
  let runtime: McpRuntime | undefined, dispatched = false, committed = false, committing = false, activationJob: Job | undefined
  let compensation: AbortController | undefined
  let releaseActivity = () => {}
  const releaseFocus = acquireQuickInteraction()
  const abort = () => controller.abort(new Error('Settings source retired or changed'))
  const navigate = (details: { isMainFrame: boolean }) => { if (details.isMainFrame) abort() }
  const ownerCurrent = () => pluginRegistry.isEnabled(pluginId) && pluginRegistry.getBuildRevision(pluginId) === build
    && (!runtime || same(runtime, pluginHost.getMcpRuntime(pluginId)))
  const current = () => {
    try {
      return !controller.signal.aborted && !event.sender.isDestroyed() && !frame.detached && event.sender.mainFrame === frame
        && frame.url === sourceUrl && ownerCurrent() && fingerprint() === oldValue
        && pluginSettingsBridge.isWritableKey(pluginId, key) && options.guard?.() !== false
    } catch { return false }
  }
  const requireCurrent = () => { if (!current()) { abort(); throw new Error('Settings source or value changed before commit') } }
  const offSettings = settingsStore.onPluginSettingChanged((id, changedKey) => {
    if (!committing && id === pluginId && changedKey === key && fingerprint() !== oldValue) { abort(); compensation?.abort() }
  })
  const offRegistry = pluginRegistry.onInstalledChanged(() => { if (!ownerCurrent()) { abort(); compensation?.abort() } })
  const offRuntime = pluginHost.onMcpRuntimeRetired(id => { if (id === pluginId && runtime) { abort(); compensation?.abort() } })
  event.sender.once('destroyed', abort)
  event.sender.on('render-process-gone', abort)
  event.sender.on('did-start-navigation', navigate)
  options.signal?.addEventListener('abort', abort, { once: true })
  if (options.signal?.aborted) abort()
  settingMutations.add(pluginId)
  try {
    requireCurrent()
    runtime = await pluginHost.ensureRunningForActivation(pluginId, 'resident', controller.signal)
    releaseActivity = runtime.scope.acquireActivity('Trusted resident setting mutation')
    requireCurrent()
    const pending = invokePluginActivation(pluginId, 'command', { reason: 'resident-setting', code: declaration.code, enabled: value,
      interactive: true, signal: controller.signal, guard: current, onDispatch: () => { dispatched = true } })
    activationJob = jobs.get(pluginId)
    const outcome = commandOutcome(await pending)
    if (outcome.type !== 'done') throw new Error('Resident setting must finish without presenting a primary view')
    requireCurrent()
    committing = true
    await settingsStore.setPluginSetting(pluginId, key, value)
    committed = true
    residentDesired.set(pluginId, { buildRevision: build, enabled: value })
    residentSettingChanges.delete(pluginId)
    stoppedResidents.delete(pluginId)
    return true
  } catch (error) {
    committing = false
    if (dispatched && !committed) {
      // Do not overwrite a newer setting, restart a retired runtime, or fake a cancellation ACK.
      await awaitSettlement(activationJob)
      const rollbackCurrent = () => !!runtime && ownerCurrent() && fingerprint() === oldValue
      if (rollbackCurrent()) {
        try {
          compensation = new AbortController()
          const outcome = commandOutcome(await invokePluginActivation(pluginId, 'command', { reason: 'resident-setting', code: declaration.code,
            enabled: previous.enabled, guard: rollbackCurrent, signal: compensation.signal }))
          if (outcome.type !== 'done') throw new Error('Resident compensation did not settle')
          if (rollbackCurrent()) residentDesired.set(pluginId, { buildRevision: build, enabled: previous.enabled })
        } catch (rollbackError) {
          logWarn('activation', `resident setting compensation ${pluginId}: ${String(rollbackError)}`)
          throw new Error(`${error instanceof Error ? error.message : String(error)}; resident state recovery was not confirmed`)
        }
      }
    }
    throw error
  } finally {
    settingMutations.delete(pluginId)
    offSettings(); offRegistry(); offRuntime()
    event.sender.removeListener('destroyed', abort)
    event.sender.removeListener('render-process-gone', abort)
    event.sender.removeListener('did-start-navigation', navigate)
    options.signal?.removeEventListener('abort', abort)
    releaseActivity(); releaseFocus()
    schedulePump()
  }
}

function schedulePump(delay = 100): void {
  if (pumping) { pumpRequested = true; return }
  if (stopping || pumpTimer) return
  pumpTimer = setTimeout(() => { pumpTimer = undefined; void pump() }, delay)
  pumpTimer.unref?.()
}

/** 仅延后自动补索引，保留常驻服务恢复和用户主动打开。直接打开文件或首页故障时也要最终恢复检索。 */
export function deferStartupIndexSync(): () => void {
  const resume = () => {
    if (indexWaitTimer !== timer) return
    clearTimeout(timer)
    indexWaitTimer = undefined
    schedulePump()
  }
  const timer = setTimeout(resume, 8000)
  timer.unref()
  indexWaitTimer = timer
  return resume
}

async function pump(): Promise<void> {
  if (pumping || stopping) return
  pumping = true
  let retry = false
  try {
    for (const descriptor of pluginRegistry.getInstalledDescriptors()) {
      if (stopping || !descriptor.enabled || pluginHost.isBlockedForOpen(descriptor.id) || jobs.has(descriptor.id) || settingMutations.has(descriptor.id)) continue
      const id = descriptor.id, resident = desiredResident(id)
      const reconciled = residentDesired.get(id)
      if (resident && stoppedResidents.get(id)?.buildRevision !== descriptor.buildRevision
        && (reconciled?.buildRevision !== descriptor.buildRevision || reconciled.enabled !== resident.enabled)) {
        const settingChange = residentSettingChanges.get(id)
        const stillDesired = () => pluginRegistry.getBuildRevision(id) === descriptor.buildRevision && residentSettingChanges.get(id) === settingChange && desiredResident(id)?.enabled === resident.enabled
        try {
          if (resident.enabled || getRuntimeScope(id)) {
            const outcome = commandOutcome(await invokePluginActivation(id, 'command', { reason: settingChange === undefined ? 'resident-restore' : 'resident-setting', code: resident.code, enabled: resident.enabled, guard: stillDesired }))
            if (outcome.type !== 'done') throw new Error('Resident restoration cannot present a primary view')
          }
          if (!stillDesired()) continue
          residentDesired.set(id, { buildRevision: descriptor.buildRevision, enabled: resident.enabled })
          pluginHost.setResidentLease(id, resident.enabled)
        } catch (error) {
          if (pluginHost.isBlockedForOpen(id) || !stillDesired()) continue
          logWarn('activation', `resident ${id}: ${String(error)}`)
          residentDesired.set(id, { buildRevision: descriptor.buildRevision, enabled: resident.enabled })
          pluginHost.setResidentLease(id, false)
        } finally {
          if (residentSettingChanges.get(id) === settingChange) residentSettingChanges.delete(id)
        }
      }
      if (indexWaitTimer) continue
      const scope = getRuntimeScope(id)
      if (scope && !isIndexSyncActivation(scope)) continue
      if (!descriptor.manifest.activation?.indexSync || !getLaunchIndexState(id).dirty) continue
      const state = getLaunchIndexState(id), key = `${descriptor.buildRevision}:${state.revision}`
      const attempts = synchronizedAttempts.get(id)
      const count = attempts?.key === key ? attempts.count : 0
      if (count >= 3 || jobs.has(id)) continue
      synchronizedAttempts.set(id, { key, count: count + 1 })
      try {
        const entries = await invokePluginActivation(id, 'index-sync', { reason: 'index-sync' })
        if (pluginRegistry.getBuildRevision(id) !== descriptor.buildRevision) throw new Error('Plugin changed during index synchronization')
        replaceLaunchIndex(id, entries, state.revision)
      } catch (error) { logWarn('launch-index', `sync ${id}: ${String(error)}`); retry ||= count < 2 }
    }
  } finally {
    pumping = false
    if (retry || pumpRequested) { pumpRequested = false; schedulePump(retry ? 5000 : 100) }
  }
}

export function registerPluginActivationHandlers(): void {
  if (registered) return
  registered = true
  initializeLaunchIndex()
  ipcMain.handle(IpcChannels.PluginActivationRegister, (event, input: unknown) => {
    let who: { pluginId: string; runtime: McpRuntime }
    try { who = identity(event) } catch (error) {
      // 旧文档迟到的注册请求：宿主代次已换，静默拒绝即可（详见 RetiredRuntimeError）。
      if (error instanceof RetiredRuntimeError) return { registrationId: '', retired: true }
      throw error
    }
    const { pluginId, runtime } = who
    if (!Array.isArray(input) || input.length > 3 || input.some(value => !['command', 'index-sync', 'prepare-view'].includes(value))) throw new Error('Invalid activation registration')
    const previous = registrations.get(pluginId)
    if (previous && same(previous.runtime, runtime)) throw new Error('Activation handlers already registered')
    const registration = { runtime, id: randomUUID(), handlers: new Set<string>(input) }
    registrations.set(pluginId, registration)
    for (const listener of ready.get(pluginId) ?? []) listener()
    schedulePump()
    return { registrationId: registration.id }
  })
  ipcMain.on(IpcChannels.PluginActivationResult, (event, result: PluginActivationResult) => {
    try {
      const { pluginId, runtime } = identity(event), job = jobs.get(pluginId)
      if (!job || !result || typeof result.ok !== 'boolean' || job.id !== result.requestId || job.registration?.id !== result.registrationId
        || !job.runtime || !same(job.runtime, runtime)) return
      if (Buffer.byteLength(JSON.stringify(result)) > 4 * 1024 * 1024 + 4096) throw new Error('Activation response budget exceeded')
      finish(job, result.ok ? undefined : new Error(String(result.error ?? 'Plugin activation failed').slice(0, 512)), result.value)
    } catch (error) { logWarn('activation', String(error)) }
  })
  pluginHost.onMcpRuntimeRetired((pluginId, reason) => {
    registrations.delete(pluginId)
    const job = jobs.get(pluginId)
    if (job) {
      // 开发页整页重载（如 Vite 依赖重优化）只换文档、不换构建。
      // 尚未分发的打开请求等待新文档就绪，不把这次换代当成启动失败。
      if (reason === 'navigation' && job.runtime && !job.dispatched && !job.settled && !job.cancelled) {
        const reload = waitForReloadedDocument(job, job.runtime)
        if (reload) {
          reload.catch(() => {})
          for (const listener of ready.get(pluginId) ?? []) listener()
          return
        }
      }
      cancel(job, 'Plugin runtime retired')
      if (job.nonInteractive && job.dispatched && job.runtime) {
        if (!job.detachRetirement) {
          const { contents, scope } = job.runtime
          job.detachRetirement = onDocumentRetired(contents, scope.signal, () => finish(job))
        }
      } else finish(job)
    }
    for (const listener of ready.get(pluginId) ?? []) listener()
    if (reason === 'close:update') residentDesired.delete(pluginId)
    else if (reason.startsWith('close:')) stoppedResidents.set(pluginId, { buildRevision: pluginRegistry.getBuildRevision(pluginId), disabled: !pluginRegistry.isEnabled(pluginId) })
    schedulePump()
  })
  pluginHost.onPluginUnblocked(() => schedulePump())
  onLaunchIndexDirty(() => schedulePump())
  pluginRegistry.onInstalledChanged(() => {
    for (const [id, state] of residentDesired) if (!pluginRegistry.isEnabled(id) || pluginRegistry.getBuildRevision(id) !== state.buildRevision) residentDesired.delete(id)
    for (const [id, state] of stoppedResidents) {
      if (!pluginRegistry.isEnabled(id)) state.disabled = true
      else if (state.disabled || pluginRegistry.getBuildRevision(id) !== state.buildRevision) stoppedResidents.delete(id)
    }
    schedulePump(1000)
  })
  settingsStore.onPluginSettingChanged((pluginId, key) => {
    if (pluginRegistry.getManifest(pluginId)?.activation?.resident?.setting !== key) return
    stoppedResidents.delete(pluginId); residentDesired.delete(pluginId); residentSettingChanges.set(pluginId, ++settingRevision); schedulePump()
  })
  app.once('before-quit', () => {
    stopping = true
    if (pumpTimer) clearTimeout(pumpTimer)
    if (indexWaitTimer) clearTimeout(indexWaitTimer)
    for (const job of jobs.values()) cancel(job, 'Application shutdown')
  })
  schedulePump(2000)
}
