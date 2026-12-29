/**
 * orb-overlay — 左侧圆轨（主窗口内顶层 WebContentsView）
 * ?part=rail：首页、插件与末尾设置共用圆轨，mouseenter 展开 / mouseleave 延迟收起；
 * ?part=dock：仅经典模式显示的左下角头像设置入口。
 * 动画档位 / 主题：URL query 首帧 + orb-state 载荷（主进程 settingsStore 为唯一事实来源）
 * 同步到 root[data-anim] / root[data-theme] + token 变量；CSS 动效与配色按档位、主题缩放。
 */
import type { AnimationLevel } from '@shared/types/appearanceRegistration'
import { DEFAULT_ANIMATION_LEVEL, isAnimationLevel } from '@shared/theme/animationLevel'
import type { ThemeChromeSnapshot } from '@shared/types/themeChrome'
import type { OrbRailState } from '@shared/types/ipc/orbRail'
import { applyLevelToDefaults } from '@renderer/gsap/marketMotion'
import { applyAppearanceToDom } from '@renderer/services/appearanceDom'
import '@renderer/styles/appearance.css'
import '@renderer/styles/loading.css'
import { bindPluginDragSource, bindPluginDropTarget } from '@renderer/features/plugin-window/pluginWindowDrag'
import { createDefaultChromeApi } from './api'
import { createTabDropPreview } from './tabDropPreview'
import { projectOrbDepth, projectOrbLayout } from './orbDepth'
import { createOrbCaption } from './orbCaption'
import { createOrbEffects } from './orbEffects'
import { ACCOUNT_ICON, createOrbItem, orbMarkup, type OrbItemSpec } from './orbMarkup'
import './orb.css'
import './orbEffects.css'
import '@renderer/features/plugin-window/plugin-window-drag.css'

type Part = 'rail' | 'dock'
// 内置适配器直接透传主壳标签，第三方主题只接收宿主筛选后的导航字段。
type OrbState = Omit<ThemeChromeSnapshot, 'tabs'> & Pick<OrbRailState, 'tabs'>
type ThemeInfo = OrbState['theme']

const PART: Part = new URLSearchParams(window.location.search).get('part') === 'dock' ? 'dock' : 'rail'

/** 鼠标离开后收起缓冲（hover intent），不随动画档位缩放 */
const COLLAPSE_DELAY_MS = 260
/**
 * 收起 CSS 动画播完后再缩窄原生视图：视图缩窄是不可动画的硬切换，早于过渡结束
 * 就会把还在淡出的圆球直接切掉，看起来像"突然收回"。
 * 时长从元素实际 computed style 读取，避免按档位硬编码落后于 CSS 改动。
 */
function narrowDelayMs(): number {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 0
  const nodes = [document.getElementById('orb-panel'), document.querySelector('.orb-item')]
  let longest = 0
  for (const node of nodes) {
    if (!(node instanceof HTMLElement)) continue
    const style = getComputedStyle(node)
    const durations = style.transitionDuration.split(',').map(parseFloat)
    const delays = style.transitionDelay.split(',').map(parseFloat)
    const count = Math.max(durations.length, delays.length)
    for (let i = 0; i < count; i++) {
      const total = (durations[i % durations.length] || 0) + (delays[i % delays.length] || 0)
      if (total > longest) longest = total
    }
  }
  // 40ms 缓冲覆盖一帧合成与 setBounds 的往返。
  return longest ? Math.round(longest * 1000) + 40 : 320
}

function applyAnimLevel(level: AnimationLevel): void {
  applyLevelToDefaults(level)
  if (document.documentElement.dataset.anim !== level) {
    document.documentElement.dataset.anim = level
  }
}

/** 启动时用 URL query 立刻套档，避免首帧 medium 弹簧 */
function readUrlAnim(): AnimationLevel | null {
  try {
    const q = new URLSearchParams(window.location.search).get('anim')
    return isAnimationLevel(q) ? q : null
  } catch {
    return null
  }
}

/** 应用主题：data-theme 切配色档，token 变量供 CSS 取色（与主壳/插件同源） */
function applyTheme(theme: ThemeInfo): void {
  const root = document.documentElement
  const mode = theme?.mode === 'dark' ? 'dark' : 'light'
  if (root.dataset.theme !== mode) root.dataset.theme = mode
  for (const [key, value] of Object.entries(theme?.tokens ?? {})) {
    if (key.startsWith('--') && value) root.style.setProperty(key, value)
  }
  if (theme.appearance) applyAppearanceToDom(theme.appearance)
  // Shared appearance applies color-scheme to full pages; transparent native chrome
  // must retain a transparent Chromium canvas instead of painting a light/dark tile.
  root.style.colorScheme = 'normal'
  applyOrbDock(theme.appearance?.layout.orbDock === 'right' ? 'right' : 'left')
}

/**
 * 停靠边镜像：原生视图本身已由主进程移到另一侧，这里只负责把轨道内部的
 * 方向（把手贴哪边、展开方向、悬停位移、面板对齐）翻过来。
 * 写在 documentElement 的 data-orb-dock 上（与 data-theme/data-anim 同级），
 * CSS 用属性选择器翻转，避免在 JS 里算像素。
 */
function applyOrbDock(dock: 'left' | 'right'): void {
  const el = document.documentElement
  if (el.dataset.orbDock !== dock) el.dataset.orbDock = dock
}

/** 启动时用 URL query 立刻套停靠边，避免首帧贴在错误一侧 */
function readUrlDock(): 'left' | 'right' | null {
  try {
    const q = new URLSearchParams(window.location.search).get('dock')
    return q === 'right' || q === 'left' ? q : null
  } catch {
    return null
  }
}

