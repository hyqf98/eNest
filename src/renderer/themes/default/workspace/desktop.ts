// 三套桌面共用同一份目录投影，主题只解释展示属性，标签切换与插件命令交给工作区桥接。
import type { MouseEvent, ReactNode } from 'react'
import { toTabId } from '@shared/plugin/identity'
import type { HomeTabsSnapshot } from '@shared/types/home'
import type { PluginPresentation } from './pluginPresentation'

export interface DesktopPlugin extends PluginPresentation {
  inMarket: boolean
  tint: string
  open: boolean
  update: boolean
  busy: boolean
  launching: boolean
  status: string
  actionLabel: string
  categoryLabel: string
  summary: string
  illustration?: Illustration
}

export interface DesktopProps {
  active: boolean
  animate: boolean
  items: DesktopPlugin[]
  total: number
  title: string
  controls: ReactNode
  editing: boolean
  english: boolean
  onPick: (plugin: DesktopPlugin, origin: HTMLElement) => void
  onLaunch: (plugin: DesktopPlugin) => void
  onDetail: (plugin: DesktopPlugin, origin?: HTMLElement | null) => void
  onToggle: (plugin: DesktopPlugin) => void
  onUpdate: (plugin: DesktopPlugin) => void
  onMenu: (plugin: DesktopPlugin, event: MouseEvent) => void
}

// 插图是主题装饰，按插件公开的名称和标签匹配。新类别默认采用插件自己的截图和图标。
const motifs = {
  landscape: /壁纸|wallpaper/i,
  timer: /番茄钟|番茄计时|pomodoro/i,
  palette: /配色|色卡|调色板|palette/i,
  clipboard: /剪贴板|剪切板|clipboard/i,
  checklist: /待办|清单|to-?do/i,
  note: /便签|备忘|sticky notes/i,
  drawing: /画板|绘画|draw(ing|board)/i,
  film: /视频剪辑|影片剪辑|video edit/i,
  database: /数据库|database/i,
}
type Illustration = keyof typeof motifs
const illustrations = Object.keys(motifs) as Illustration[]
const accents = ['#3681dc', '#6858cc', '#df7246', '#219887', '#c45f92', '#5686c9']
const categoryNames = new Map([['效率', 'Productivity'], ['开发', 'Development'], ['设计', 'Design'], ['媒体', 'Media'], ['其它', 'Other']])

/** 缺少强调色的插件使用稳定色，同一插件在翻页、过滤及重新安装后保持一致。 */
function pluginTint(plugin: PluginPresentation) {
  if (/^#[0-9a-f]{6}$/i.test(plugin.color)) return plugin.color
  let hash = 0
  for (const char of plugin.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return accents[hash % accents.length]
}

export function desktopPlugins(plugins: PluginPresentation[], tabs: HomeTabsSnapshot | undefined,
  pending: ReadonlySet<string>, english: boolean, launches?: ReadonlyMap<string, string | null>): DesktopPlugin[] {
  const opened = new Map(tabs?.tabs.map(tab => [tab.id, tab]))
  const recommendations = !plugins.some(plugin => plugin.installed)
  return plugins.map(plugin => {
    const tab = plugin.installed ? opened.get(toTabId(plugin.id)) : undefined
    const open = Boolean(tab)
    const crashed = tab?.status === 'error' || tab?.crashed
    const disabled = plugin.installed && plugin.enabled === false
    const busy = pending.has(plugin.id)
    const launching = plugin.installed && !disabled && !busy && Boolean(launches?.has(plugin.id))
    const update = plugin.installed && Boolean(plugin.latestVersion) && plugin.latestVersion !== plugin.version
    const categoryLabel = english ? categoryNames.get(plugin.category) ?? plugin.category : plugin.category
    const status = launching ? (english ? 'Starting…' : '启动中…')
      : busy ? (english ? 'Working…' : '处理中…')
      : disabled ? (english ? 'Disabled' : '已停用')
      : crashed ? (english ? 'Stopped' : '已中断')
      : tab?.lazy ? (english ? 'Last session' : '上次会话')
      : open ? (english ? 'Open' : '已打开')
      : update ? (english ? 'Update available' : '可更新') : ''
    const actionLabel = busy || launching ? status : !plugin.installed ? (english ? 'Install' : '安装')
      : disabled ? (english ? 'Enable' : '启用')
      : crashed ? (english ? 'Retry' : '重试')
      : open && !tab?.lazy ? (english ? 'Switch to' : '切回') : (english ? 'Open' : '打开')
    const keywords = plugin.installed || recommendations ? [plugin.name, ...plugin.tags ?? []].join(' ') : ''
    return {
      ...plugin, enabled: !disabled, open, update, busy, launching, status, actionLabel, categoryLabel, tint: pluginTint(plugin),
      // 旧宿主未标明市场来源时沿用原有筛选，避免把仅在本机加载的插件当成上架插件。
      inMarket: plugin.inMarket ?? !plugin.installed,
      summary: plugin.description || plugin.homeCards?.[0]?.explain || plugin.tags?.slice(0, 3).join(' · ') || '',
      illustration: keywords ? illustrations.find(key => motifs[key].test(keywords)) : undefined,
    }
  })
}

/** 上架插件始终可浏览。优先展示未安装项，各组内精选靠前，其余沿用目录顺序。 */
export function marketPlugins(plugins: DesktopPlugin[]) {
  return plugins.filter(plugin => plugin.inMarket)
    .sort((a, b) => Number(a.installed) - Number(b.installed) || Number(Boolean(b.featured)) - Number(Boolean(a.featured)))
}

/** 点推荐卡片或管理中的卡片只打开详情，安装必须点专门的加号。 */
export function pickLabel(plugin: DesktopPlugin, desk: DesktopProps) {
  if (!plugin.installed || desk.editing) return desk.english ? 'View details' : '查看详情'
  return plugin.actionLabel
}

/** 三种不同造型优先进入首排，余下插件沿用目录顺序。 */
export function spaceOrder(plugins: DesktopPlugin[]) {
  const first: DesktopPlugin[] = []
  for (const motif of ['landscape', 'timer', 'palette']) {
    const match = plugins.find(plugin => plugin.illustration === motif && plugin.enabled)
    if (match) first.push(match)
  }
  return first.concat(plugins.filter(plugin => !first.includes(plugin)))
}
