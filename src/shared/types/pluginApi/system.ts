import type { SystemPermissionKind, SystemPermissionSnapshot } from '@shared/types/plugin/permission'

/** sys.processes 条目 */
export type SysProcessInfo = {
  pid: number
  pcpu: number
  pmem: number
  /** 常驻内存（KB） */
  rss: number
  user: string
  command: string
}

/** sys.ports 条目 */
export type SysPortInfo = {
  command: string
  pid: number
  user: string
  protocol: string
  /** 监听地址（IPv4/IPv6 原样） */
  address: string
  port: number
  name: string
}

export type Unsubscribe = () => void

export interface LauncherTarget {
  id: string
  title: string
  kind: 'app' | 'plugin'
  icon?: string
}

/**
 * 系统权限入口（`enest.permission`）。
 * 系统授权由 macOS/Windows 直接管，插件只能查询状态和发起引导，不能代替用户点「允许」。
 */
export interface SystemPermissionApi {
  /** 只读查询：不弹说明框、不打开系统设置；后台与 MCP 调用也可用。 */
  status(kind: SystemPermissionKind): Promise<SystemPermissionSnapshot>
  /**
   * 主动请求：缺权限时由宿主弹说明框并引导打开系统设置，用户完成授权后返回最新状态。
   * 会弹窗，只能在用户亲手点击时调用；后台与 MCP 调用直接拒绝。
   */
  request(kind: SystemPermissionKind): Promise<SystemPermissionSnapshot>
}
