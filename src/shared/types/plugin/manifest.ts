import type { PluginContributes } from './contributions'
import type { PluginFeature } from './features'
import type { PluginPermission } from './permissions'
import type { PluginUiConfig, PluginViewsConfig } from './presentation'

export interface PluginManifest {
  id: string
  name: string
  version: string
  description: string
  author?: string
  /**
   * Standard runtime-relative icon path: assets/market/icon.svg.
   * 内容要求见 `@shared/plugin/marketAssets`：正方形 viewBox 的 SVG，无位图、脚本与外部引用。
   */
  icon: 'assets/market/icon.svg'
  /** 市场分类；与插件仓库 registry.json 的 category 一致 */
  category?: string
  /** 插件主页，市场详情展示 */
  homepage?: string
  /** 插件仓库生成市场索引时使用的展示元数据 */
  market: {
    featured?: boolean
    tags?: string[]
    /**
     * 有序截图，最多 8 张；包内 assets/market/screenshots 相对路径，首张为首页封面。
     * 每张像素尺寸固定 1200×800（3:2），安装时校验；首页精选、详情图库按同一比例渲染。
     */
    screenshots: string[]
    /** Runtime-relative Markdown document in the packaged static assets. */
    readme: 'assets/market/README.md'
  }
  main: 'index.html'
  /**
   * Optional plugin-owned Node utility entry. Requires explicit backend.node consent.
   * `service` 让同一入口再以常驻服务运行：不依赖页面实例，由宿主按声明启停与开机恢复，
   * 需要同时取得 backend.node 与 service.listen 的持久授权。
   */
  backend?: { entry: string; service?: import('@shared/types/plugin/backend').PluginServiceDeclaration }
  /** Sandboxed, event-driven plugin page; no Node or shell API is exposed. */
  background?: import('@shared/types/pluginBackground').PluginBackgroundManifest
  activation?: import('@shared/types/pluginLaunch').PluginActivationDeclaration
  engines?: { enest?: string }
  /**
   * 网络能力声明（可选）：
   * - allowInsecure: true 时 net.fetch 允许明文 http:// URL（含重定向逐跳）；
   *   缺省 false 仅 https。PluginInstaller 安装时校验形状，运行时按 manifest 读取。
   * - loginOrigins: web.login 登录窗口允许加载的站点（origin，如 https://cloud.189.cn）。
   *   只能在这些站点里登录，防止插件把登录窗口指向仿冒站点骗取用户凭据。
   */
  net?: { allowInsecure?: boolean; loginOrigins?: string[] }
  permissions?: PluginPermission[]
  /** 兼容旧插件的内容尺寸建议（CSS px）；Quick 使用固定视口，仅随屏幕工作区缩小，主窗由用户控制。 */
  window?: { width?: number; height?: number; minWidth?: number; minHeight?: number }
  features?: PluginFeature[]
  development?: { main?: string }
  /** UI 集成配置；缺省等价 DEFAULT_PLUGIN_UI */
  ui?: Partial<PluginUiConfig>
  /** 入口布局适配声明；缺省等价 DEFAULT_PLUGIN_VIEWS（quick/shell 可用，默认 shell） */
  views?: Partial<PluginViewsConfig>
  /** 贡献点声明（插槽化架构）：settings/homeCards/railEntries/themePacks */
  contributes?: PluginContributes
}