/** 启动时用 URL query 立刻套主题档，避免首帧浅色闪变（完整 tokens 随状态载荷到达） */
function readUrlTheme(): 'light' | 'dark' | null {
  try {
    const q = new URLSearchParams(window.location.search).get('theme')
    return q === 'dark' || q === 'light' ? q : null
  } catch {
    return null
  }
}

// captionClose：宿主看门狗在光标离开轨道后主动收回拓宽并通知这里，
// 避免视图变大导致 pointerout 未触发时浮层残留。
const chrome = createDefaultChromeApi(PART, {
  isCurrent: () => !disposed,
  captionClose: () => { caption.hide() }
})
const caption = createOrbCaption(open => chrome.dispatch({ type: 'caption', open }))
let effects: ReturnType<typeof createOrbEffects>
const rootEl = document.getElementById('orb-root')
if (!rootEl) throw new Error('#orb-root missing')
const root: HTMLElement = rootEl

let state: OrbState = {
  version: 1,
  surface: PART,
  view: 'home',
  tabStyle: 'orb',
  activeTabId: null,
  animationLevel: DEFAULT_ANIMATION_LEVEL,
  theme: { mode: 'light', tokens: {} },
  profile: null,
  tabs: [],
  contribEntries: []
}
let expanded = false
let closeTimer: number | null = null
let narrowTimer: number | null = null
let focusExitTimer: number | null = null
let pointerFrame = 0
let pointerLayoutChanged = false
const closingTabs = new Map<string, { acknowledged: boolean }>()
let pointerCloseTarget: HTMLElement | null = null
let closeShiftY = 0
/** 展开后「滚到激活项」的两帧句柄：收起时要取消，避免对已收起的面板做滚动 */
let expandFrame = 0
/**
 * 最近一次已知的指针视口坐标。
 *
 * 浏览器不会因为 DOM 变化重算 :hover，关闭一个条目后新落到指针下的条目
 * 收不到 hover，× 按钮不显示，用户必须抖一下鼠标才能继续关。
 */
let lastPointer: { x: number; y: number; width: number } | null = null
/**
 * 当前挂着 `is-pointer-over` 的条目。
 * 用**元素身份**而不是索引跟踪：关闭条目后列表重排，指针下可能是全新元素，
 * 索引却与上次相同——只比索引会把标记留在已被移除的旧节点上。
 */
let pointerOverItem: HTMLElement | null = null
/** 上一次的激活目标（插件 id / home / settings）：用于判断激活项是否真的换了 */
let lastActiveKey = ''
let pointerWithinChrome = false
let dragActive = false
let dropTarget: ReturnType<typeof bindPluginDropTarget> | null = null
const dragDisposers: Array<() => void> = []
const eventDisposers: Array<() => void> = []
let offOrbEvent: (() => void) | undefined
let avatarVersion = 0
let avatarKey: string | undefined
let avatarLoader: HTMLImageElement | null = null
let disposed = false
let readyRequested = false

function cancelClose(): void {
  if (closeTimer != null) {
    window.clearTimeout(closeTimer)
    closeTimer = null
  }
}

function panelHasFocus(): boolean {
  return document.hasFocus() && Boolean(document.getElementById('orb-panel')?.contains(document.activeElement))
}

function scheduleClose(): void {
  if (disposed || dragActive || pointerWithinChrome || panelHasFocus() || closeTimer != null) return
  closeTimer = window.setTimeout(() => {
    closeTimer = null
    if (dragActive || pointerWithinChrome || panelHasFocus()) return
    setExpanded(false)
  }, COLLAPSE_DELAY_MS)
}

function cancelNarrow(): void {
  if (narrowTimer != null) {
    window.clearTimeout(narrowTimer)
    narrowTimer = null
  }
}

function applyExpanded(reveal = false): void {
  const panel = document.getElementById('orb-panel')
  const handle = document.getElementById('orb-handle')
  // Return local focus before inert, without stealing it back from another native surface.
  if (!expanded && panelHasFocus()) handle?.focus({ preventScroll: true })
  // 收起时取消待执行的「滚到激活项」，避免对已收起的面板做滚动。
  if (!expanded && expandFrame) { cancelAnimationFrame(expandFrame); expandFrame = 0 }
  handle?.setAttribute('aria-expanded', String(expanded))
  if (handle) handle.tabIndex = expanded ? -1 : 0
  panel?.toggleAttribute('inert', !expanded)
  panel?.setAttribute('aria-hidden', String(!expanded))
  root.classList.toggle('expanded', expanded)
  // 展开后条目尺寸才可测量，景深按真实位置重算一次；
  // 同时把当前激活插件滚进视野——条目多时面板只显示一屏，
  // 不定位就会出现「展开后看不到自己正在用哪个插件」。
  if (expanded && reveal) {
    // 两帧：一帧给 CSS 过渡起步、一帧给布局稳定，之后 measure 才拿到真实高度。
    // expandFrame 记录句柄，收起时取消，避免快速开合时对已收起的面板做滚动。
    if (expandFrame) cancelAnimationFrame(expandFrame)
    expandFrame = requestAnimationFrame(() => {
      expandFrame = requestAnimationFrame(() => {
        expandFrame = 0
        if (!expanded || disposed) return
        if (!pointerOverItem && !pointerCloseTarget) revealActiveItem()
        scheduleDepthSync()
      })
    })
  }
}

