/** 插件填写的路径基准：home=用户目录，data=该插件持久化目录，cwd=进程工作目录 */
export type PluginPathBase = 'home' | 'data' | 'cwd'

export interface PluginPathResolveInput {
  /** 用户输入或插件配置里的路径；支持 `~`、`~/x`、`./x` 与裸相对写法 */
  input: string
  /** 相对路径的基准，缺省 home（`./` 与裸相对路径都按此展开） */
  base?: PluginPathBase
}

export interface PluginPathResolveResult {
  /** 归一化后的绝对路径；解析失败为 null */
  path: string | null
  /** 输入是否本来就是绝对路径 */
  absolute: boolean
  /** 实际使用的基准目录（home / data / cwd 之一对应的绝对路径） */
  base: string
  /** 目标是否存在（只读探测，不创建） */
  exists: boolean
  /** 失败原因（面向用户，可直接展示） */
  error?: string
}
