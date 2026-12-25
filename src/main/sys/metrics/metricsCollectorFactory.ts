/**
 * 按平台选择采集器的工厂：唯一知道 process.platform 的地方。
 * 采集器的运行依赖只有 Node 内置模块，工厂在模块顶层就能定下实现，不需要异步初始化。
 */
import process from 'node:process'
import type { MetricsCollector } from './MetricsCollector'
import { FallbackMetricsCollector } from './fallbackMetricsCollector'
import { LinuxMetricsCollector } from './linuxMetricsCollector'
import { MacMetricsCollector } from './macMetricsCollector'
import { WinMetricsCollector } from './winMetricsCollector'

let current: MetricsCollector | undefined

export function selectMetricsCollector(platform: NodeJS.Platform = process.platform): MetricsCollector {
  switch (platform) {
    case 'darwin': return new MacMetricsCollector()
    case 'linux': return new LinuxMetricsCollector()
    case 'win32': return new WinMetricsCollector()
    // 其他平台仍能看处理器与内存（走 Node 内置接口），硬盘与网络速率标为不可用。
    default: return new FallbackMetricsCollector()
  }
}

/** 整个宿主共用一个采集器：平台采集器里有跨帧复用的缓存（硬盘容量、物理核数）。 */
export function getMetricsCollector(): MetricsCollector {
  current ??= selectMetricsCollector()
  return current
}