function setExpanded(v: boolean): void {
  if (disposed || !v && dragActive) return
  if (expanded === v) return
  expanded = v
  if (v) {
    cancelClose()
    cancelNarrow()
    applyExpanded(true)
    // CSS 动画立即开始；主进程跟进拓宽视图（同进程 setBounds，约 1 帧）
    void chrome.dispatch({ type: 'expand', expanded: true }).catch(() => undefined)
  } else {
    pointerCloseTarget = null
    if (closeShiftY) document.getElementById('orb-panel')?.style.removeProperty('translate')
    closeShiftY = 0
    lastPointer = null
    pointerWithinChrome = false
    syncPointerOverItem()
    applyExpanded()
    // 等收起动画播完再缩窄视图，期间鼠标回到窄条内可无缝取消
    cancelNarrow()
    narrowTimer = window.setTimeout(() => {
      narrowTimer = null
      if (!disposed) void chrome.dispatch({ type: 'expand', expanded: false }).catch(() => undefined)
    }, narrowDelayMs())
  }
  dropTarget?.refresh()
}

function syncAccountAvatar(): void {
  const profile = state.profile
  const name = profile?.name?.trim() ?? ''
  const source = typeof profile?.avatar === 'string' && /^data:image\/[a-z0-9.+-]+;base64,/i.test(profile.avatar)
    ? profile.avatar : ''
  root.querySelector('[data-settings]')?.setAttribute('aria-label', name ? `${name}，账号与设置` : '未登录，账号与设置')
  const key = JSON.stringify([name, source])
  if (key === avatarKey) return
  avatarKey = key
  const version = ++avatarVersion
  if (avatarLoader) { avatarLoader.onload = null; avatarLoader.onerror = null; avatarLoader = null }
  const images = Array.from(root.querySelectorAll<HTMLImageElement>('[data-account-image]'))
  const fallback = () => {
    if (disposed || version !== avatarVersion) return
    for (const image of images) { image.classList.remove('is-loaded'); image.removeAttribute('src') }
  }
  for (const node of root.querySelectorAll<HTMLElement>('[data-account-fallback]')) {
    if (name) node.textContent = Array.from(name)[0].toLocaleUpperCase()
    else node.innerHTML = ACCOUNT_ICON
  }
  if (!source) { fallback(); return }
  const loader = new Image()
  avatarLoader = loader
  loader.onload = () => {
    if (disposed || version !== avatarVersion) return
    avatarLoader = null
    for (const image of images) {
      image.src = source
      void image.decode().then(() => {
        if (!disposed && version === avatarVersion && image.getAttribute('src') === source) image.classList.add('is-loaded')
      }).catch(fallback)
    }
  }
  loader.onerror = () => { if (version === avatarVersion) avatarLoader = null; fallback() }
  loader.src = source
}

const panelItems = new Map<string, HTMLElement>()
let previousDots = ''
/** 轨道聚合：超过阈值后只列前 N 个，其余收进「+N」圈；点开后临时全量显示。 */
const RAIL_VISIBLE_TABS = 4
let railTabsExpanded = false

/** 只在列表、滚动位置或视口变化时测量。指针沿轨道滑动时，直接使用未缩放的圆心。 */
function measureRail(panel: HTMLElement) {
  const items = Array.from(panel.querySelectorAll<HTMLElement>('.orb-item'))
  const scrollTop = panel.scrollTop
  const pitch = items[0]?.offsetHeight || 1
  const middle = panel.getBoundingClientRect().top + panel.clientHeight / 2
  const centers = items.map(item => item.offsetTop + item.offsetHeight / 2 - scrollTop)
  const layout = projectOrbLayout(centers, panel.clientHeight, pitch, state.tabs.length)
  const active = items.findIndex(item => item.classList.contains('active'))
  items.forEach((item, index) => {
    const { offset, position } = layout[index]
    item.style.setProperty('--orb-arc', offset.toFixed(2) + 'px')
    setOrbFactor(item, '--orb-position', position)
  })
  return { items, layout, pitch, middle, active }
}

let depthFrame = 0
let railLayout: ReturnType<typeof measureRail> | undefined

function syncDepth(): void {
  if (PART !== 'rail' || disposed) return
  const panel = document.getElementById('orb-panel')
  if (!panel) return
  railLayout ??= measureRail(panel)
  const { items, layout, pitch, middle, active } = railLayout
  const keyboardItem = document.activeElement?.matches(':focus-visible')
    ? document.activeElement.closest<HTMLElement>('.orb-item') : null
  const target = dragActive ? null : pointerOverItem ?? keyboardItem
  const index = target ? items.indexOf(target) : active
  let focus = layout[index]?.position ?? 0
  // 叠放顺序以当前行的圆心为准，指针在这一行内滑动时只改变放大幅度。
  setOrbFactor(panel, '--orb-focus', focus)
  if (target && target === pointerOverItem && lastPointer) {
    // 关闭钮伸出原行时仍归属当前球面，避免焦点越过相邻行的中线。
    const pointer = (lastPointer.y - middle) / pitch
    focus += Math.max(-0.5, Math.min(0.5, pointer - focus))
  }
  items.forEach((item, index) => {
    const { depth, lift } = projectOrbDepth(layout[index].position, focus)
    setOrbFactor(item, '--orb-depth', depth)
    setOrbFactor(item, '--orb-lift', target ? lift : 0)
  })
}

function setOrbFactor(item: HTMLElement, name: string, factor: number): void {
  const value = factor.toFixed(3)
  if (item.style.getPropertyValue(name) !== value) item.style.setProperty(name, value)
}

/** 合并同一帧内的多次景深重算（滚动/resize 会高频触发） */
function scheduleDepthSync(layoutChanged = true): void {
  if (layoutChanged) railLayout = undefined
  if (depthFrame) return
  depthFrame = requestAnimationFrame(() => {
    depthFrame = 0
    syncDepth()
  })
}

function cancelDepthSync(): void {
  if (!depthFrame) return
  cancelAnimationFrame(depthFrame)
  depthFrame = 0
}

function railPointerPosition() {
  if (!expanded || !pointerWithinChrome || !lastPointer) return null
  const offset = document.documentElement.dataset.orbDock === 'right' ? window.innerWidth - lastPointer.width : 0
  return { x: lastPointer.x + offset, y: lastPointer.y }
}

