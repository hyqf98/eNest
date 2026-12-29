/** 按插件和原生表面归属采集内存，区分诊断快照与按配置运行的内存提醒。 */
import { app, webContents } from 'electron'
import { freemem, totalmem } from 'node:os'
import { settingsStore } from '@main/settings/SettingsStore'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { pluginHost } from '@main/plugin/PluginHost'
import { homeSurfaceManager } from '@main/home/HomeSurfaceManager'
import { BUILT_IN_HOME_SOURCE } from '@main/home/homeContract'
import { getPluginOwnedProcesses } from '@main/plugin/pluginOwnedProcesses'
import { getRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { sampleProcessMemory } from '@main/plugin/diagnostics/pluginProcessMemory'
import { getMainWindow } from '@main/window/createShellWindow'
import { getNativeClipboardProcessId } from '@main/clipboard/nativeClipboard'
import { getBackgroundMemoryOwners } from '@main/plugin/pluginBackgroundRuntime'
import { getAuxiliaryMemoryOwners } from '@main/window/pluginAuxiliaryWindows'
import { showNotification } from '@main/window/notificationOverlay'
import { logWarn } from '@main/logs/logService'
import { normalizePluginMemoryMonitor, type PluginMemoryEntry, type PluginMemoryProcess, type PluginMemorySnapshot, type PluginProcessKind } from '@shared/types/pluginMemory'

const INTERVAL_MS = 5000
const MiB = 1024 * 1024
/** A same-level repeat needs both this cooldown and real growth beyond the last alerted footprint. */
const ALERT_COOLDOWN_MS = 15 * 60_000
/** Long-run repeat for usage that is high but stable and already alerted at this level. */
const ALERT_STABLE_COOLDOWN_MS = 6 * 60 * 60_000
const ALERT_REGROWTH_BYTES = 256 * MiB
const ALERT_REGROWTH_RATIO = 1.25
interface Ownership { pluginId: string; kind: PluginProcessKind; identity: string }
interface History { signature: string; peak: number; firstHighAt: number; lastAlert: number; lastAlertBytes: number; level: PluginMemoryEntry['alert'] }
interface AlertCandidate { entry: PluginMemoryEntry; record: History; measured: number }
const history = new Map<string, History>()
const trackedDescendants = new Map<number, { startedAt: number; owners: Ownership[] }>()
const noticeOwner = {}
let timer: ReturnType<typeof setTimeout> | undefined
let flight: { epoch: number; done: Promise<void> } | undefined
let active = false
let epoch = 0
let lastErrorAt = 0
let snapshot: PluginMemorySnapshot = emptySnapshot()

function preferences() { return settingsStore.getPluginMemoryMonitorSettings() }
/** 系统总内存与可用内存不依赖进程采样，空快照也给得出；读取失败时为空而不是 0。 */
function systemMemory(): Pick<PluginMemorySnapshot, 'systemTotalMemoryBytes' | 'systemFreeMemoryBytes'> {
  try { return { systemTotalMemoryBytes: totalmem(), systemFreeMemoryBytes: freemem() } }
  catch { return { systemTotalMemoryBytes: null, systemFreeMemoryBytes: null } }
}
function emptySnapshot(): PluginMemorySnapshot {
  return { sampledAt: null, intervalMs: INTERVAL_MS, settings: normalizePluginMemoryMonitor(), totalMemoryBytes: null,
    hostMemoryBytes: null, sharedMemoryBytes: null, appMemoryBytes: null, ...systemMemory(), unavailableProcessCount: 0, plugins: [], processes: [] }
}
function sumKnown(processes: PluginMemoryProcess[]): number | null {
  return processes.some(item => item.memoryBytes === null) ? null : processes.reduce((sum, item) => sum + item.memoryBytes!, 0)
}

/** 共享开发进程仍显示在明细和应用总量中，不能把整组开销记在每个插件名下。 */
export function countsTowardPlugin(item: PluginMemoryProcess): boolean {
  return item.kind !== 'development' || !item.shared
}

export function measuredPluginMemory(processes: PluginMemoryProcess[]): number {
  return processes.reduce((total, item) => total + (countsTowardPlugin(item) ? item.memoryBytes ?? 0 : 0), 0)
}

/**
 * 内存条目显示名。内置首页的归属标识是 `enest.builtin`，它不是已安装插件，
 * `pluginRegistry.get()` 查不到，直接回退成 id 会让界面出现一串西文标识。
 */
function displayName(pluginId: string): string {
  const registered = pluginRegistry.get(pluginId)?.name
  if (registered) return registered
  return pluginId === BUILT_IN_HOME_SOURCE ? '首页（内置主题）' : pluginId
}

function rendererOwners(workspaces = homeSurfaceManager.getMemoryOwners()) {
  return [...pluginHost.getMemoryOwners(), ...workspaces, ...getBackgroundMemoryOwners(), ...getAuxiliaryMemoryOwners()]
}

function rootsForSample(renderers = rendererOwners(), children = getPluginOwnedProcesses()): Map<number, Ownership[]> {
  const roots = new Map<number, Ownership[]>()
  const add = (pid: number, owner: Ownership) => {
    if (!Number.isInteger(pid) || pid <= 0) return
    const owners = roots.get(pid) ?? []
    if (!owners.some(item => item.pluginId === owner.pluginId && item.kind === owner.kind)) owners.push(owner)
    roots.set(pid, owners)
  }
  for (const owner of renderers) {
    const wc = webContents.fromId(owner.wcId)
    if (!wc || wc.isDestroyed()) continue
    try {
      add(wc.getOSProcessId(), { pluginId: owner.pluginId, kind: 'renderer', identity: `wc:${owner.wcId}` })
      for (const frame of wc.mainFrame.framesInSubtree) add(frame.osProcessId, { pluginId: owner.pluginId, kind: 'renderer', identity: `wc:${owner.wcId}` })
      const tools = wc.devToolsWebContents
      if (tools && !tools.isDestroyed()) add(tools.getOSProcessId(), { pluginId: owner.pluginId, kind: 'renderer', identity: `wc:${owner.wcId}` })
    } catch { /* Navigation may detach a frame during this sample. */ }
  }
  for (const child of children) add(child.pid, { pluginId: child.pluginId, kind: child.kind, identity: `${child.kind}:${child.generation ?? 'dev'}:${child.pid}` })
  return roots
}

function formatAmount(bytes: number): string {
  return bytes >= 1024 * MiB ? `${(bytes / (1024 * MiB)).toFixed(1)} GiB` : `${Math.round(bytes / MiB)} MiB`
}

/** A level-crossing sustained for two samples, or an escalation from a previously alerted warning. */
function shouldAlert(entry: PluginMemoryEntry, record: History, measured: number, now: number): boolean {
  if (entry.alert !== 'warning' && entry.alert !== 'critical') return false
  if (entry.status === 'closing') return false
  if (now - record.firstHighAt < INTERVAL_MS * 2) return false
  if (!record.lastAlert) return true
  if (entry.alert === 'critical' && record.level !== 'critical') return true
  if (now - record.lastAlert >= ALERT_STABLE_COOLDOWN_MS) return true
  const grown = measured >= Math.max(record.lastAlertBytes + ALERT_REGROWTH_BYTES, record.lastAlertBytes * ALERT_REGROWTH_RATIO)
  return now - record.lastAlert >= ALERT_COOLDOWN_MS && grown
}

/** One notification per sample cycle no matter how many plugins crossed their threshold. */
function alertCandidates(candidates: AlertCandidate[], now: number): void {
  if (!candidates.length) return
  const en = settingsStore.getLocale() === 'en-US'
  const critical = candidates.some(item => item.entry.alert === 'critical')
  let body: string
  if (candidates.length === 1) {
    const { entry, measured } = candidates[0]
    const developmentBytes = measuredPluginMemory(entry.processes.filter(item => item.kind === 'development'))
    const development = developmentBytes ? (en ? `, including ${formatAmount(developmentBytes)} for the development server` : `，其中开发服务占 ${formatAmount(developmentBytes)}`) : ''
    const includesShared = entry.processes.some(item => item.shared && countsTowardPlugin(item) && item.memoryBytes)
    const shared = includesShared ? (en ? ' (includes a shared process; attribution is not exclusive)' : '（含共享进程，不能全部归属于该插件）') : ''
    const action = entry.canClose ? (en ? 'close the plugin to release its resources.' : '关闭插件释放资源。')
      : (en ? 'switch themes to release its workspace.' : '切换主题释放首页资源。')
    body = en ? `${entry.name} is using ${formatAmount(measured)}${development}${shared}. Open Settings > Performance to inspect it, or ${action}`
      : `${entry.name} 当前占用 ${formatAmount(measured)}${development}${shared}。可到“设置 → 性能”查看详情，或${action}`
  } else {
    const sorted = [...candidates].sort((left, right) => right.measured - left.measured)
    const names = sorted.slice(0, 3).map(item => item.entry.name).join(en ? ', ' : '、')
    const top = formatAmount(sorted[0].measured)
    const rest = sorted.length - Math.min(sorted.length, 3)
    body = rest > 0
      ? (en ? `${sorted.length} plugins (${names} and ${rest} more) show high memory usage, peaking at ${top}. Open Settings > Performance to inspect or close them.`
        : `${names} 等 ${sorted.length} 个插件内存占用异常，最高 ${top}。可到“设置 → 性能”查看详情并关闭插件释放资源。`)
      : (en ? `${sorted.length} plugins (${names}) show high memory usage, peaking at ${top}. Open Settings > Performance to inspect or close them.`
        : `${names} 内存占用异常，最高 ${top}。可到“设置 → 性能”查看详情并关闭插件释放资源。`)
  }
  for (const { entry, measured } of candidates) {
    const largest = entry.processes.filter(countsTowardPlugin).sort((left, right) => (right.memoryBytes ?? 0) - (left.memoryBytes ?? 0)).slice(0, 12)
    const details = largest.map(item => `${item.pid}:${item.kind}:${item.metric}:${item.memoryBytes ?? 'unknown'}${item.shared ? ':shared' : ''}`)
    logWarn('plugin-memory', `${entry.pluginId}: ${formatAmount(measured)}, ${entry.alert}, processes=${entry.processCount}, largest=${details.join(',')}`)
  }
  try {
    showNotification(getMainWindow(), { title: en ? 'High plugin memory usage' : '插件内存占用异常', body,
      level: critical ? 'error' : 'warn', duration: 6000 }, { owner: noticeOwner, source: 'eNest' })
    for (const { record, entry, measured } of candidates) {
      record.lastAlert = now
      record.lastAlertBytes = measured
      record.level = entry.alert
    }
  } catch { /* A later sample retries when the shell notification surface is available. */
  }
}

async function collect(sampleEpoch: number, diagnostic: boolean, roots: Map<number, Ownership[]>, metrics: Electron.ProcessMetric[]): Promise<void> {
  let settings = preferences()
  if (!settings.enabled && !diagnostic) { history.clear(); trackedDescendants.clear(); snapshot = { ...emptySnapshot(), settings }; return }
  const runtimeGenerations = new Map([...roots.values()].flat().map(owner => [owner.pluginId, getRuntimeScope(owner.pluginId)?.owner.generation]))
  const clipboardPid = getNativeClipboardProcessId()
  const hostNativePids = new Set(clipboardPid ? [clipboardPid] : [])
  const samples = await sampleProcessMemory([...roots.keys(), ...trackedDescendants.keys(), ...metrics.map(item => item.pid), ...hostNativePids], 'tree')
  if (sampleEpoch !== epoch || (!active && !diagnostic)) return
  settings = preferences()
  if (!settings.enabled && !diagnostic) { history.clear(); trackedDescendants.clear(); snapshot = { ...emptySnapshot(), settings }; return }
  const workspaces = homeSurfaceManager.getMemoryOwners()
  const runtimeOwners = rendererOwners(workspaces)
  const currentRoots = rootsForSample(runtimeOwners)
  if (getNativeClipboardProcessId() !== clipboardPid) hostNativePids.clear()
  // Do not reattribute a late sample to a plugin instance that closed while the OS was sampling.
  for (const [pid, owners] of roots) roots.set(pid, owners.filter(owner => currentRoots.get(pid)?.some(current => current.pluginId === owner.pluginId && current.identity === owner.identity)))
  const byPid = new Map(samples.map(item => [item.pid, item]))
  const metricByPid = new Map(metrics.map(item => [item.pid, item]))
  const stalePids = new Set<number>()
  for (const row of samples) {
    if (row.startedAt || row.memoryBytes !== null) continue
    try { process.kill(row.pid, 0) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') stalePids.add(row.pid) }
  }
  for (const [pid, tracked] of trackedDescendants) {
    const current = byPid.get(pid)
    if (!current?.startedAt || current.startedAt !== tracked.startedAt) trackedDescendants.delete(pid)
  }
  const ownershipFor = (pid: number): Ownership[] => {
    let current = pid
    let previousOwners: Ownership[] | undefined
    const visited = new Set<number>()
    while (current > 0 && !visited.has(current)) {
      visited.add(current)
      const owners = roots.get(current)
      if (owners?.length) return owners
      // 工作区成员随时可以加入或离开，优先沿父链取本轮归属，只有父链断开才用历史记录。
      previousOwners ??= trackedDescendants.get(current)?.owners
      if (current === process.pid) break
      const child = byPid.get(current)
      const parent = child && byPid.get(child.parentPid)
      if (child?.startedAt && parent?.startedAt && child.startedAt < parent.startedAt) break
      current = child?.parentPid ?? 0
    }
    return previousOwners ?? []
  }
  const hostSharedPids = new Set<number>()
  const pluginContents = new Set(runtimeOwners.map(owner => owner.wcId))
  for (const wc of webContents.getAllWebContents()) {
    if (pluginContents.has(wc.id) || wc.isDestroyed()) continue
    try { for (const frame of wc.mainFrame.framesInSubtree) hostSharedPids.add(frame.osProcessId) } catch { /* detached frame */ }
  }
  const processes: PluginMemoryProcess[] = []
  for (const pid of new Set([...metricByPid.keys(), ...byPid.keys(), ...roots.keys()])) {
    if (stalePids.has(pid)) continue
    const owners = ownershipFor(pid)
    const metric = metricByPid.get(pid)
    if (!owners.length && !metric && !hostNativePids.has(pid)) continue
    const sample = byPid.get(pid)
    if (owners.length && sample?.startedAt && !currentRoots.has(pid)) trackedDescendants.set(pid, { startedAt: sample.startedAt, owners })
    const fallback = metric?.memory.workingSetSize
    const sameMetricProcess = !sample?.startedAt || !metric?.creationTime || Math.abs(sample.startedAt - metric.creationTime) < 1100
    const residentFallback = sameMetricProcess && Number.isFinite(fallback) && fallback! >= 0 ? fallback! * 1024 : null
    const memoryBytes = sample?.memoryBytes ?? residentFallback
    const residentBytes = sample?.residentBytes ?? residentFallback
    const pluginIds = [...new Set(owners.map(item => item.pluginId))].sort()
    processes.push({ pid, startedAt: sample?.startedAt || metric?.creationTime || null, kind: owners[0]?.kind ?? 'host', pluginIds, shared: pluginIds.length > 1 || (pluginIds.length > 0 && hostSharedPids.has(pid)),
      memoryBytes, residentBytes, metric: sample?.memoryBytes != null ? sample.metric : memoryBytes !== null ? 'resident' : 'unavailable' })
  }
  const now = Date.now()
  const byPlugin = new Map<string, PluginMemoryProcess[]>()
  for (const item of processes) {
    for (const id of item.pluginIds) {
      const owned = byPlugin.get(id)
      if (owned) owned.push(item)
      else byPlugin.set(id, [item])
    }
  }
  const ids = new Set([...runtimeOwners.map(owner => owner.pluginId), ...byPlugin.keys()])
  const alertQueue: AlertCandidate[] = []
  const plugins: PluginMemoryEntry[] = [...ids].map(pluginId => {
    const owned = byPlugin.get(pluginId) ?? []
    const exclusive = owned.filter(item => !item.shared), shared = owned.filter(item => item.shared)
    const memoryBytes = sumKnown(exclusive), sharedMemoryBytes = sumKnown(shared)
    const status = pluginHost.isClosing(pluginId) ? 'closing' as const : 'running' as const
    const generation = runtimeGenerations.get(pluginId)
    const signature = generation === undefined
      ? owned.map(item => `${item.pid}:${byPid.get(item.pid)?.startedAt ?? metricByPid.get(item.pid)?.creationTime ?? 0}`).sort().join('|')
      : `runtime:${generation}`
    const old = history.get(pluginId)
    const record: History = old?.signature === signature ? old : {
      signature, peak: old?.peak ?? 0, firstHighAt: old?.firstHighAt ?? 0, lastAlert: old?.lastAlert ?? 0, lastAlertBytes: old?.lastAlertBytes ?? 0, level: old?.level ?? 'normal'
    }
    const measured = measuredPluginMemory(owned)
    const threshold = settings.warningThresholdMiB * MiB
    const alertLevel = measured >= Math.max(threshold * 2, 1024 * MiB) ? 'critical' as const
      : measured >= threshold ? 'warning' as const : owned.some(item => countsTowardPlugin(item) && item.memoryBytes === null) ? 'unavailable' as const : 'normal' as const
    record.peak = Math.max(record.peak, measured)
    record.firstHighAt = alertLevel === 'warning' || alertLevel === 'critical' ? record.firstHighAt || now : 0
    if (alertLevel === 'normal') record.level = 'normal'
    const entry: PluginMemoryEntry = { pluginId, name: displayName(pluginId), status,
      canClose: !workspaces.some(owner => owner.pluginId === pluginId), memoryBytes, sharedMemoryBytes,
      peakMemoryBytes: record.peak, processCount: owned.length, unmeasuredProcessCount: owned.filter(item => item.memoryBytes === null).length,
      alert: alertLevel, processes: owned }
    if (settings.enabled && settings.alertsEnabled && shouldAlert(entry, record, measured, now)) alertQueue.push({ entry, record, measured })
    history.set(pluginId, record)
    return entry
  }).sort((left, right) => measuredPluginMemory(right.processes) - measuredPluginMemory(left.processes) || left.name.localeCompare(right.name))
  if (alertQueue.length) alertCandidates(alertQueue, now)
  for (const id of history.keys()) if (!ids.has(id)) history.delete(id)
  snapshot = { sampledAt: now, intervalMs: INTERVAL_MS, settings, totalMemoryBytes: sumKnown(processes.filter(item => item.pluginIds.length > 0)),
    hostMemoryBytes: sumKnown(processes.filter(item => item.pluginIds.length === 0)), sharedMemoryBytes: sumKnown(processes.filter(item => item.shared)),
    // 整体占用：processes 已按 PID 去重，直接全量求和就是「宿主 + 插件」的真实总量。
    // 共享进程只出现一次，不会因为被多个插件引用而重复计入。
    appMemoryBytes: sumKnown(processes),
    // 可用内存每次采样重新读：它是整台机器的瞬时值，缓存起来会越放越旧。
    ...systemMemory(),
    unavailableProcessCount: processes.filter(item => item.memoryBytes === null).length, plugins, processes }
}

type SampleMode = 'passive' | 'inspect' | 'diagnostic'
async function sample(mode: SampleMode, metrics?: Electron.ProcessMetric[]): Promise<void> {
  const sampleEpoch = epoch
  if (flight) {
    if (flight.epoch === sampleEpoch) return flight.done
    await flight.done
    if (sampleEpoch === epoch) return sample(mode)
    return
  }
  const onError = (error: unknown) => {
    if (sampleEpoch !== epoch || (!active && mode !== 'diagnostic')) return
    snapshot = { ...snapshot, settings: preferences(), error: String(error).slice(0, 300) }
    if (Date.now() - lastErrorAt > 60_000) { lastErrorAt = Date.now(); logWarn('plugin-memory', `sampling failed: ${String(error)}`) }
  }
  try {
    const renderers = rendererOwners(), children = getPluginOwnedProcesses()
    if (mode === 'passive' && !renderers.length && !children.length && !trackedDescendants.size) {
      history.clear()
      if (snapshot.plugins.length || snapshot.error) snapshot = emptySnapshot()
      return
    }
    const done = collect(sampleEpoch, mode === 'diagnostic', rootsForSample(renderers, children), metrics ?? app.getAppMetrics())
      .catch(onError).finally(() => { flight = undefined })
    flight = { epoch: sampleEpoch, done }
    return done
  } catch (error) { onError(error) }
}
function schedule(loopEpoch: number, delay = INTERVAL_MS): void {
  if (!active || loopEpoch !== epoch) return
  // 性能页或手动刷新刚取过完整快照时，从那次采样起算下一轮，避免连续启动两个进程扫描。
  timer = setTimeout(() => {
    const age = Date.now() - (snapshot.sampledAt ?? 0)
    if (age >= 0 && age < INTERVAL_MS) { schedule(loopEpoch, INTERVAL_MS - age); return }
    void sample('passive').finally(() => schedule(loopEpoch))
  }, delay)
  timer.unref?.()
}
export function startPluginMemoryMonitor(): void {
  if (active) return
  active = true
  const loopEpoch = ++epoch
  void sample('passive').finally(() => schedule(loopEpoch))
}
export function stopPluginMemoryMonitor(): void {
  active = false; epoch++
  if (timer) clearTimeout(timer)
  timer = undefined; history.clear(); trackedDescendants.clear(); snapshot = emptySnapshot()
}

/**
 * Follow the persisted switch instead of sampling forever. A disabled monitor costs
 * nothing per interval; the sampler keeps running while enabled so the UI stays live
 * and the preference survives restarts without a settings read on the hot path.
 */
export function applyPluginMemoryMonitorSetting(): void {
  if (preferences().enabled) startPluginMemoryMonitor()
  else stopPluginMemoryMonitor()
}
export async function refreshPluginMemoryAfterClose(): Promise<void> {
  if (flight) await flight.done
  if (active) await sample('passive')
}

/** 同一帧复用 Electron 的进程指标。快照整份替换，主进程只读消费者可以直接取用。 */
export async function readPluginMemorySnapshot(force = false, metrics?: Electron.ProcessMetric[]): Promise<Readonly<PluginMemorySnapshot>> {
  const settings = preferences()
  if (active && (force || !snapshot.sampledAt || Date.now() - snapshot.sampledAt >= INTERVAL_MS || settings.enabled !== snapshot.settings.enabled)) await sample('inspect', metrics)
  return { ...snapshot, settings }
}

export async function getPluginMemorySnapshot(force = false): Promise<PluginMemorySnapshot> {
  return structuredClone(await readPluginMemorySnapshot(force))
}

/** Explicit bounded recording may sample even with alerts disabled, without changing preferences. */
export async function getPluginMemoryDiagnosticSnapshot(): Promise<PluginMemorySnapshot> {
  if (flight) await flight.done
  if (!snapshot.sampledAt || snapshot.error || Date.now() - snapshot.sampledAt > 1000) await sample('diagnostic')
  return structuredClone(snapshot)
}
