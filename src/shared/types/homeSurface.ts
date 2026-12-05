/** 可信壳用于回显和恢复的 Workspace 状态，不携带提供者的路径或设置。 */
export interface HomeSurfaceState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  generation: number
  message?: string
  recovery?: boolean
  route?: import('./workspace').WorkspaceRoute
}