function anchorConfirmedClose(panel: HTMLElement): (() => void) | undefined {
  const button = pointerCloseTarget
  if (!button || state.tabs.some(tab => tab.id === button.dataset.close)) return
  pointerCloseTarget = null
  const point = railPointerPosition()
  if (!point || dragActive || !panel.contains(button)) return
  const before = button.getBoundingClientRect()
  if (point.x < before.left || point.x >= before.right || point.y < before.top || point.y >= before.bottom) return
  const index = Array.from(panel.querySelectorAll<HTMLElement>('[data-close]')).indexOf(button)
  return () => {
    const buttons = panel.querySelectorAll<HTMLElement>('[data-close]')
    const next = buttons[Math.min(index, buttons.length - 1)]
    if (!next) return
    const after = next.getBoundingClientRect()
    let delta = before.top + before.height / 2 - (after.top + after.height / 2)
    if (delta && panel.scrollHeight > panel.clientHeight) {
      const scroll = panel.scrollTop
      panel.scrollTop -= delta
      delta -= scroll - panel.scrollTop
    }
    const bounds = panel.getBoundingClientRect()
    const shift = Math.max(Math.min(0, -bounds.top), Math.min(delta, Math.max(0, window.innerHeight - bounds.bottom)))
    if (shift) { closeShiftY += shift; panel.style.translate = `0 ${closeShiftY}px` }
    const rect = next.getBoundingClientRect()
    if (Math.abs(point.x - rect.left - rect.width / 2) < next.offsetWidth / 2 && Math.abs(point.y - rect.top - rect.height / 2) < next.offsetHeight / 2) {
      pointerOverItem?.classList.remove('is-pointer-over')
      pointerOverItem = next.closest<HTMLElement>('.orb-item')
      pointerOverItem?.classList.add('is-pointer-over')
    }
  }
}

function syncPanel(): void {
  if (PART !== 'rail') {
    syncAccountAvatar()
    const btn = root.querySelector('[data-settings]')
    if (btn) {
      const active = state.view === 'settings'
      btn.classList.toggle('active', active)
      btn.setAttribute('aria-pressed', String(active))
    }
    return
  }
  const panel = document.getElementById('orb-panel')
  const dots = document.getElementById('orb-dots')
  if (!panel || !dots) return
  const homeActive = state.view === 'home'
  // 收起态定位：点列 = 首页 + 前 3 个插件；活动插件不在前 3 时占用末位点，
  // 并点亮它——收起时也能从把手点列看出「当前在哪个插件」。
  const activeTab = state.view === 'plugin' ? state.tabs.find(tab => tab.id === state.activeTabId) : undefined
  /** 激活目标标识：插件 id 或首页/设置，用于判断"激活项是否真的换了" */
  const activeKey = state.view === 'settings' ? 'settings' : activeTab?.id ?? 'home'
  let previewTabs = state.tabs.slice(0, 3)
  if (activeTab && !previewTabs.includes(activeTab)) previewTabs = [...state.tabs.slice(0, 2), activeTab]
  const dotsKey = JSON.stringify([homeActive, previewTabs.map(tab => [tab.id, tab.color, tab.id === activeTab?.id])])
  if (dotsKey !== previousDots) {
    previousDots = dotsKey
    dots.replaceChildren(...[undefined, ...previewTabs].map((tab) => {
      const dot = document.createElement('i')
      if (!tab) {
        dot.style.background = 'currentColor'
        dot.style.opacity = homeActive ? '1' : '0.4'
        if (homeActive) dot.classList.add('on')
      } else {
        dot.style.background = tab.color ?? 'currentColor'
        if (tab.id === activeTab?.id) { dot.style.opacity = '1'; dot.classList.add('on') }
        else dot.style.opacity = activeTab ? '0.45' : '0.9'
      }
      return dot
    }))
  }
  const items: OrbItemSpec[] = [{ key: 'home', kind: 'home', title: '首页', active: homeActive }]
  // 只剩一个额外标签时直接显示，清掉此前的展开状态，避免遗留无用的收起按钮。
  const canCollapse = state.tabs.length > RAIL_VISIBLE_TABS + 1
  if (!canCollapse) railTabsExpanded = false
  const collapse = canCollapse && !railTabsExpanded
  const shownTabs = collapse ? state.tabs.slice(0, RAIL_VISIBLE_TABS) : state.tabs
  for (const tab of shownTabs) {
    items.push({ key: `tab:${tab.id}`, kind: 'tab', tabId: tab.id, title: tab.title,
      pluginId: tab.pluginId,
      color: tab.color, glyph: tab.glyph, icon: tab.icon, badge: tab.badge,
      launching: tab.status === 'queued' || tab.status === 'loading',
      active: tab.id === state.activeTabId && state.view === 'plugin' })
  }
  if (collapse) {
    const hidden = state.tabs.length - RAIL_VISIBLE_TABS
    items.push({ key: 'overflow', kind: 'overflow', count: hidden,
      title: `还有 ${hidden} 个标签，点击展开全部` })
  } else if (railTabsExpanded) {
    items.push({ key: 'overflow', kind: 'overflow', count: 0, title: `收起为前 ${RAIL_VISIBLE_TABS} 个标签` })
  }
  const contribs = state.contribEntries ?? []
  if (contribs.length) items.push({ key: 'separator', kind: 'separator' })
  for (const entry of contribs) items.push({ key: `contrib:${entry.pluginId}:${entry.id}`, kind: 'contrib',
    title: entry.title, color: entry.color, glyph: entry.glyph.charAt(0) || '·',
    pluginId: entry.pluginId, contributionId: entry.id })
  items.push({ key: 'settings', kind: 'settings', title: '设置', active: state.view === 'settings' })

  const wanted = new Set(items.map((item) => item.key))
  const restoreCloseSlot = anchorConfirmedClose(panel)
  for (const [key, node] of panelItems) {
    if (!wanted.has(key)) { node.remove(); panelItems.delete(key) }
  }
  items.forEach((item, index) => {
    let node = panelItems.get(item.key)
    if (!node) {
      node = createOrbItem(item)
      panelItems.set(item.key, node)
    }
    node.classList.toggle('active', item.active === true)
    if (item.kind === 'tab' && item.pluginId) node.dataset.pluginId = item.pluginId
    const face = node.querySelector<HTMLButtonElement>('.orb-face')
    if (face) {
      if (face !== caption.target) face.title = item.title ?? ''
      face.setAttribute('aria-label', item.title ?? '')
      if (item.kind === 'tab') {
        const launching = item.launching === true
        face.setAttribute('aria-busy', String(launching))
        face.querySelector('.orb-launch-ring')?.classList.toggle('enest-launching', launching)
      }
      if (item.active) face.setAttribute('aria-current', 'page')
      else face.removeAttribute('aria-current')
      if (item.color) face.style.setProperty('--orb-item-color', item.color)
      else face.style.removeProperty('--orb-item-color')
      if (item.kind === 'overflow') {
        const count = face.querySelector('.orb-overflow-count')
        if (count) count.textContent = item.count ? `+${item.count}` : '−'
        face.classList.toggle('is-collapse', !item.count)
      }
      const glyph = face.querySelector('.orb-glyph')
      if (glyph && glyph.textContent !== item.glyph) glyph.textContent = item.glyph ?? ''
      const image = face.querySelector<HTMLImageElement>('.orb-icon')
      if (image) {
        const nextSource = item.icon ?? ''
        if ((image.getAttribute('src') ?? '') !== nextSource) {
          image.hidden = true
          if (glyph instanceof HTMLElement) glyph.hidden = false
          if (nextSource) image.src = nextSource
          else image.removeAttribute('src')
        }
      }
      const badge = face.querySelector<HTMLElement>('.orb-badge')
      if (badge) { badge.textContent = item.badge ?? ''; badge.hidden = !item.badge; badge.setAttribute('aria-label', `角标 ${item.badge ?? ''}`) }
      node.querySelector('.orb-close')?.setAttribute('aria-label', `关闭 ${item.title}`)
    }
    // 保留按钮身份、焦点、hover 与滚动位置，仅在顺序真的不对时移动节点。
    const previousNode = index > 0 ? panelItems.get(items[index - 1].key) ?? null : null
    const expectedNext = previousNode ? previousNode.nextSibling : panel.firstChild
    if (node !== expectedNext) panel.insertBefore(node, expectedNext)
  })
  syncAccountAvatar()
  applyExpanded()
  restoreCloseSlot?.()
  // 激活项变化时，若面板正展开，跟随滚到新的激活项。
  // 只在「激活项真的换了」时跟随：普通状态推送（角标、主题色等）不能把用户
  // 手动滚到的位置拉回去——那是 syncPanel 注释里明确要求保留的滚动位置。
  if (expanded && activeKey !== lastActiveKey && !pointerWithinChrome && !panelHasFocus()) {
    requestAnimationFrame(() => { if (expanded && !disposed && !pointerWithinChrome && !panelHasFocus()) revealActiveItem() })
  }
  lastActiveKey = activeKey
  scheduleDepthSync()
  schedulePointerSync(true)
  dropTarget?.refresh()
}

