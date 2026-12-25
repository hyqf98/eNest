/**
 * 机器指标采集的策略接口：每种平台一个实现，采样服务只认这份契约。
 * 每项各自失败各自返回 null，一项读不到不影响同帧的其他项；占用率不在这里算，
 * 这里只给累计值或瞬时读数，由 systemMetricsService 对相邻两帧求差。
 * 新增平台只需实现这个接口并在 metricsCollectorFactory 登记一处。
 *
 * 四张指标卡只用到整机处理器、内存和数据盘容量三样，所以接口只有这三个读取。
 * 整机硬盘速率、网络速率和每个进程的网络曾经在这里，但对应的卡片已经去掉（对用户没有回答任何问题），一并删除。
 */
import type { CpuTimes, DiskCapacity, MemoryReading } from '@shared/types/performance'

export interface MetricsCollector {
  /** 处理器累计时间片；两次读数求差才是瞬时占用，单次读到的是开机以来的平均值 */
  readCpu(): Promise<CpuTimes | null>
  readMemory(): Promise<MemoryReading | null>
  /** 数据盘剩余与总量；容量变化很慢，调用方按 30 秒缓存 */
  readDiskCapacity(): Promise<DiskCapacity | null>
}

/** 把 os.CpuInfo[].times 累加成一份全机时间片；所有平台共用 */
export function sumCpuTimes(cores: ReadonlyArray<{ times: { user: number; nice: number; sys: number; idle: number; irq: number } }>): CpuTimes | null {
  if (!cores.length) return null
  const total: CpuTimes = { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 }
  for (const core of cores) {
    total.user += core.times.user
    total.nice += core.times.nice
    total.sys += core.times.sys
    total.idle += core.times.idle
    total.irq += core.times.irq
  }
  return total
}
