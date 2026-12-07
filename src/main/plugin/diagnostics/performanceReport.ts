/** 把一次性能采集的原始样本整理成人能读的 Markdown 报告：先看结论，再按需翻明细。 */
import type { PerformanceCaptureReport, PerformanceCaptureSample } from '@shared/types/performanceCapture'
import { PERFORMANCE_REPORT_TEXT, type ReportText } from './performanceReportText'

function mib(bytes: number | null | undefined): string {
  return bytes === null || bytes === undefined ? '—' : (bytes / 1048576).toFixed(1)
}
function cpu(percent: number | null | undefined): string {
  return percent === null || percent === undefined ? '—' : percent.toFixed(1)
}
function heading(label: string, notes: readonly string[] = []): string {
  return [`## ${label}`, ...notes.map(note => `> ${note}`), ''].join('\n')
}
/** Markdown 表格；单元格里的竖线和换行会破坏列结构，统一替换掉。 */
function table(headers: readonly string[], rows: string[][]): string {
  const cell = (value: string) => value.replace(/[|\r\n]+/g, ' ').trim() || '—'
  return [`| ${headers.map(cell).join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map(row => `| ${row.map(cell).join(' | ')} |`), ''].join('\n')
}

interface ProcessStat {
  pluginId: string
  kind: string
  samples: number
  min: number
  sum: number
  max: number
  cpuSum: number
  cpuSamples: number
  cpuMax: number
  unmeasured: number
  pids: Set<number>
}

/** 每个插件的每种进程类型一行；共享进程不归属到插件，只在宿主总览里体现。 */
function stats(samples: PerformanceCaptureSample[]): ProcessStat[] {
  const result = new Map<string, ProcessStat>()
  for (const sample of samples) {
    for (const process of sample.processes) {
      if (process.shared) continue
      for (const pluginId of process.pluginIds) {
        const key = `${pluginId}\u0000${process.kind}`
        let stat = result.get(key)
        if (!stat) { stat = { pluginId, kind: process.kind, samples: 0, min: Infinity, sum: 0, max: 0, cpuSum: 0, cpuSamples: 0, cpuMax: 0, unmeasured: 0, pids: new Set() }; result.set(key, stat) }
        stat.pids.add(process.pid)
        if (process.memoryBytes === null) { stat.unmeasured++; continue }
        stat.samples++
        stat.min = Math.min(stat.min, process.memoryBytes)
        stat.sum += process.memoryBytes
        stat.max = Math.max(stat.max, process.memoryBytes)
        if (process.cpuOneCorePercent !== null) { stat.cpuSum += process.cpuOneCorePercent; stat.cpuSamples++; stat.cpuMax = Math.max(stat.cpuMax, process.cpuOneCorePercent) }
      }
    }
  }
  return [...result.values()].sort((a, b) => b.max - a.max)
}

function overview(report: PerformanceCaptureReport, text: ReportText, when: (value: number | null) => string): string {
  const { metadata, state } = report
  return heading(text.overview, [
    text.system(metadata.platform, metadata.arch, metadata.logicalCpuCount, mib(metadata.totalMemoryBytes)),
    text.versions(metadata.appVersion, metadata.electronVersion, metadata.chromiumVersion, metadata.nodeVersion),
    text.sampling(when(state.startedAt), state.sampleCount, state.failedSamples, (state.retainedBytes / 1024).toFixed(1)),
    text.stopped(state.stopReason ? text.stop[state.stopReason] : '—', when(state.stoppedAt))
  ])
}

function pluginTable(samples: PerformanceCaptureSample[], text: ReportText): string {
  const rows = stats(samples).map(stat => [
    stat.pluginId, text.kind[stat.kind] ?? stat.kind, String(stat.pids.size),
    mib(stat.samples ? stat.min : null), mib(stat.samples ? stat.sum / stat.samples : null), mib(stat.samples ? stat.max : null),
    cpu(stat.cpuSamples ? stat.cpuSum / stat.cpuSamples : null), cpu(stat.cpuSamples ? stat.cpuMax : null),
    stat.unmeasured ? text.unmeasured(stat.unmeasured) : ''
  ])
  return heading(text.plugins.title, text.plugins.notes) + table(text.plugins.headers, rows)
}

function hostTable(samples: PerformanceCaptureSample[], text: ReportText, clock: (value: number) => string): string {
  const rows = samples.map((sample, index) => {
    const loop = sample.mainEventLoop
    return [
      String(index + 1), clock(sample.sampledAt),
      mib(sample.memory.measuredBytes), String(sample.memory.uniqueProcesses),
      cpu(sample.cpu.oneCorePercent), `${sample.host.live} / ${sample.host.hibernated}`,
      `${sample.host.coldShellTabs} / ${sample.host.lazyDetached}`,
      loop?.eventLoopUtilization ? (loop.eventLoopUtilization.utilization * 100).toFixed(0) : '—',
      loop?.delayMs.p95 == null ? '—' : loop.delayMs.p95.toFixed(1),
      loop?.delayMs.max == null ? '—' : loop.delayMs.max.toFixed(1),
      sample.memoryError ? text.readFailed : ''
    ]
  })
  return heading(text.host.title, text.host.notes) + table(text.host.headers, rows)
}

function sampleTables(samples: PerformanceCaptureSample[], text: ReportText, clock: (value: number) => string): string[] {
  return samples.map((sample, index) => {
    const title = heading(text.sampleTitle(index + 1, clock(sample.sampledAt)))
    if (!sample.processes.length) return title + `${text.noProcesses}\n\n`
    const rows = sample.processes
      .map(process => ({ process, memory: process.memoryBytes ?? process.residentBytes, owner: process.shared ? text.shared : process.pluginIds.join(text.listSeparator) || text.hostOwner }))
      .sort((a, b) => (b.memory ?? -1) - (a.memory ?? -1))
      .map(({ process, memory, owner }) => [
        owner, text.kind[process.kind] ?? process.kind, String(process.pid),
        text.metric[process.metric] ?? process.metric, mib(memory), mib(process.residentBytes), cpu(process.cpuOneCorePercent)
      ])
    return heading(text.sampleTitle(index + 1, clock(sample.sampledAt))) + table(text.detail.headers, rows)
  })
}

/** 单次采集的可读报告；原始样本仍留在内存中，需要机器可读的数据时再单独提供。 */
export function formatPerformanceReport(report: PerformanceCaptureReport, en: boolean): string {
  const text = PERFORMANCE_REPORT_TEXT[en ? 'en' : 'zh']
  const locale = en ? 'en-US' : 'zh-CN'
  const when = (value: number | null) => value === null ? '—' : new Date(value).toLocaleString(locale, { hour12: false })
  const clock = (value: number) => new Date(value).toLocaleTimeString(locale, { hour12: false })
  const metrics = [...new Set(report.samples.flatMap(sample => sample.processes.map(process => process.metric)))].map(metric => text.metric[metric] ?? metric)
  return [
    `# ${text.title}`, '',
    text.preamble(when(Date.now()), metrics.join(text.listSeparator)), '',
    overview(report, text, when),
    pluginTable(report.samples, text),
    hostTable(report.samples, text, clock),
    heading(text.detail.title, text.detail.notes),
    ...sampleTables(report.samples, text, clock)
  ].join('\n')
}
