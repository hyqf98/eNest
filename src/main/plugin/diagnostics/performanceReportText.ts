/** 性能诊断报告的中英文案；两种语言的结构完全对应，报告逻辑按同一组键取值。 */
import type { PerformanceCaptureStopReason } from '@shared/types/performanceCapture'

export interface ReportText {
  title: string
  /** 报告首行：生成时间与内存口径。 */
  preamble: (generatedAt: string, metrics: string) => string
  overview: string
  system: (platform: string, arch: string, cores: number, memory: string) => string
  versions: (app: string, electron: string, chromium: string, node: string) => string
  sampling: (startedAt: string, samples: number, failed: number, retainedKib: string) => string
  stopped: (reason: string, stoppedAt: string) => string
  plugins: { title: string; notes: string[]; headers: string[] }
  host: { title: string; notes: string[]; headers: string[] }
  detail: { title: string; notes: string[]; headers: string[] }
  sampleTitle: (index: number, time: string) => string
  /** 某个样本没有采到任何进程时的占位说明。 */
  noProcesses: string
  readFailed: string
  unmeasured: (count: number) => string
  shared: string
  hostOwner: string
  listSeparator: string
  stop: Record<PerformanceCaptureStopReason, string>
  kind: Record<string, string>
  metric: Record<string, string>
}

export const PERFORMANCE_REPORT_TEXT: Record<'zh' | 'en', ReportText> = {
  zh: {
    title: 'eNest 性能诊断记录',
    preamble: (generatedAt, metrics) => `生成于 ${generatedAt}。内存口径：${metrics}。`,
    overview: '概览',
    system: (platform, arch, cores, memory) => `系统：${platform} ${arch}，${cores} 个逻辑核心，${memory} MiB 内存`,
    versions: (app, electron, chromium, node) => `版本：eNest ${app}，Electron ${electron}，Chromium ${chromium}，Node ${node}`,
    sampling: (startedAt, samples, failed, retained) => `采样：${startedAt} 开始，共 ${samples} 个样本，${failed} 次采样失败，保留 ${retained} KiB`,
    stopped: (reason, stoppedAt) => `结束：${reason}（${stoppedAt}）`,
    plugins: {
      title: '各插件汇总',
      notes: [
        '按进程类型分组，内存单位 MiB，取所有样本的最小值、平均值和峰值；CPU 为单核百分比（100 表示占满一个核心），取平均值和峰值。',
        '按峰值内存从高到低排列。宿主的共享进程不归属到任何插件，见下面的宿主总览。'
      ],
      headers: ['插件', '进程类型', '进程数', '内存最小', '内存平均', '内存峰值', 'CPU 平均', 'CPU 峰值', '备注']
    },
    host: {
      title: '宿主总览',
      notes: [
        '每个样本一行。已测内存为所有进程之和；CPU 为全部进程合计的单核百分比，需要和上一个样本比较才能算出，所以第一个样本的 CPU 为空。',
        '标签页为「运行中 / 休眠」，占位为「未启动的标签 / 未实例化的独立窗」。',
        '主进程繁忙为主进程事件循环的占用比例；卡顿为事件循环延迟的 95 分位和最大值，单位毫秒，越小越好。'
      ],
      headers: ['#', '时间', '已测内存', '进程数', 'CPU', '标签页', '占位', '主进程繁忙%', '卡顿 95 分位', '最大卡顿', '备注']
    },
    detail: {
      title: '逐样本明细',
      notes: ['每个样本一张表，列出当时所有进程的内存与 CPU，按内存从高到低排列。共享进程单独标注，不归属到插件。'],
      headers: ['归属', '进程类型', 'PID', '内存口径', '内存', '常驻', 'CPU']
    },
    sampleTitle: (index, time) => `样本 ${index} 明细（${time}）`,
    noProcesses: '这个样本没有采到任何进程。',
    readFailed: '读取失败',
    unmeasured: count => `${count} 次未测到`,
    shared: '共享',
    hostOwner: '宿主',
    listSeparator: '、',
    stop: { manual: '手动停止', 'time-limit': '达到时长上限', 'sample-limit': '达到样本数上限', 'size-limit': '达到数据量上限', shutdown: '应用退出' },
    kind: { renderer: '界面进程', backend: '后台服务', development: '开发服务', runtime: '运行时', host: '宿主进程' },
    metric: { footprint: '内存占用', private: '私有内存', 'resident-swap': '常驻内存（含交换）', resident: '常驻内存', unavailable: '未测到' }
  },
  en: {
    title: 'eNest performance recording',
    preamble: (generatedAt, metrics) => `Generated ${generatedAt}. Memory metric: ${metrics}.`,
    overview: 'Overview',
    system: (platform, arch, cores, memory) => `System: ${platform} ${arch}, ${cores} logical cores, ${memory} MiB memory`,
    versions: (app, electron, chromium, node) => `Versions: eNest ${app}, Electron ${electron}, Chromium ${chromium}, Node ${node}`,
    sampling: (startedAt, samples, failed, retained) => `Sampling: started ${startedAt}, ${samples} samples, ${failed} failed, ${retained} KiB retained`,
    stopped: (reason, stoppedAt) => `Stopped: ${reason} (${stoppedAt})`,
    plugins: {
      title: 'Per-plugin summary',
      notes: [
        'Grouped by process type. Memory in MiB as minimum, average and peak across samples. CPU is one-core percent (100 = one full core), as average and peak.',
        'Sorted by peak memory. Shared host processes belong to no plugin; see the host overview below.'
      ],
      headers: ['Plugin', 'Process type', 'Processes', 'Min memory', 'Avg memory', 'Peak memory', 'Avg CPU', 'Peak CPU', 'Notes']
    },
    host: {
      title: 'Host overview',
      notes: [
        'One row per sample. Measured memory sums all processes. CPU is the one-core percent across all processes; it needs the previous sample to compare against, so the first sample has no CPU.',
        'Tabs shows live / hibernated. Placeholders shows cold tabs / detached windows not yet instantiated.',
        'Main busy is the main-process event-loop utilization. Lag is the event-loop delay 95th percentile and maximum in milliseconds; lower is better.'
      ],
      headers: ['#', 'Time', 'Measured memory', 'Processes', 'CPU', 'Tabs', 'Placeholders', 'Main busy %', 'Lag p95', 'Max lag', 'Notes']
    },
    detail: {
      title: 'Per-sample detail',
      notes: ['One table per sample listing every process with memory and CPU, sorted by memory. Shared processes are labelled and not attributed to a plugin.'],
      headers: ['Owner', 'Process type', 'PID', 'Metric', 'Memory', 'Resident', 'CPU']
    },
    sampleTitle: (index, time) => `Sample ${index} (${time})`,
    noProcesses: 'No processes were captured in this sample.',
    readFailed: 'read failed',
    unmeasured: count => `${count} unmeasured`,
    shared: 'shared',
    hostOwner: 'host',
    listSeparator: ', ',
    stop: { manual: 'manually stopped', 'time-limit': 'duration limit reached', 'sample-limit': 'sample limit reached', 'size-limit': 'size limit reached', shutdown: 'app shutdown' },
    kind: { renderer: 'renderer', backend: 'backend', development: 'development server', runtime: 'runtime', host: 'host process' },
    metric: { footprint: 'footprint', private: 'private', 'resident-swap': 'resident + swap', resident: 'resident', unavailable: 'unavailable' }
  }
}
