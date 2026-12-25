/**
 * macOS 采集器。
 * 1. 处理器走 os.cpus()，不起进程；两次读数求差才是瞬时占用。
 * 2. 内存明细只读 vm_stat 的页统计。已用 = 总量减去空闲、非活跃和推测页。
 * 3. 数据盘容量是一次 statfs 调用，不起进程。
 */
import { statfs } from 'node:fs/promises'
import { cpus, totalmem } from 'node:os'
import process from 'node:process'
import type { CpuTimes, DiskCapacity, MemoryReading } from '@shared/types/performance'
import type { MetricsCollector } from './MetricsCollector'
import { sumCpuTimes } from './MetricsCollector'
import { matchNumber, run } from './collectorRuntime'

export class MacMetricsCollector implements MetricsCollector {
  async readCpu(): Promise<CpuTimes | null> {
    try { return sumCpuTimes(cpus()) } catch { return null }
  }

  /** 已用 = 总量减去空闲、非活跃和推测页；非活跃页算作可回收缓存 */
  async readMemory(): Promise<MemoryReading | null> {
    const totalBytes = totalmem()
    const vmStat = await run('/usr/bin/vm_stat', [], 1_500)
    const reading: MemoryReading = { totalBytes, usedBytes: null, cachedBytes: null }
    const text = vmStat.ok ? vmStat.stdout : ''
    if (text) {
      const pageSize = matchNumber(/page size of (\d+) bytes/, text) ?? 4096
      const pages = (label: string): number => matchNumber(new RegExp(`^Pages ${label}:\\s+(\\d+)\\.`, 'm'), text) ?? 0
      reading.cachedBytes = (pages('inactive') + pages('speculative')) * pageSize
      reading.usedBytes = Math.max(0, totalBytes - pages('free') * pageSize - reading.cachedBytes)
    }
    return reading
  }

  async readDiskCapacity(): Promise<DiskCapacity | null> {
    try {
      const stats = await statfs(process.execPath)
      return { totalBytes: stats.blocks * stats.bsize, freeBytes: stats.bavail * stats.bsize }
    } catch { return null }
  }
}
