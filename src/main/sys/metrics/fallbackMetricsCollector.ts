/**
 * 兜底采集器：没有专门实现的平台上，三项读取都走 Node 内置接口，和 Windows 那份一样。
 */
import { statfs } from 'node:fs/promises'
import { cpus, freemem, totalmem } from 'node:os'
import process from 'node:process'
import type { CpuTimes, DiskCapacity, MemoryReading } from '@shared/types/performance'
import type { MetricsCollector } from './MetricsCollector'
import { sumCpuTimes } from './MetricsCollector'

export class FallbackMetricsCollector implements MetricsCollector {
  async readCpu(): Promise<CpuTimes | null> {
    try { return sumCpuTimes(cpus()) } catch { return null }
  }

  async readMemory(): Promise<MemoryReading | null> {
    try {
      const totalBytes = totalmem()
      return { totalBytes, usedBytes: Math.max(0, totalBytes - freemem()), cachedBytes: null }
    } catch { return null }
  }

  async readDiskCapacity(): Promise<DiskCapacity | null> {
    try {
      const stats = await statfs(process.execPath)
      return { totalBytes: stats.blocks * stats.bsize, freeBytes: stats.bavail * stats.bsize }
    } catch { return null }
  }
}
