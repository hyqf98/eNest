import type { McpToolDeclaration } from '@shared/types/mcp'
import type { ThemePack, ThemePackRegistrationInput } from '@shared/types/appearanceRegistration'

/** 贡献点 schema 版本；与壳子 ContributionRegistry 支持版本不匹配时拒绝注册 */
export const CONTRIB_SCHEMA_VERSION = '1'

/**
 * Quick 搜索 provider 贡献（运行时注册，manifest 不声明）：
 * 插件经 enest.contribute.registerQuickProvider({ id, explain }) 注册后，
 * Quick 搜索时主进程向插件 webContents 推 quick-query，插件回传结果项。
 */
export interface QuickProviderContribution {
  fallbackFor?: 'file-names'
  /** provider id（插件内唯一；全局键 = `${pluginId}:${id}`） */
  id: string
  /** 展示名 / 用途说明（搜索命中 provider 项时的副标题） */
  explain?: string
  /** 贡献点 schema 版本；缺省视为当前版本 */
  schemaVersion?: string
}

/** 设置 section 贡献项：manifest、主进程设置桥和动态渲染共用。 */
export interface SettingsSectionContributionItem {
  key: string
  /** Explicit public presentation opt-in. Text, credentials and undeclared fields remain private. */
  shareWithThemes?: boolean
  /**
   * 控件类型（10 种）：text / string / switch / boolean / bool / select /
   * number / slider / color / page。
   * - string/bool 为 text/switch 的别名（对齐插件侧声明习惯）；
   * - slider 需 min/max/step；color 渲染颜色输入；page 打开插件内独立设置页。
   * - 非法类型渲染层回退 text。
   */
  type: string
  label: string
  /** type=page：打开本插件并发送入口事件；缺省 code=settings。 */
  entry?: { code: string; payload?: unknown }
  default?: unknown
  options?: Array<{ label: string; value: unknown }>
  /** type=slider：范围与步长 */
  min?: number
  max?: number
  step?: number
}

/** 声明式设置 section（manifest.contributes.settings；持久化，重启即显示） */
export interface SettingsSectionContribution {
  id: string
  title: string
  items: SettingsSectionContributionItem[]
  /** 贡献点 schema 版本；缺省视为当前版本 */
  schemaVersion?: string
}

/** 首页卡片贡献（manifest.contributes.homeCards；市场页首页「插件扩展」区块） */
export interface HomeCardContribution {
  id: string
  title: string
  /** 单字符 glyph（缺省用插件名首字） */
  glyph?: string
  /** 主题色（缺省回退插件色） */
  color?: string
  /** 说明文案 */
  explain?: string
  /** 点击打开插件时透传的 feature code */
  openCode?: string
  /** 贡献点 schema 版本；缺省视为当前版本 */
  schemaVersion?: string
}

/**
 * 「打开方式」贡献（contributes.openWith 或 enest.openWith.register）。
 * 插件只登记能处理的扩展名 / MIME / URL scheme，系统注册与文件→插件
 * 路由由壳统一负责（插件是壳内视图，OS 关联目标只能是 eNest 本体）。
 * 打开时壳以 enter.code='open-file'|'open-url' + payload{paths,url} 唤起插件。
 */
export interface OpenWithContribution {
  id: string
  /** 设置页里这条声明的显示名（如「SQL 脚本」）；缺省回退为扩展名列表 */
  label?: string
  /** 小写、不含点的文件扩展名，如 'md' */
  extensions?: string[]
  /** MIME 类型，如 'text/markdown' */
  mimeTypes?: string[]
  /** URL scheme，小写不含 ://，如 'enest-md'；保留字 enest/http/https/file 与跨插件重复拒绝 */
  schemes?: string[]
  /** macOS CFBundleDocumentTypes 语义 */
  role?: 'Editor' | 'Viewer' | 'Browser'
  /** 贡献点 schema 版本；缺省视为当前版本 */
  schemaVersion?: string
}

/** 左侧轨道入口贡献；宿主向导航快照发布来源绑定的入口 ID。 */
export interface RailEntryContribution {
  id: string
  /** 单字符 glyph（圆点图标内容） */
  glyph: string
  /** 主题色 */
  color?: string
  /** 悬停标题 */
  title?: string
  /** 点击打开插件时透传的 feature code */
  openCode?: string
  /** 贡献点 schema 版本；缺省视为当前版本 */
  schemaVersion?: string
}

/**
 * 插件声明的默认全局快捷键。用户在「设置 → 快捷键」里可以开关每一条，
 * 但不能删除：manifest 声明是这条绑定的所有权来源，删掉会在下次扫描时重新播种。
 * 与用户在设置里手动新建的绑定不同，这里不需要插件声明 `hotkey` 权限——
 * 注册、冲突探测和回滚都由宿主统一处理。
 */
