import type { PluginLaunchMode } from './presentation'

/** Native window history uses screen DIP, with normal bounds even when maximized. */
export interface PluginWindowGeometry {
  bounds: { x: number; y: number; width: number; height: number }
  maximized?: boolean
  minimized?: boolean
  alwaysOnTop?: boolean
}

export interface DetachedWindowSession extends PluginWindowGeometry {
  mode: PluginLaunchMode
}

/** 会话恢复：单条已打开插件的轻量引用；缺省仍为主窗口 Tab。 */
export interface SessionTabRef {
  pluginId: string
  /** 显示名缓存；恢复时以已安装插件最新 name 为准 */
  title?: string
  detached?: DetachedWindowSession
  /** 上次悬浮窗的几何；只用于复现位置尺寸，悬浮窗本身不跨重启恢复。 */
  float?: PluginWindowGeometry
}