/**
 * 把当前激活项滚到面板可视区中央。
 *
 * 为什么需要：面板是 overflow-y:auto 的滚动容器，条目多时只显示一屏；
 * 此前没有任何滚动定位逻辑，展开后永远停在顶部——用户正在用的插件如果在
 * 列表下半部分（或 `+N` 聚合圈之后），展开时根本看不到自己当前在哪。
 *
 * 触发时机（只在展开瞬间）：收起态不滚（视图只有 14px 宽、没有可视区概念），
 * 展开后重新定位到激活项。不放在每次 syncPanel：注释明确要求「保留滚动位置」，
 * 用户手动滚到某处后不能被一次状态推送拉回去。
 *
 * 折叠聚合时激活项可能不在 DOM 里（被收进 +N），此时自动展开聚合，
 * 否则"定位不到"会让这个功能在最需要的场景失灵。
 */
function revealActiveItem(): void {
  if (PART !== 'rail' || disposed) return
  const panel = document.getElementById('orb-panel')
  if (!panel) return
  let active = panel.querySelector<HTMLElement>('.orb-item.active')
  // 聚合圈折叠了激活项：先展开全量，再定位。
  if (!active && !railTabsExpanded && panel.querySelector('[data-overflow]')) {
    railTabsExpanded = true
    syncPanel()
    active = panel.querySelector<HTMLElement>('.orb-item.active')
  }
  if (!active) return
  // 展开时条目正从中线向外滑动，使用布局坐标定位，避开动画中的临时位置。
  const margin = parseFloat(getComputedStyle(panel).scrollPaddingTop) || 0
  const top = active.offsetTop - panel.scrollTop
  if (top < margin || top + active.offsetHeight > panel.clientHeight - margin) {
    panel.scrollTop = active.offsetTop + (active.offsetHeight - panel.clientHeight) / 2
  }
  scheduleDepthSync()
}

