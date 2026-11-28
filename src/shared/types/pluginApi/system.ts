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
