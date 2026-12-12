import type { InstallJobInfo } from '@shared/types/ipc/install'

export interface InstallProgressItem extends InstallJobInfo {
  step?: string
  error?: string
}
/** 安装浮层消费的进度与外观快照；不承担任务调度或安装权限判定。语言由宿主下发，浮层不读取设置。 */
export interface InstallSurfaceState {
  dragging: boolean
  jobs: InstallProgressItem[]
  /** 首帧、尺寸变化和收起共用视图代次；进度和配色更新不另起动画。 */
  presentation: { id: number; closing: boolean }
  theme: 'light' | 'dark'
  tokens: Record<string, string>
  animation: 'low' | 'medium' | 'high'
  locale: 'zh-CN' | 'en-US'
  appearance?: import('./appearance').ResolvedAppearance
}
