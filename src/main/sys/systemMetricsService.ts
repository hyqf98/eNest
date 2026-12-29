/**
 * 性能帧的采样服务：对外唯一入口。按订阅者有无启停定时器，每帧做四件事：
 * 1. 通过策略接口读整机处理器的累计时间片，和上一帧求差得到整机占用。上一帧读不到或计数器回绕时为 null，不画成 0。
 * 2. 读 Electron 的进程指标和系统进程表，对进程累计 CPU 时间求差，按内存监控快照里的归属算出 eNest 自己的处理器占用和每个插件的占用。
 * 3. 把这一帧追加进主进程保留的 60 点历史，新订阅者先收到完整历史再接增量，切走再回来曲线不空白。
 * 4. 推给所有订阅者；一个订阅者都没有时停采，页面不可见时拉长到 5 秒保历史连续。
 * 采集策略由 metricsCollectorFactory 按 platform 选定，本文件不知道任何平台命令。
 */
import { app } from 'electron'
import { execFile } from 'node:child_process'
import { cpus } from 'node:os'
import process from 'node:process'
import { countsTowardPlugin, measuredPluginMemory, readPluginMemorySnapshot } from '@main/plugin/diagnostics/pluginMemoryMonitor'
import type { PluginMemorySnapshot } from '@shared/types/pluginMemory'
import { getMetricsCollector } from '@main/sys/metrics/metricsCollectorFactory'
import { logWarn } from '@main/logs/logService'
import { settingsStore } from '@main/settings/SettingsStore'
import {
  PERFORMANCE_DISK_CAPACITY_INTERVAL_MS, PERFORMANCE_HISTORY_LENGTH, PERFORMANCE_HIDDEN_INTERVAL_MS, PERFORMANCE_INTERVAL_MS,
  type CpuTimes, type DiskCapacity, type MetricSeries, type PerformanceFrame, type PerformancePluginRow,
} from '@shared/types/performance'

const PS_TIMEOUT_MS = 2_000
/** 进程累计时间两次读数之间身份不一致（PID 被复用）就不算，和性能采集里的口径一致 */
const IDENTITY_TOLERANCE_MS = 1_100

type Send = (frame: PerformanceFrame) => void
interface Subscriber { send: Send; isDestroyed: () => boolean }

/** 一帧算好的四个浪高，都是 0 到 1 的比例；历史序列从这里推 */
interface Point {
  sampledAt: number
  /** eNest 自己占整机处理器的比例 */
  appCpu: number | null
  /** eNest 自己占整机内存的比例 */
  appMemory: number | null
  /** 整机处理器占用比例 */
  machineCpu: number | null
  /** 此刻最重的插件占 eNest 总内存的比例 */
  topPlugin: number | null
}

interface ProcessCpu { seconds: number; startedAt: number }

let timer: ReturnType<typeof setTimeout> | undefined
let busy = false
let generation = 0
let hidden = false
/** 上一帧读到的整机处理器时间片和内存，求差用 */
let previous: { at: number; cpu: CpuTimes | null } | undefined
let diskCapacity: { at: number; value: DiskCapacity | null } | undefined
/** 从旧到新，长度不超过 PERFORMANCE_HISTORY_LENGTH */
const history: Point[] = []
const subscribers = new Map<number, Subscriber>()
const previousCpu = new Map<number, ProcessCpu>()
let lastErrorAt = 0
let logicalCpuCount: number | null = null

/** 两帧之间的占用率：1 − idle 增量 / 总增量。总增量不为正（休眠刚醒、计数器回绕）时返回 null */
export function cpuPercentBetween(before: CpuTimes, after: CpuTimes): number | null {
  const idle = after.idle - before.idle
  const total = after.user - before.user + (after.nice - before.nice) + (after.sys - before.sys) + idle + (after.irq - before.irq)
  if (!(total > 0)) return null
  return Math.max(0, Math.min(1, 1 - idle / total))
}

function push(point: Point): void {
  history.push(point)
  while (history.length > PERFORMANCE_HISTORY_LENGTH) history.shift()
}