/** 以同一帧命中的条目驱动放大、亮弧、关闭钮和名称。列表重排后也按原指针位置重新命中。 */
function syncPointerOverItem(reposition = false): void {
  if (PART !== 'rail' || disposed) return
  const panel = document.getElementById('orb-panel')
  if (!panel) return
  const point = railPointerPosition()
  const under = point ? document.elementFromPoint(point.x, point.y) : null
  const hovered = dragActive ? null : under?.closest<HTMLElement>('.orb-item') ?? null
  effects?.track(hovered, point)
  if (hovered !== pointerOverItem) {
    pointerOverItem?.classList.remove('is-pointer-over')
    hovered?.classList.add('is-pointer-over')
    pointerOverItem = hovered
    reposition = true
  }
  if ((hovered || reposition) && !depthFrame) syncDepth()
  const face = hovered?.querySelector<HTMLElement>('.orb-face'), title = face?.getAttribute('aria-label')
  caption.update(face, title, reposition)
}

function schedulePointerSync(layoutChanged = false): void {
  if (!expanded || !lastPointer) return
  pointerLayoutChanged ||= layoutChanged
  if (!pointerFrame) pointerFrame = requestAnimationFrame(() => {
    pointerFrame = 0
    syncPointerOverItem(pointerLayoutChanged)
    pointerLayoutChanged = false
  })
}

function bindDrag(): void {
  if (PART !== 'rail') return
  const zone = document.getElementById('orb-tabs-zone')
  const panel = document.getElementById('orb-panel')
  if (!zone || !panel) return
  dragDisposers.push(bindPluginDragSource(zone, target => {
    if (target.closest('[data-close]')) return null
    const item = target.closest<HTMLElement>('[data-plugin-id]')
    // Capture the actionable button: capturing its wrapper retargets ordinary clicks away from data-activate.
    const element = item?.querySelector<HTMLElement>('[data-activate]')
    return element && item?.dataset.pluginId ? { element, pluginId: item.dataset.pluginId } : null
  }))
  dropTarget = bindPluginDropTarget(zone, {
    kind: 'shell', axis: 'y', scroller: panel,
    enabled: () => state.tabStyle === 'orb',
    createPreview: createTabDropPreview,
    onFeedback(event) {
      if (disposed) return
      const changed = dragActive !== event.active
      dragActive = event.active
      root.classList.toggle('plugin-drag-session', dragActive)
      if (dragActive) { cancelClose(); cancelNarrow(); setExpanded(true) }
      else if (changed) scheduleClose()
      if (changed) { applyExpanded(); schedulePointerSync(true); dropTarget?.refresh() }
    }
  })
  dragDisposers.push(() => { dropTarget?.dispose(); dropTarget = null })
}

function disposeDrag(): void {
  if (disposed) return
  disposed = true
  effects?.clear()
  cancelClose(); cancelNarrow(); cancelDepthSync()
  if (pointerFrame) { cancelAnimationFrame(pointerFrame); pointerFrame = 0 }
  if (expandFrame) { cancelAnimationFrame(expandFrame); expandFrame = 0 }
  if (focusExitTimer != null) { window.clearTimeout(focusExitTimer); focusExitTimer = null }
  avatarVersion++
  if (avatarLoader) { avatarLoader.onload = null; avatarLoader.onerror = null; avatarLoader = null }
  for (const dispose of eventDisposers.splice(0)) dispose()
  for (const dispose of dragDisposers.splice(0)) dispose()
  offOrbEvent?.(); offOrbEvent = undefined
  window.removeEventListener('pagehide', disposeDrag)
}

/** 拖拽换边的最小横向位移（px）：小于此值仍按点击处理 */
const DOCK_DRAG_THRESHOLD = 12/** 换边拖拽进行中：抑制随后的 click（否则松手会顺带展开轨道） */
let dockDragSuppressClick = false

/**
 * 把把手绑成「点击展开 / 横向拖动换边」双用途手势。
 *
 * 为什么不用 HTML5 drag：原生视图会把拖拽事件交给 Chromium 的拖放系统，
 * 松手时可能触发文件拖放或丢失 pointer capture；pointer 事件在视图内可靠得多。
 *
 * 判定：横向位移超过 DOCK_DRAG_THRESHOLD 且横向分量大于纵向分量才算换边手势；
 * 松手时若指针已经越过窗口水平中线，就请求宿主切到另一侧。这样用户不需要把
 * 把手精确拖到对面边缘，符合「拖过去就换」的直觉。
 */
function bindDockDrag(): void {
  if (PART !== 'rail') return
  const handle = document.getElementById('orb-handle')
  if (!handle) return
  let gesture: { pointerId: number; startX: number; startY: number; started: boolean } | null = null

  const finish = (event: PointerEvent, cancelled: boolean): void => {
    const current = gesture
    if (!current) return
    gesture = null
    if (handle.hasPointerCapture(current.pointerId)) {
      try { handle.releasePointerCapture(current.pointerId) } catch { /* 已释放 */ }
    }
    if (!current.started || cancelled) return
    dockDragSuppressClick = true
    // 一帧后再放开抑制，确保紧随其后的 click 被吞掉。
    requestAnimationFrame(() => { dockDragSuppressClick = false })
    const next = event.clientX > window.innerWidth / 2 ? 'right' : 'left'
    const current_dock = document.documentElement.dataset.orbDock === 'right' ? 'right' : 'left'
    if (next === current_dock) return
    // 先本地翻转（立即反馈），再交给宿主持久化与重排原生视图；失败时回滚。
    applyOrbDock(next)
    void chrome.dispatch({ type: 'dock', dock: next }).catch(() => applyOrbDock(current_dock))
  }

  const down = (event: PointerEvent): void => {
    if (event.button !== 0 || event.isPrimary === false) return
    gesture = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, started: false }
    try { handle.setPointerCapture(event.pointerId) } catch { gesture = null }
  }
  const move = (event: PointerEvent): void => {
    const current = gesture
    if (!current || current.pointerId !== event.pointerId) return
    if (current.started) {
      // 拖动中实时给出方向提示，让用户知道松手会落在哪侧。
      const side = event.clientX > window.innerWidth / 2 ? 'right' : 'left'
      document.documentElement.dataset.orbDockHint = side
      return
    }
    const dx = event.clientX - current.startX
    const dy = event.clientY - current.startY
    if (Math.abs(dx) >= DOCK_DRAG_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
      current.started = true
      root.classList.add('dock-dragging')
    }
  }
  const up = (event: PointerEvent): void => {
    const current = gesture
    if (!current || current.pointerId !== event.pointerId) return
    if (current.started) root.classList.remove('dock-dragging')
    delete document.documentElement.dataset.orbDockHint
    finish(event, false)
  }
  const cancel = (event: PointerEvent): void => {
    const current = gesture
    if (!current || current.pointerId !== event.pointerId) return
    root.classList.remove('dock-dragging')
    delete document.documentElement.dataset.orbDockHint
    finish(event, true)
  }

  handle.addEventListener('pointerdown', down)
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', up)
  handle.addEventListener('pointercancel', cancel)
  eventDisposers.push(() => {
    handle.removeEventListener('pointerdown', down)
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', up)
    handle.removeEventListener('pointercancel', cancel)
    root.classList.remove('dock-dragging')
    delete document.documentElement.dataset.orbDockHint
  })
}

