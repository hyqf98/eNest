/**
 * Windows 采集器。
 * 1. 处理器走 os.cpus()，和 macOS 一样两次求差，不起进程。
 * 2. 内存走 os.totalmem / freemem；缓存读不到，记为 null。
 * 3. 数据盘容量是一次 statfs 调用。
 * 这份实现未在 Windows 真机验证。
 * 常规一帧不起任何进程。
 */
import { statfs } from 'node:fs/promises'
import { cpus, freemem, totalmem } from 'node:os'
import process from 'node:process'
import type { CpuTimes, DiskCapacity, MemoryReading } from '@shared/types/performance'
import type { MetricsCollector } from './MetricsCollector'
import { sumCpuTimes } from './MetricsCollector'

export class WinMetricsCollector implements MetricsCollector {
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
