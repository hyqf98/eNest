import type { DevDebugStartResult } from '@shared/types/plugin/development'

/** 开发调试共用两个启动名额，直到页面就绪才释放。原生标签、圆轨和首页都能把下一项提到队首。 */
const START_LIMIT = 2
const PAGE_TIMEOUT_MS = 60_000

interface DebugStart {
  id: string
  start: (signal: AbortSignal) => Promise<void>
  controller: AbortController
  state: 'queued' | 'loading'
  result: Promise<DevDebugStartResult>
  resolve: (result: DevDebugStartResult) => void
  reject: (error: unknown) => void
  finishPage?: (error?: Error) => void
}

export class DevDebugQueue {
  private jobs = new Map<string, DebugStart>()
  private waiting: DebugStart[] = []
  private active = 0

  constructor(private changed: () => void) {}

  status(id: string) { return this.jobs.get(id)?.state }
  *statuses() {
    for (const [id, job] of this.jobs) yield [id, job.state] as const
  }
  pending(id: string) { return this.jobs.get(id)?.result }

  enqueue(id: string, start: DebugStart['start']): Promise<DevDebugStartResult> {
    const pending = this.jobs.get(id)
    if (pending) return pending.result
    let resolve!: DebugStart['resolve']
    let reject!: (error: unknown) => void
    const result = new Promise<DevDebugStartResult>((ok, fail) => { resolve = ok; reject = fail })
    const job: DebugStart = { id, start, result, resolve, reject, state: 'queued', controller: new AbortController() }
    this.jobs.set(id, job)
    this.waiting.push(job)
    this.pump()
    this.changed()
    return result
  }

  prioritize(id: string): void {
    const index = this.waiting.findIndex(job => job.id === id)
    if (index > 0) this.waiting.unshift(...this.waiting.splice(index, 1))
  }

  cancel(id: string): void {
    const job = this.jobs.get(id)
    if (!job) return
    this.jobs.delete(id)
    job.controller.abort()
    if (job.state === 'queued') this.waiting = this.waiting.filter(item => item !== job)
    job.finishPage?.()
    // 关闭是用户操作。正在执行的任务仍须等清理完成才能让出名额。
    job.resolve('cancelled')
  }

  /** 调用方在同一轮检查页面仍处于 opening，避免错过先于打开回执到达的就绪消息。 */
  waitForPage(id: string): Promise<void> {
    const job = this.jobs.get(id)
    if (!job) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => job.finishPage?.(new Error('插件页面加载超时，请重载后重试')), PAGE_TIMEOUT_MS)
      timer.unref()
      job.finishPage = error => {
        clearTimeout(timer)
        job.finishPage = undefined
        if (error) reject(error)
        else resolve()
      }
    })
  }

  pageFinished(id: string, error?: Error): void { this.jobs.get(id)?.finishPage?.(error) }

  private pump(): void {
    while (this.active < START_LIMIT && this.waiting.length) {
      const job = this.waiting.shift()!
      job.state = 'loading'
      this.active++
      void this.run(job)
    }
  }

  private async run(job: DebugStart): Promise<void> {
    try {
      await job.start(job.controller.signal)
      job.resolve('ready')
    } catch (error) {
      job.reject(error)
    } finally {
      if (this.jobs.get(job.id) === job) this.jobs.delete(job.id)
      this.active--
      this.pump()
      this.changed()
    }
  }
}