export interface PluginShortcutContribution {
  /** 插件内唯一；与 pluginId 一起构成绑定 id。 */
  id: string
  /** 功能名，最多 48 字符；显示在设置页和冲突提示里。 */
  label: string
  /** Electron accelerator；无修饰键会被拒绝，避免吞掉普通打字。 */
  accelerator: string
  /** 触发后把小窗口还是主窗口带到前台。 */
  mode: 'quick' | 'shell'
  /** 触发后透传给插件的 feature code；缺省走插件的默认入口。 */
  code?: string
  /** 仅原生按键触发时直接执行该功能，不打开插件视图。 */
  activation?: 'command'
  /** 首次登记是否启用，默认启用；用户修改后的设置优先。 */
  enabled?: boolean
  /** 按键时预取静帧，或允许本屏一次选区确认后取流、直接取流。 */
  screen?: 'snapshot' | 'select-stream' | 'stream'
}

/** 托盘菜单项的多语言文案：键是语言码，缺省回退 label。 */
export type TrayLocalizedText = Record<string, string>

/**
 * 托盘右键菜单项（manifest.contributes.trayMenu）。菜单由宿主绘制，插件只提供文案；
 * 点击后宿主以命令激活唤起插件并下发 code。菜单项与卡片共用同一组配额上限。
 */
export interface TrayMenuContribution {
  /** 插件内唯一。 */
  id: string
  /** 默认文案（中文）。 */
  label: string
  /** 按语言码覆盖文案。 */
  labels?: TrayLocalizedText
  /** 可切换项：点击后宿主自动翻转勾选状态。 */
  toggle?: boolean
  /** 点击后传给插件的功能码，必须是 activation.type=command 的功能。 */
  code: string
  /** 贡献点 schema 版本；缺省视为当前版本 */
  schemaVersion?: string
}

/**
 * 托盘卡片（manifest.contributes.trayCards）。卡片页面是插件包内的隔离文档，
 * 由宿主限定最大宽高并渲染；数据由插件页面经宿主的查询往返提供。
 */
export interface TrayCardContribution {
  /** 插件内唯一。 */
  id: string
  /** 默认标题（中文），加载中与出错时显示。 */
  title: string
  /** 按语言码覆盖标题。 */
  titles?: TrayLocalizedText
  /** 包内 HTML 入口，必须位于 assets/ 下。 */
  file: string
  /** 打开面板时唤起插件用的功能码，必须是 activation.type=command 的功能。 */
  code: string
  /** 面板打开期间自动刷新间隔，3000–60000 毫秒。省略则只在首次就绪时请求。 */
  refreshIntervalMs?: number
  /** half 可与另一张半宽卡片并排，缺省或落单时占满一行。 */
  width?: 'half' | 'full'
  /** 贡献点 schema 版本；缺省视为当前版本 */
  schemaVersion?: string
}

/**
 * 插件贡献点声明（manifest.contributes + 运行时注册统一形状）。
 * - settings / homeCards / railEntries / themePacks / homePages / shortcuts：声明式，Registry scan 时入库；
 * - quickProviders：运行时注册（provider 逻辑在插件 webContents 内，不可序列化）。
 */
export interface PluginContributes {
  /** Tools automatically available while the host MCP service is enabled. */
  mcpTools?: McpToolDeclaration[]
  /** Quick 搜索 provider：注册异步查询入口（运行时注册，manifest 不声明） */
  quickProviders?: QuickProviderContribution[]
  /** 设置 section（声明式，持久化，重启即显示） */
  settings?: SettingsSectionContribution[]
  /** 首页卡片 */
  homeCards?: HomeCardContribution[]
  /** 左侧轨道入口（orb 模式） */
  railEntries?: RailEntryContribution[]
  /** 主题包（并入统一语义，等价现有 theme.register） */
  themePacks?: ThemePack[]
  /** 首页提供者（来源绑定，入口由宿主校验） */
  homePages?: import('@shared/types/appearance').HomePageContribution[]
  /** 「打开方式」声明（纯声明；系统注册与路由由壳统一负责） */
  openWith?: OpenWithContribution[]
  /** 插件自带默认全局快捷键；宿主负责注册，用户只能开关不能删除 */
  shortcuts?: PluginShortcutContribution[]
  /** 托盘右键菜单项；宿主绘制菜单，点击后以命令激活唤起插件 */
  trayMenu?: TrayMenuContribution[]
  /** 托盘卡片；页面由插件提供，宿主限定最大宽高并渲染 */
  trayCards?: TrayCardContribution[]
}

/**
 * 贡献点插槽名（contributions 表 slot 字段枚举）。
 * `shortcuts` 不在其中：默认快捷键由快捷键注册表按 manifest 播种，不入贡献点数据库。
 */
export type ContributionSlot = 'settings' | 'home-cards' | 'rail-entries' | 'theme-packs' | 'home-pages' | 'open-with' | 'mcp-tools' | 'tray-menu' | 'tray-cards'

/** 运行时读取贡献项时附加的来源信息 */
export interface SourcedContribution<T> {
  /** 贡献来源插件 id */
  source: string
  /** 插槽内 id */
  id: string
  data: T
}
