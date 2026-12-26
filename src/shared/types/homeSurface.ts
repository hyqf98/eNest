/** 可信壳用于回显和恢复的 Workspace 状态，不携带提供者的路径或设置。 */
export interface HomeSurfaceState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  generation: number
  message?: string
  recovery?: boolean
  route?: import('./workspace').WorkspaceRoute
}

/** 主窗私有的启动状态与恢复动作，仅在可信壳及其宿主控制器间传递。 */
export type ShellStartupState = 'ready' | 'recovery' | 'render-error'
export type HomeRetryTarget = 'current' | 'builtin'

/** 内置首页只上报失败阶段。原始异常、文件路径和页面内容不通过这个入口传递。 */
export type HomeFailureStage = 'appearance' | 'startup' | 'render'
