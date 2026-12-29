/** 宿主启动受信后端时提供的上下文；原生路径不经普通插件页的桥暴露。 */
export interface PluginBackendContext {
  protocolVersion: 1
  pluginId: string
  appDataPath: string
  /** 当前插件各实例和常驻服务共享的私有后端目录。旧宿主可能缺失。 */
  pluginDataPath?: string
  allowLegacyHomeMigration?: boolean
  packagePath: string
  appExecPath: string
  pageOrigin: string | null
  extensionRoot: string
  /** `service` 表示这次进程是声明的常驻服务：没有页面实例，wcId 恒为 0。缺省为页面实例后端。 */
  mode?: 'service'
}

/** 常驻服务的清单声明：端口与监听范围由宿主校验，服务进程自己监听。 */
export interface PluginServiceDeclaration {
  /** 插件内唯一的服务标识，1–64 位字母、数字、`-`、`_`。 */
  name: string
  /** 按插件持久化的开关键；常驻必须是用户的显式选择，所以这项必填，缺省关闭。 */
  setting: string
  /** 1–65535；缺省时由服务自行决定端口并在就绪时上报。 */
  defaultPort?: number
  /** 为 true 时服务只允许监听回环地址；缺省 true。 */
  loopbackOnly?: boolean
}

export type PluginServiceState = 'stopped' | 'starting' | 'running' | 'failed'

export interface PluginServiceStatus {
  state: PluginServiceState
  /** 服务进程上报的实际监听地址；未运行时为空串。 */
  address: string
  /** 最近一次失败原因；没有失败时为空串。 */
  error: string
  /** 当前是否由用户开启（与 state 分开：开着但启动失败时 enabled 仍为 true）。 */
  enabled: boolean
  /** 最近一次状态变化的毫秒时间戳。 */
  updatedAt: number
}
