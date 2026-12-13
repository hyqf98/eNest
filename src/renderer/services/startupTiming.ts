// 用当前渲染文档的单调时钟记录启动阶段；不能与主进程时戳直接相减。
type StartupPhase = 'appearance-hydrated' | 'splash-mounted' | 'workspace-prepared' | 'splash-done'

const recorded = new Set<StartupPhase>()

export function markStartupPhase(phase: StartupPhase): void {
  if (recorded.has(phase)) return
  recorded.add(phase)
  const mark = performance.mark(`enest:startup:${phase}`)
  if (import.meta.env.DEV) console.info(`[startup:renderer] ${phase} navigation+${mark.startTime.toFixed(1)}ms`)
}