function bindEvents(): void {
  const click = (e: MouseEvent): void => {
    if (disposed || !(e.target instanceof Element)) return
    const t = e.target
    if (PART === 'rail') {
      if (t.closest('#orb-handle')) {
        // 换边拖拽刚结束时，松手产生的 click 不应顺带展开轨道。
        if (dockDragSuppressClick) return
        setExpanded(true)
        // Native keyboard/AX button activation emits click with detail 0, not mousemove.
        if (e.detail === 0) {
          const panel = document.getElementById('orb-panel')
          const current = panel?.querySelector<HTMLElement>('.active .orb-face') ?? panel?.querySelector<HTMLElement>('.orb-face')
          current?.focus({ preventScroll: true })
        }
        return
      }
      if (!expanded || t.closest('#orb-panel')?.hasAttribute('inert')) return
      if (!dragActive) effects?.pulse(t)
    }
    if (t.closest('[data-overflow]')) {
      // 折叠与全量切换时保持面板展开，按新位置重排弧线。
      railTabsExpanded = !railTabsExpanded
      syncPanel()
      return
    }
    if (t.closest('[data-home]')) {
      void chrome.dispatch({ type: 'home' }).catch(() => undefined)
      setExpanded(false)
      return
    }
    const act = t.closest('[data-activate]') as HTMLElement | null
    if (act?.dataset.activate) {
      void chrome.dispatch({ type: 'activate', tabId: act.dataset.activate }).catch(() => undefined)
      setExpanded(false)
      return
    }
    const close = t.closest('[data-close]') as HTMLElement | null
    if (close?.dataset.close) {
      const tabId = close.dataset.close
      if (closingTabs.has(tabId)) return
      const request = { acknowledged: false }
      closingTabs.set(tabId, request)
      if (e.detail > 0 && !('pointerType' in e && e.pointerType === 'touch')) {
        pointerCloseTarget = close
        lastPointer = { x: e.clientX, y: e.clientY, width: window.innerWidth }
        pointerWithinChrome = true
        cancelClose()
      }
      void chrome.dispatch({ type: 'close', tabId }).then(() => { request.acknowledged = true }, () => {
        if (closingTabs.get(tabId) !== request) return
        closingTabs.delete(tabId)
        if (pointerCloseTarget === close) pointerCloseTarget = null
      })
      return
    }
    // Resolve contribution targets in the host/adapter, never from a DOM-supplied plugin/code.
    const contrib = t.closest('[data-contrib]') as HTMLElement | null
    if (contrib?.dataset.contrib) {
      void chrome.dispatch({ type: 'contribution', id: contrib.dataset.contrib }).catch(() => undefined)
      setExpanded(false)
      return
    }
    if (t.closest('[data-settings]')) {
      void chrome.dispatch({ type: 'settings' }).catch(() => undefined)
      if (PART === 'rail') setExpanded(false)
    }
  }
  root.addEventListener('click', click)
  eventDisposers.push(() => root.removeEventListener('click', click))

  if (PART !== 'rail') return

  const keepMouseFocus = (event: MouseEvent) => {
    if (event.button === 0 && event.target instanceof Element && event.target.closest('[data-close]')) event.preventDefault()
  }
  root.addEventListener('mousedown', keepMouseFocus)
  eventDisposers.push(() => root.removeEventListener('mousedown', keepMouseFocus))

  // 真实 DOM 事件，但触发区按状态分流：
  // 收起态只认垂直居中的把手矩形（±6px 容差）——zone 会随 tab 数量撑到接近整窗高，
  // 沿用 zone 判定会让左缘窄条上任何高度（如插件左上角悬浮钮旁的路径）都唤出轨道；
  // 展开态仍用 zone 全域，把手↔圆球间滑动不误收。
  const overChrome = (x: number, y: number): boolean => {
    const target = expanded ? document.getElementById('orb-tabs-zone') : document.getElementById('orb-handle')
    if (!target) return false
    const r = target.getBoundingClientRect()
    const margin = expanded ? 0 : 6
    return x >= r.left - margin && x < r.right + margin
      && y >= r.top - margin && y < r.bottom + margin
  }
  const move = (e: MouseEvent): void => {
    if (pointerFrame && lastPointer?.x === e.clientX && lastPointer.y === e.clientY && lastPointer.width === window.innerWidth) return
    lastPointer = { x: e.clientX, y: e.clientY, width: window.innerWidth }
    pointerWithinChrome = overChrome(e.clientX, e.clientY)
    if (pointerWithinChrome) {
      cancelClose()
      if (!expanded) setExpanded(true)
    } else if (expanded) scheduleClose()
    schedulePointerSync()
  }
  const pointerMove = (event: PointerEvent): void => { if (event.isPrimary && event.pointerType !== 'touch') move(event) }
  const leave = (): void => {
    lastPointer = null
    pointerWithinChrome = false
    syncPointerOverItem()
    if (expanded) scheduleClose()
  }
  const blur = (): void => {
    if (expanded && !pointerWithinChrome) scheduleClose()
  }
  const focusIn = (): void => {
    if (focusExitTimer != null) { window.clearTimeout(focusExitTimer); focusExitTimer = null }
    if (panelHasFocus()) { cancelClose(); scheduleDepthSync(false) }
  }
  const focusOut = (): void => {
    scheduleDepthSync(false)
    if (focusExitTimer != null) window.clearTimeout(focusExitTimer)
    focusExitTimer = window.setTimeout(() => {
      focusExitTimer = null
      if (disposed || !expanded) return
      // 焦点丢失有多种原因，只有"用户真的把指针移出轨道"才该收起：
      // 关闭某个插件条目时，被点的 × 按钮随条目一起从 DOM 移除，
      // 浏览器会补发 focusout —— 那不是离开意图，收起了用户就没法接着关下一个。
      if (pointerWithinChrome) return
      if (!document.hasFocus() || !root.contains(document.activeElement)) scheduleClose()
    }, 0)
  }
  document.documentElement.addEventListener('pointermove', pointerMove, { passive: true })
  document.documentElement.addEventListener('mousemove', move, { passive: true })
  document.documentElement.addEventListener('mouseleave', leave, { passive: true })
  root.addEventListener('focusin', focusIn)
  root.addEventListener('focusout', focusOut)
  window.addEventListener('blur', blur)

  // 滚动或调整窗口后，先更新弧线，再按新位置确定悬停项和名称浮层。
  const panel = document.getElementById('orb-panel')
  const navigate = (event: KeyboardEvent): void => {
    if (!panel || !expanded || panel.inert || event.altKey || event.metaKey || event.ctrlKey) return
    if (event.key === 'Escape') {
      event.preventDefault()
      setExpanded(false)
      return
    }
    const buttons = Array.from(panel.querySelectorAll<HTMLButtonElement>('.orb-face'))
    const index = buttons.findIndex(button => button === document.activeElement)
    if (index < 0) return
    const positions = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: buttons.length - 1 }
    const next = positions[event.key as keyof typeof positions]
    if (next === undefined) return
    event.preventDefault()
    const button = buttons[(next + buttons.length) % buttons.length]
    button.focus({ preventScroll: true })
    button.scrollIntoView({ block: 'nearest' })
  }
  panel?.addEventListener('keydown', navigate)
  const onScroll = (): void => { scheduleDepthSync(); schedulePointerSync(true) }
  panel?.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll, { passive: true })
  eventDisposers.push(() => {
    panel?.removeEventListener('scroll', onScroll)
    panel?.removeEventListener('keydown', navigate)
    window.removeEventListener('resize', onScroll)
    cancelDepthSync()
  })

  eventDisposers.push(() => {
    document.documentElement.removeEventListener('pointermove', pointerMove)
    document.documentElement.removeEventListener('mousemove', move)
    document.documentElement.removeEventListener('mouseleave', leave)
    root.removeEventListener('focusin', focusIn)
    root.removeEventListener('focusout', focusOut)
    window.removeEventListener('blur', blur)
    caption.hide()
    caption.attach(null)
  })
}

