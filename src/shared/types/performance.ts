/**
 * 设置页「性能」tab 的实时帧：机器四项指标加每个插件的占用。
 * 速率与占用率都由主进程对相邻两帧的累计值求差得出；上一帧读不到或计数器回绕时该项为 null，界面显示「暂无」而不是 0。
 */
import type { PluginMemoryAlert } from './pluginMemory'

/** 处理器时间片，单位百分之一秒；占用率 = 1 − idle 增量 / 总增量 */
export interface CpuTimes {
  user: number
  nice: number
  sys: number
  idle: number
  irq: number
}

export interface MemoryReading {
  totalBytes: number
  usedBytes: number | null
  cachedBytes: number | null
}

/** 数据盘的总量与剩余 */
export interface DiskCapacity { totalBytes: number; freeBytes: number }

/** 单项指标的当前值与最近 60 帧的序列；value 为 null 表示这一帧该项读不到 */
export interface MetricSeries {
  /** 0 到 1，曲线按这个比例画浪高 */
  ratio: number | null
  /** 展示用文字的原始数值，单位由所在卡片决定 */
  value: number | null
  /** 时间上从旧到新，最后一项是当前帧；不足 60 帧时从左边留空（null）。存的是 0 到 1 的浪高 */
  series: Array<number | null>
  /** 和 series 一一对应的原始数值，鼠标悬停时显示「这一刻是多少」用 */
  values: Array<number | null>
}

/** 插件行展开后显示的一个进程；内存监控快照里那一行原样带过来 */
export interface PerformancePluginProcess {
  pid: number
  kind: 'renderer' | 'backend' | 'development' | 'runtime' | 'host'
  shared: boolean
  memoryBytes: number | null
  metric: 'footprint' | 'private' | 'resident-swap' | 'resident' | 'unavailable'
}

/** 插件占用列表的一行；内存来自内存监控快照，CPU 来自主进程对进程累计时间求差 */
export interface PerformancePluginRow {
  pluginId: string
  name: string
  status: 'idle' | 'running' | 'closing'
  canClose: boolean
  alert: PluginMemoryAlert
  /** 独占内存，字节 */
  memoryBytes: number | null
  sharedMemoryBytes: number | null
  /** 列表、排行和告警采用的已测内存下限。整组共享的开发服务仅计入应用总量。 */
  attributedMemoryBytes?: number
  /** 单核口径的百分比，可以超过 100；进程累计时间读不到时为 null */
  cpuOneCorePercent: number | null
  processCount: number
  /** 本次运行期内的内存峰值，字节；展开区显示 */
  peakMemoryBytes: number
  /** 读不到内存的进程数；展开区显示 */
  unmeasuredProcessCount: number
}

/**
 * 进程明细不随每秒的帧推送：它占一帧的约三成体积，却只在用户展开某一行时才看。
 * 展开时由页面按需从内存快照里取，见 PerformancePluginRow 在渲染端的使用处。
 */
export interface PerformancePluginProcess {
  pid: number
  kind: 'renderer' | 'backend' | 'development' | 'runtime' | 'host'
  shared: boolean
  memoryBytes: number | null
  metric: 'footprint' | 'private' | 'resident-swap' | 'resident' | 'unavailable'
}

/** 四张卡各自一条曲线，字段名就是卡的名字 */
export interface PerformanceCards {
  /** 处理器卡：eNest 自己（宿主加全部插件）占了整机处理器的百分之几，浪高是这个比例 */
  appCpu: MetricSeries
  /** 内存卡：eNest 自己的内存占整机物理内存的百分之几，浪高是这个比例 */
  appMemory: MetricSeries
  /** 整机负载卡：整机处理器占用比例，浪高是这个比例 */
  machineCpu: MetricSeries
  /**
   * 最重插件卡：每一帧「此刻最重的那个插件」的内存占 eNest 总内存的百分之几，浪高是这个比例。
   * 最重的人会换，所以这条曲线说的是「头号占用的份额」，不是某一个插件的走势；要看某个插件，去下面列表里看。
   */
  topPlugin: MetricSeries
}