/** 四张卡的浪高本来就是 0 到 1 的比例，直接用；这里只负责补齐左侧空位、带上原始值 */
function series(values: Array<number | null>): MetricSeries {
  const padding = PERFORMANCE_HISTORY_LENGTH - values.length
  const nulls: Array<number | null> = Array.from({ length: Math.max(0, padding) }, () => null)
  const filled = [...nulls, ...values]
  const last = values[values.length - 1] ?? null
  // 原始数值和浪高是同一个比例，悬停时按同一个位置取
  return { ratio: last, value: last, series: filled, values: filled }
}

/** ps 的 CPU 时间是「[日-][时:]分:秒.厘秒」，如 854:46.31 表示 854 分 46.31 秒；解析成秒 */
export function parsePsCpuTime(text: string): number | null {
  const matched = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d{2})(?:\.(\d+))?$/.exec(text.trim())
  if (!matched) return null
  const [, days, hours, minutes, seconds, fraction = '0'] = matched
  const value = Number(days ?? 0) * 86_400 + Number(hours ?? 0) * 3_600 + Number(minutes) * 60 + Number(seconds) + Number(fraction) / 10 ** fraction.length
  return Number.isFinite(value) ? value : null
}

/** time 是用户态与内核态的累计时间。固定语言和时区，避免日期或列宽随系统设置变化。 */
async function readProcessCpu(pids: number[]): Promise<Map<number, ProcessCpu>> {
  const result = new Map<number, ProcessCpu>()
  if (!pids.length || process.platform === 'win32') return result
  const stdout = await new Promise<string | null>(resolve => {
    execFile('/bin/ps', ['-o', 'pid=,lstart=,time=', '-p', pids.join(',')], {
      timeout: PS_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }
    }, (error, out) => resolve(error ? null : out))
  })
  if (!stdout) return result
  for (const line of stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(.+?\d{4})\s+(\S+)\s*$/.exec(line)
    if (!match) continue
    const startedAt = Date.parse(`${match[2]} UTC`)
    const seconds = parsePsCpuTime(match[3])
    if (Number.isFinite(startedAt) && seconds !== null) result.set(Number(match[1]), { seconds, startedAt })
  }
  return result
}

/**
 * 每插件 CPU：Electron 自家进程用 app.getAppMetrics() 的累计秒数，插件后端自己起的子进程用 ps 读。
 * 两种来源合并成「pid → 这一帧的单核百分比」，再按内存快照里的 pluginIds 归到插件。
 * 新出现的进程没有上一帧读数，这一帧不算（null），避免把开机以来的平均值当成瞬时值。
 */
function pluginCpu(snapshot: Readonly<PluginMemorySnapshot>, current: Map<number, ProcessCpu>, elapsedMs: number) {
  const byPid = new Map<number, number>()
  for (const [pid, row] of current) {
    const before = previousCpu.get(pid)
    previousCpu.set(pid, row)
    if (!before || Math.abs(before.startedAt - row.startedAt) >= IDENTITY_TOLERANCE_MS) continue
    const delta = row.seconds - before.seconds
    if (delta < 0 || !(elapsedMs > 0)) continue
    byPid.set(pid, (delta / (elapsedMs / 1000)) * 100)
  }
  for (const pid of previousCpu.keys()) if (!current.has(pid)) previousCpu.delete(pid)
  const byPlugin = new Map<string, number>()
  for (const item of snapshot.processes) {
    if (!countsTowardPlugin(item)) continue
    const percent = byPid.get(item.pid)
    const startedAt = current.get(item.pid)?.startedAt
    if (percent === undefined || startedAt === undefined || !item.startedAt || Math.abs(startedAt - item.startedAt) >= IDENTITY_TOLERANCE_MS) continue
    for (const pluginId of item.pluginIds) byPlugin.set(pluginId, (byPlugin.get(pluginId) ?? 0) + percent)
  }
  let appPercent: number | null = null
  for (const percent of byPid.values()) appPercent = (appPercent ?? 0) + percent
  return { byPlugin, appPercent }
}

