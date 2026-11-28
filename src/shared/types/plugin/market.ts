import type { PluginContributes } from './contributions'
import type { DevPluginKind } from './development'
import type { PluginFeature } from './features'
import type { PluginPermission } from './permissions'
import type { PluginUiConfig, PluginViewsConfig } from './presentation'

/** 市场/已安装列表使用的插件摘要 */
export interface PluginSummary {
  id: string
  name: string
  version: string
  description: string
  author: string
  category: string
  installs: string
  color: string
  glyph: string
  /** 图标 URL：已安装插件为 enest://plugin/{id}/{icon}，远程市场为 registry 条目的 icon URL；缺省回退 glyph 色块 */
  icon?: string
  /** 已解析的有序截图 URL；首张为首页封面，旧插件缺省无截图 */
  screenshots?: string[]
  /** Version-matched Markdown resource URL. */
  readmeUrl?: string
  /** Same-version packaged Markdown image attachment map, keyed by relative path. */
  readmeImages?: Record<string, string>
  /** 插件市场推荐标记 */
  featured?: boolean
  /** 插件仓库 manifest.market.tags，保持声明顺序。 */
  tags?: string[]
  /** 与当前摘要版本一致的发布包字节数；无真实资产大小时省略。 */
  packageSize?: number
  permissions: PluginPermission[]
  installed: boolean
  /** 是否启用；缺省/undefined 视为 true。禁用时 openPlugin 拒绝，Quick 索引排除 */
  enabled?: boolean
  /** 远程市场存在更高版本时的版本号（已安装插件才有） */
  latestVersion?: string
  rootPath?: string
  devUrl?: string
  /** 开发者控制台按源码目录加载（静态预览 assets/* → public/assets/*）；构建产物加载为 false */
  devSource?: boolean
  /** dev 运行时的构建产物根（package.json `enest.output`，缺省 `dist`）；后端与后台页从这里加载 */
  devOutputPath?: string
  /** Original source folder, retained when the dev plugin runs from its dist directory. */
  sourcePath?: string
  /** 开发态插件（开发者控制台加载，未复制到 userData） */
  dev?: boolean
  /** 宿主按源码自动识别的开发形态；不是用户可选开关 */
  devKind?: DevPluginKind
  /** 实际连接的开发服务的启动命令标签（如 `pnpm run dev`），仅开发服务生效时展示 */
  devCommand?: string
  /** 已归一的 UI 配置（供壳子 chrome / 主题注入使用） */
  ui: PluginUiConfig
  /**
   * manifest 贡献点声明透传（已安装插件才有；渲染层消费 homeCards 等，
   * 声明式注册不依赖插件运行）。
   */
  contributes?: PluginContributes
}

/** 市场连接状态独立于已安装列表，离线仍可管理本地插件。 */
export interface PluginMarketStatus {
  state: 'ready' | 'offline' | 'preview'
  /** 本次运行中最后一次成功拉取的真实市场条目数。 */
  catalogCount: number
  fetchedAt?: number
}
