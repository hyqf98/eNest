export interface PluginMemoryMonitorSettings {
  enabled: boolean
  alertsEnabled: boolean
  warningThresholdMiB: number
}

export const DEFAULT_PLUGIN_MEMORY_MONITOR: Readonly<PluginMemoryMonitorSettings> = {
  enabled: true,
  alertsEnabled: true,
  warningThresholdMiB: 512
}

export function normalizePluginMemoryMonitor(value?: Partial<PluginMemoryMonitorSettings> | null): PluginMemoryMonitorSettings {
  const threshold = value?.warningThresholdMiB
  return {
    enabled: value?.enabled !== false,
    alertsEnabled: value?.alertsEnabled !== false,
    warningThresholdMiB: typeof threshold === 'number' && Number.isFinite(threshold)
      ? Math.max(128, Math.min(8192, Math.round(threshold)))
      : DEFAULT_PLUGIN_MEMORY_MONITOR.warningThresholdMiB
  }
}

export type PluginMemoryStatus = 'idle' | 'running' | 'closing'
export type PluginMemoryAlert = 'normal' | 'warning' | 'critical' | 'unavailable'
export type PluginProcessKind = 'renderer' | 'backend' | 'development' | 'runtime'

export interface PluginMemoryProcess {
  pid: number
  /** 进程启动时间，单位为 Unix 毫秒，用于区分 PID 复用；不可得时为空。 */
  startedAt?: number | null
  kind: PluginProcessKind | 'host'
  pluginIds: string[]
  shared: boolean
  memoryBytes: number | null
  residentBytes: number | null
  metric: 'footprint' | 'private' | 'resident-swap' | 'resident' | 'unavailable'
}

export interface PluginMemoryEntry {
  pluginId: string
  name: string
  status: PluginMemoryStatus
  canClose: boolean
  /** 共享进程的内存单独报告，不均摊到插件，也不计入独占值。 */
  memoryBytes: number | null
  sharedMemoryBytes: number | null
  peakMemoryBytes: number
  processCount: number
  unmeasuredProcessCount: number
  alert: PluginMemoryAlert
  processes: PluginMemoryProcess[]
}

export interface PluginMemorySnapshot {
  sampledAt: number | null
  intervalMs: number
  settings: PluginMemoryMonitorSettings
  totalMemoryBytes: number | null
  hostMemoryBytes: number | null
  sharedMemoryBytes: number | null
  /**
   * eNest 整体占用：宿主与全部插件进程按 PID 去重后的合计。
   * 与 totalMemoryBytes 的区别是它包含宿主自己的进程，用来回答「整个应用占多少」。
   */
  appMemoryBytes: number | null
  /** 系统总物理内存与当前可用内存，单位字节；用来把整体占用放回「整台机器」的尺度里看。 */
  systemTotalMemoryBytes: number | null
  systemFreeMemoryBytes: number | null
  unavailableProcessCount: number
  plugins: PluginMemoryEntry[]
  processes: PluginMemoryProcess[]
  error?: string
}