async function sample(): Promise<void> {
  if (busy || subscribers.size === 0) return
  const run = generation
  busy = true
  try {
    const strategy = getMetricsCollector()
    const now = Date.now()
    const metrics = app.getAppMetrics()
    const refreshDisk = !diskCapacity || now - diskCapacity.at >= PERFORMANCE_DISK_CAPACITY_INTERVAL_MS
    const [cpu, memory, snapshot, disk] = await Promise.all([
      strategy.readCpu(), strategy.readMemory(), readPluginMemorySnapshot(false, metrics),
      refreshDisk ? strategy.readDiskCapacity() : undefined,
    ])
    if (run !== generation) return
    const electronPids = new Set(metrics.map(item => item.pid))
    const native = snapshot.processes.filter(item => !electronPids.has(item.pid) && item.startedAt)
    const processes = await readProcessCpu(native.map(item => item.pid))
    // 离开性能页时作废在途结果，不能把旧页面的读数写进新一轮历史。
    if (run !== generation) return
    // 内存快照可能比当前帧早几秒。系统复用 PID 时，不能把其他进程计入 eNest 总量。
    for (const item of native) {
      const row = processes.get(item.pid)
      if (row && Math.abs(row.startedAt - item.startedAt!) >= IDENTITY_TOLERANCE_MS) processes.delete(item.pid)
    }
    for (const item of metrics) {
      const seconds = item.cpu.cumulativeCPUUsage
      if (seconds !== undefined) processes.set(item.pid, { seconds, startedAt: item.creationTime })
    }
    if (disk !== undefined) diskCapacity = { at: now, value: disk }
    const elapsedMs = previous ? now - previous.at : 0
    const machineCpu = previous?.cpu && cpu ? cpuPercentBetween(previous.cpu, cpu) : null
    previous = { at: now, cpu }
    logicalCpuCount ??= safeLogicalCpuCount()

    // 快照只读一次：处理器、内存的归属和插件行都用它。进程明细不进帧，用户展开某一行时页面再按需取。
    const { byPlugin, appPercent } = pluginCpu(snapshot, processes, elapsedMs)
    const cores = logicalCpuCount ?? 1
    // eNest 占整机的比例：单核口径的百分比换成「占全部核心的比例」，800%（8 核满载）就是 100%
    const appCpuRatio = appPercent === null ? null : Math.max(0, Math.min(1, appPercent / 100 / cores))
    const machineTotal = memory?.totalBytes ?? 0
    const appMemoryRatio = snapshot.appMemoryBytes != null && machineTotal > 0 ? Math.max(0, Math.min(1, snapshot.appMemoryBytes / machineTotal)) : null

    // 与插件行、插件告警口径一致。只有共享开发服务在运行时，无法归属到具体插件。
    const measured = new Map(snapshot.plugins.map(plugin => [plugin.pluginId, measuredPluginMemory(plugin.processes)]))
    let top: PerformanceFrame['detail']['topPlugin'] = null
    for (const plugin of snapshot.plugins) {
      const bytes = measured.get(plugin.pluginId)!
      if (plugin.status !== 'idle' && bytes > (top?.memoryBytes ?? 0)) {
        top = { pluginId: plugin.pluginId, name: plugin.name, memoryBytes: bytes }
      }
    }
    const appTotal = snapshot.appMemoryBytes ?? 0
    const topRatio = top?.memoryBytes && appTotal > 0 ? Math.min(1, top.memoryBytes / appTotal) : null

    const point: Point = { sampledAt: now, appCpu: appCpuRatio, appMemory: appMemoryRatio, machineCpu, topPlugin: topRatio }
    push(point)
    // 隐藏时只留历史，重新显示会立即推送完整曲线。
    if (hidden) return

    const rows: PerformancePluginRow[] = snapshot.plugins.map(plugin => ({
      pluginId: plugin.pluginId, name: plugin.name, status: plugin.status, canClose: plugin.canClose, alert: plugin.alert,
      memoryBytes: plugin.memoryBytes, sharedMemoryBytes: plugin.sharedMemoryBytes,
      attributedMemoryBytes: measured.get(plugin.pluginId),
      cpuOneCorePercent: byPlugin.get(plugin.pluginId) ?? null, processCount: plugin.processCount,
      peakMemoryBytes: plugin.peakMemoryBytes, unmeasuredProcessCount: plugin.unmeasuredProcessCount,
    }))
    const frame: PerformanceFrame = {
      // 同时给出前台设置与实际采样时刻，覆盖隐藏降频和中途调整间隔。
      sampledAt: now, intervalMs: sampleIntervalMs(), sampleTimes: history.map(item => item.sampledAt),
      cards: {
        appCpu: series(history.map(item => item.appCpu)),
        appMemory: series(history.map(item => item.appMemory)),
        machineCpu: series(history.map(item => item.machineCpu)),
        topPlugin: series(history.map(item => item.topPlugin)),
      },
      detail: {
        logicalCpuCount,
        appCpuOneCorePercent: appPercent,
        machineCpuRatio: machineCpu,
        appMemoryBytes: snapshot.appMemoryBytes,
        machineMemoryTotalBytes: memory?.totalBytes ?? null,
        machineMemoryUsedBytes: memory?.usedBytes ?? null,
        machineMemoryReclaimableBytes: memory?.cachedBytes ?? null,
        topPlugin: top,
        diskCapacity: diskCapacity?.value ?? null,
      },
      hostMemoryBytes: snapshot.hostMemoryBytes, appMemoryBytes: snapshot.appMemoryBytes, plugins: rows,
    }
    broadcast(frame)
  } catch (error) {
    if (Date.now() - lastErrorAt > 60_000) { lastErrorAt = Date.now(); logWarn('performance', `sampling failed: ${String(error)}`) }
  } finally {
    busy = false
    if (run !== generation && subscribers.size) void sample()
    else schedule()
  }
}