/** 主进程每帧推给设置页的负载 */
export interface PerformanceFrame {
  sampledAt: number
  /** 用户配置的前台采样间隔，毫秒。 */
  intervalMs: number
  /** 从旧到新记录实际采样时间，不含曲线左侧占位。隐藏降频和切换档位时仍能准确显示读数时间。 */
  sampleTimes?: number[]
  cards: PerformanceCards
  /** 卡片大数字和对比行用的原始读数 */
  detail: {
    /** 机器的逻辑核数 */
    logicalCpuCount: number | null
    /** eNest 自己的处理器占用，单核口径的百分比（8 核满载是 800） */
    appCpuOneCorePercent: number | null
    /** 整机处理器占用，0 到 1 */
    machineCpuRatio: number | null
    /** eNest 自己用的内存（宿主加全部插件），字节 */
    appMemoryBytes: number | null
    machineMemoryTotalBytes: number | null
    machineMemoryUsedBytes: number | null
    /**
     * 整机已用里可以随时腾给程序用的部分（非活跃页、文件缓存）。
     * 没有它，「已用 78%」会看着像快满了；其实这里有 3 GB 随时可回收。Windows 读不到，为 null。
     */
    machineMemoryReclaimableBytes: number | null
    /** 此刻最重的插件；一个插件都没在运行时为 null */
    topPlugin: { pluginId: string; name: string; memoryBytes: number | null } | null
    /** 数据盘剩余与总量，30 秒刷新一次；卡片下面那行小字用 */
    diskCapacity: DiskCapacity | null
  }
  hostMemoryBytes: number | null
  appMemoryBytes: number | null
  plugins: PerformancePluginRow[]
  /** 整帧失败时的原因；单项失败只体现为该项 null */
  error?: string
}

/** 历史长度固定 60 个点；曲线覆盖多长时间由采样间隔决定（1 秒档一分钟，5 秒档五分钟） */
export const PERFORMANCE_HISTORY_LENGTH = 60
export const PERFORMANCE_INTERVAL_MS = 1000
/** 页面不可见时的采样间隔，不随用户配置变：看不见时没必要采得密 */
export const PERFORMANCE_HIDDEN_INTERVAL_MS = 5000
export const PERFORMANCE_DISK_CAPACITY_INTERVAL_MS = 30_000

/**
 * 性能页海浪的帧率偏好。
 * auto：跟随显示器刷新率，这是默认；30：固定 30 帧，省电；static：不流动，只在数据更新时画一帧。
 * 动画档位为低、或系统开了减少动态效果时，无论这里选什么都不流动。
 */
export type PerformanceWaveMode = 'auto' | '30' | 'static'
/** 采样间隔档位，单位秒。间隔越长每秒起的系统命令越少，曲线覆盖的时间也越长 */
export type PerformanceSampleInterval = 1 | 2 | 5
export const PERFORMANCE_SAMPLE_INTERVALS: readonly PerformanceSampleInterval[] = [1, 2, 5]
export interface PerformanceSettings {
  waveMode: PerformanceWaveMode
  sampleIntervalSeconds: PerformanceSampleInterval
}
/** 默认 2 秒：每秒起的系统命令减半，60 个点能看两分钟。用户明确选过别的档位就按他存的来，不迁移 */
export const DEFAULT_PERFORMANCE_SETTINGS: Readonly<PerformanceSettings> = { waveMode: 'auto', sampleIntervalSeconds: 2 }
const PERFORMANCE_WAVE_MODES: readonly PerformanceWaveMode[] = ['auto', '30', 'static']

export function normalizePerformanceSettings(value?: Partial<PerformanceSettings> | null): PerformanceSettings {
  const mode = value?.waveMode
  const interval = value?.sampleIntervalSeconds
  return {
    waveMode: PERFORMANCE_WAVE_MODES.includes(mode as PerformanceWaveMode) ? mode as PerformanceWaveMode : DEFAULT_PERFORMANCE_SETTINGS.waveMode,
    sampleIntervalSeconds: PERFORMANCE_SAMPLE_INTERVALS.includes(interval as PerformanceSampleInterval) ? interval as PerformanceSampleInterval : DEFAULT_PERFORMANCE_SETTINGS.sampleIntervalSeconds,
  }
}
