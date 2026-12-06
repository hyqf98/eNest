/** 安装任务所处的阶段；只有需要拉取与构建的仓库来源会经历前三个阶段 */
export type InstallPhase = 'clone' | 'dependencies' | 'build' | 'install'

/** 安装队列任务对外视图（active / waiting 列表项） */
export interface InstallJobInfo {
  step?: string
  id: string
  name: string
  progress: number
  status: 'queued' | 'active' | 'done' | 'failed'
  phase?: InstallPhase
  /** 任务可以被中止（仓库来源的克隆、依赖安装与构建有可终止的子进程）；拖入的安装包一旦开始解压不可中止 */
  cancellable?: boolean
  /** 最近若干行输出，仅仓库来源的任务产生；拖入安装包的任务没有日志 */
  log?: string[]
}
