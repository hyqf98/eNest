/** 代理类型：自动跟随系统 / 直连 / 指定主机端口 */
export type ProxyType = 'system' | 'none' | 'http'

/** 代理配置；type=none 或缺省表示直连 */
export interface ProxyConfig {
  type: ProxyType
  /** http 主机名或 IP */
  host?: string
  /** http 端口 */
  port?: number
}