/** orb-state 载荷携带档位与主题（主进程 settingsStore 为唯一事实来源），到达即应用 */
function applyState(next: OrbState): void {
  if (disposed) return
  for (const [tabId, request] of closingTabs) {
    if (request.acknowledged || !next.tabs.some(tab => tab.id === tabId)) closingTabs.delete(tabId)
  }
  state = next
  // 诊断：开发态把收到的视图/激活信息打到 orb 视图的 DevTools console。
  // 高亮错位时先看这里——能一眼区分「主壳没推」还是「orb 推了但判断错了」。
  if (import.meta.env.DEV) {
    console.debug('[orb] state', {
      view: next.view,
      activeTabId: next.activeTabId,
      tabs: next.tabs.map(tab => tab.id),
      tabStyle: next.tabStyle
    })
  }
  if (isAnimationLevel(next.animationLevel)) applyAnimLevel(next.animationLevel)
  if (next.theme) applyTheme(next.theme)
  syncPanel()
  if (!readyRequested) {
    readyRequested = true
    void chrome.ready().catch(() => { readyRequested = false })
  }
}

async function boot(): Promise<void> {
  // URL query 优先：首帧即正确档位/主题/停靠边；随后 orb-state 载荷持续校正
  const urlLevel = readUrlAnim()
  if (urlLevel) applyAnimLevel(urlLevel)
  const urlTheme = readUrlTheme()
  if (urlTheme) document.documentElement.dataset.theme = urlTheme
  const urlDock = readUrlDock()
  if (urlDock) document.documentElement.dataset.orbDock = urlDock

  root.className = 'orb-rail'
  root.innerHTML = orbMarkup(PART)
  if (PART === 'rail') effects = createOrbEffects(root)
  caption.attach(document.getElementById('orb-caption'))
  bindEvents()
  bindDockDrag()
  bindDrag()

  let receivedState = false
  offOrbEvent = chrome.onSnapshot(next => {
    receivedState = true
    applyState(next)
  })
  try {
    const next = await chrome.getSnapshot()
    if (receivedState || disposed) return
    applyState(next)
  } catch {
    /* Keep the existing visible fallback while the host retries its state. */
  }
  if (!disposed) syncPanel()
}

void boot()
window.addEventListener('pagehide', disposeDrag, { once: true })
if (import.meta.hot) import.meta.hot.dispose(disposeDrag)
