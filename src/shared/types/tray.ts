/** 托盘卡片面板的契约：宿主与面板文档之间的状态和动作，以及隔离卡片页可用的桥。 */
import type { ResolvedAppearance } from '@shared/types/appearance'

/** 面板文档拿到的单张卡片描述；来源由宿主绑定，不含插件包路径。 */
export interface TrayPanelCard {
  /** 宿主发放的不透明句柄，一次面板会话内有效，用于报高度与请求打开。 */
  handle: string
  title: string
  /** 卡片页面的隔离地址，带会话键与入口路径。 */
  url: string
  /** 上次记录的高度；首次打开为占位高度。 */
  height: number
  width?: 'half' | 'full'
}

/** 只有受信任面板能绘制背景。插件页只收到筛选过的 cardTheme。 */
export interface TrayPanelAppearance {
  appearance: ResolvedAppearance
  cardTheme: TrayCardTheme
}

export interface TrayPanelState extends TrayPanelAppearance {
  revision: number
  locale: 'zh-CN' | 'en-US'
  cards: TrayPanelCard[]
}

/** 面板文档 → 宿主的请求；字段在这里逐一校验，不接受透传对象。 */
export type TrayPanelRequest =
  /** 仅托盘主文档提交。原生窗口等同一批卡片排版后再显示。 */
  | { type: 'panel-ready'; revision: number }
  /** 只有面板文档能调整显示位置，宿主根据当前会话还原持久身份。 */
  | { type: 'card-move'; revision: number; handle: string; to: number }
  | { type: 'card-height'; handle: string; height: number }
  /** 卡片页请求打开插件主界面；code 必须是该卡片所属插件声明过的命令功能码。 */
  | { type: 'card-open'; handle: string; code?: string }
  | { type: 'card-ready'; handle: string }
  | { type: 'dismiss' }

export interface TrayPanelResult { ok: boolean; error?: string }

/** 主进程 → 面板渲染页的事件；渲染页据此刻画卡片，内容部分原样转给对应的卡片子框。 */
export type TrayPanelEvent =
  /** 宿主从真实鼠标输入识别按住和移动。坐标只传给面板，不向隔离卡片暴露。 */
  | { type: 'drag'; phase: 'start' | 'move' | 'drop' | 'cancel'; x: number; y: number }
  /** 按新会话的卡片清单排版，句柄随每次打开重新发放。 */
  | { type: 'state'; state: TrayPanelState }
  /** 宿主外观变了，面板与卡片跟随主题（与 Quick 小窗一致）。 */
  | ({ type: 'appearance' } & TrayPanelAppearance)
  /** 插件主动返回的空内容仍交给插件绘制。请求本身失败时，宿主提供单卡重试。 */
  | { type: 'card-data'; handle: string; reqId: string; data: unknown; failed: boolean }
  /** 面板已收起，渲染页清掉卡片子框。 */
  | { type: 'hidden' }

/** 仅面板文档可用；普通插件页与主题页没有此接口。 */
export interface TrayPanelApi {
  getState(): Promise<TrayPanelState>
  onEvent(listener: (event: TrayPanelEvent) => void): () => void
  request(request: TrayPanelRequest): Promise<TrayPanelResult>
}

/** 隔离卡片页收到的数据；内容由插件页面决定，宿主不解释。 */
export interface TrayCardTheme {
  mode: 'light' | 'dark'
  tokens: Record<string, string>
}

/** 宿主 → 卡片页的消息，经桥脚本转成事件。 */
export type TrayCardHostMessage =
  | { type: 'suppress-click' }
  | { type: 'data'; reqId: string; data: unknown }
  | { type: 'theme'; theme: TrayCardTheme }
  | { type: 'action-result'; id: string; result: TrayPanelResult }

/** 卡片页 → 宿主的动作；桥脚本只转发这两种。 */
export type TrayCardAction =
  | { type: 'height'; height: number }
  | { type: 'open'; code?: string }

/** 隔离卡片页可用的桥；运行在不可信页面，没有 IPC 权限。 */
export interface EnestTrayCardApi {
  /** 握手：告诉宿主桥已就绪。必须在监听都注册完之后调用，只生效一次。 */
  ready(): void
  /** 上报页面自然高度；宿主据此定卡片在面板里占的高度，上限由宿主决定。 */
  setHeight(height: number): void
  /** 宿主送来了这张卡片的内容；data 为 null 表示本次取不到。 */
  onData(listener: (reqId: string, data: unknown) => void): () => void
  /** 请求打开插件主界面，宿主会收起面板；code 必须是该插件声明过的命令功能码，缺省用卡片自己的 code。 */
  open(options?: { code?: string }): Promise<TrayPanelResult>
  /** 当前主题；握手后才有值。 */
  theme(): TrayCardTheme | null
  onTheme(listener: (theme: TrayCardTheme) => void): () => void
}

/** 设置页读到的托盘贡献清单与开关状态。 */
export interface TrayContributionEntry {
  pluginId: string
  pluginName: string
  /** 该插件声明了菜单项时为真。 */
  hasMenu: boolean
  /** 该插件声明了卡片时为真。 */
  hasCards: boolean
  /** 用户关掉的项：'plugin' 整个插件，'menu' 只关菜单，其余为卡片 id。 */
  disabled: string[]
  /** 卡片声明顺序；用户调整后按此顺序显示。 */
  cardOrder: string[]
  cardTitles: Array<{ id: string; title: string }>
}

export interface TraySwitchPatch {
  pluginId: string
  /** 要开关的项：'plugin'、'menu' 或卡片 id。 */
  target: string
  disabled: boolean
}

export interface TrayCardOrderPatch {
  pluginId: string
  cardIds: string[]
}

/** 主进程 → 插件页面：用户点了菜单项，或卡片请求打开主界面。 */
export interface TrayActionEvent {
  /** 菜单项 id 或卡片 id。 */
  id: string
  /** 事件来源，插件据此区分点击与打开请求。 */
  source: 'menu' | 'card'
}

/** 插件页面回传给卡片的查询结果；宿主按请求编号转交，不解释内容。 */
export interface TrayCardQueryEvent {
  /** 请求编号，回传时原样带回。 */
  reqId: string
  cardId: string
}
