/** 插件本地开发使用的包管理器：package.json enest 段声明，或锁文件自动检测；兜底 npm。 */
export type DevPackageManager = 'npm' | 'yarn' | 'pnpm' | 'bun'

/**
 * 宿主自动识别的开发形态，只用于展示与提示，不是可切换的开发模式。
 * static 直接预览源码，build 从本地构建产物预览。
 */
export type DevPluginKind = 'vite' | 'next' | 'nuxt' | 'webpack' | 'custom' | 'static' | 'build'

/** 可信开发者页以本次启动的回执计数，关闭排队项也会结束等待。 */
export type DevDebugStartResult = 'ready' | 'cancelled'

/** package.json `enest` 段的命令声明（dev / build 共用形状）；壳子只解析执行，不预设工具链。 */
export interface EnestCommandConfig {
  /** 独立工具命令。启动开发服务时，`{port}` 替换为本次分配的实际端口。 */
  command?: string
  manager?: DevPackageManager
  /** package.json scripts 中的脚本名；缺省按 dev→start（构建为 build→pack）回退。 */
  script?: string
  /** 开发脚本换端口时追加的参数。默认传 --port，npm 额外使用 -- 分隔。 */
  portArgs?: string[]
  env?: Record<string, string>
}

export interface EnestDevCommandConfig extends EnestCommandConfig {
  /** dev 服务入口 URL；缺省回落 plugin.json development.main。 */
  url?: string
  /** 无开发服务时，即使源码根有 index.html 也从构建目录预览。 */
  preview?: 'build'
}

/** package.json 的 enest 段，独立工具可在无包清单时用 enest.dev.json。 */
export interface EnestPackageConfig {
  dev?: EnestDevCommandConfig
  build?: EnestCommandConfig
  /**
   * 只构建后端/后台入口的命令，比完整 build 轻。
   * 开发态发现产物比源码旧时优先用它：完整构建还要打包前端、过市场素材校验，
   * 一处与后端无关的不合规就会让整条构建失败。
   */
  backend?: EnestCommandConfig
  /** 构建产物目录（相对插件源码根）；缺省 dist。 */
  output?: string
}

/** devCommandResolver 解析出的可执行命令；label 供日志与开发者控制台展示。 */
export interface DevCommandSpec {
  kind: 'raw' | 'script'
  /** raw：完整命令行；script：package.json scripts 脚本名。 */
  command: string
  /** 仅用于识别框架和检测同名脚本的内容变化。执行时仍交给包管理器。 */
  scriptSource?: string
  manager?: DevPackageManager
  portArgs?: string[]
  env?: Record<string, string>
  /** 如 `pnpm run dev`。 */
  label: string
}

/** 各维度独立回退的解析结果；解析不到 start（纯静态插件）则不拉服务。 */
export interface DevCommandPlan {
  devUrl?: string
  preview?: 'build'
  start?: DevCommandSpec
  build?: DevCommandSpec
  /** 只重建后端/后台入口的命令；未声明时回退到 build。 */
  backend?: DevCommandSpec
  /** package.json 依赖/命令推断出的框架；静态判定由调用方在无服务时落 'static'。 */
  framework: DevPluginKind
  output: string
}

/** Developer registration. An empty URL explicitly selects static source preview. */
export interface DevPluginLoadOptions {
  url?: string
  /** 声明的开发服务未运行时自动执行解析出的启动命令并等待就绪；运行时行为，不入 dev.json。 */
  autoStartServer?: boolean
}