function safeLogicalCpuCount(): number | null {
  try { const count = cpus().length; return count > 0 ? count : null } catch { return null }
}

function schedule(): void {
  if (timer) clearTimeout(timer)
  if (busy || subscribers.size === 0) { timer = undefined; return }
  // 每次排下一帧时现读间隔：设置一变就生效，不用再接一条「设置变了」的通知。读的是内存里的对象，很便宜。
  timer = setTimeout(() => { timer = undefined; void sample() }, hidden ? PERFORMANCE_HIDDEN_INTERVAL_MS : sampleIntervalMs())
  timer.unref?.()
}

/** 用户配置的采样间隔；读不到设置时退回 1 秒 */
function sampleIntervalMs(): number {
  try { return settingsStore.getPerformanceSettings().sampleIntervalSeconds * 1000 } catch { return PERFORMANCE_INTERVAL_MS }
}

function broadcast(frame: PerformanceFrame): void {
  for (const [id, subscriber] of subscribers) {
    // 页面已销毁（关闭、崩溃、重载）就自己摘掉订阅，不依赖界面主动退订
    if (subscriber.isDestroyed()) { unsubscribePerformance(id); continue }
    try { subscriber.send(frame) } catch { unsubscribePerformance(id) }
  }
}

/** 订阅：登记后立即采一帧（带完整历史），之后按间隔推。同一 webContents 重复订阅只保留最新一次。 */
export function subscribePerformance(id: number, send: Send, isDestroyed: () => boolean): void {
  subscribers.set(id, { send, isDestroyed })
  if (busy) return
  if (timer) clearTimeout(timer)
  timer = undefined
  void sample()
}

export function unsubscribePerformance(id: number): void {
  if (!subscribers.delete(id) || subscribers.size) return
  generation++
  previous = undefined
  previousCpu.clear()
  schedule()
}

/** 页面不可见时降频保历史连续；回到可见立即补一帧，曲线不出现空档 */
export function setPerformanceHidden(next: boolean): void {
  if (hidden === next) return
  hidden = next
  if (subscribers.size === 0) return
  if (!next) { if (timer) clearTimeout(timer); timer = undefined; void sample() }
  else schedule()
}

/** 退出时调用：停定时器、清订阅与历史，不让上一轮的累计值影响下一轮 */
export function stopPerformanceSampling(): void {
  generation++
  if (timer) clearTimeout(timer)
  timer = undefined
  subscribers.clear()
  previousCpu.clear()
  history.length = 0
  previous = undefined
  diskCapacity = undefined
}
