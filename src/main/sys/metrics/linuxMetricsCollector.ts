/**
 * Linux 采集器：全部读 /proc 下的系统文件，不起任何进程。
 * 1. 处理器读 /proc/stat 第一行（cpu 开头的是全机汇总）。
 * 2. 内存读 /proc/meminfo，已用 = 总量 − 空闲 − 缓冲 − 缓存。
 * 3. 数据盘容量是一次 statfs 调用。
 * 这份实现照搬任务管理器插件，那边标注了只有 macOS 实测过；本文件同样未在真机验证。
 */
import { statfs } from 'node:fs/promises'
import process from 'node:process'
import type { CpuTimes, DiskCapacity, MemoryReading } from '@shared/types/performance'
import type { MetricsCollector } from './MetricsCollector'
import { readTextFile } from './collectorRuntime'

export class LinuxMetricsCollector implements MetricsCollector {
  async readCpu(): Promise<CpuTimes | null> {
    const text = await readTextFile('/proc/stat')
    if (!text) return null
    // 形如「cpu  user nice system idle iowait irq softirq steal guest guest_nice」
    const columns = text.split('\n')[0]?.trim().split(/\s+/) ?? []
    if (columns[0] !== 'cpu' || columns.length < 5) return null
    const [user, nice, sys, idle, irq = 0] = columns.slice(1).map(Number)
    if ([user, nice, sys, idle].some(value => !Number.isFinite(value))) return null
    return { user, nice, sys, idle, irq }
  }

  async readMemory(): Promise<MemoryReading | null> {
    const text = await readTextFile('/proc/meminfo')
    if (!text) return null
    const kb = (key: string): number | null => {
      const matched = new RegExp(`^${key}:\\s+(\\d+) kB$`, 'm').exec(text)?.[1]
      return matched === undefined ? null : Number(matched) * 1024
    }
    const total = kb('MemTotal')
    if (total === null) return null
    const free = kb('MemFree') ?? 0
    const buffers = kb('Buffers') ?? 0
    const cached = kb('Cached') ?? 0
    return {
      totalBytes: total,
      usedBytes: Math.max(0, total - free - buffers - cached),
      cachedBytes: buffers + cached,
    }
  }

  async readDiskCapacity(): Promise<DiskCapacity | null> {
    try {
      const stats = await statfs(process.execPath)
      return { totalBytes: stats.blocks * stats.bsize, freeBytes: stats.bavail * stats.bsize }
    } catch { return null }
  }
}
