/**
 * 托盘常驻（三平台一致的「最小化到托盘」实质入口）。
 *
 * `closeBehavior = 'minimize-tray'` 时关窗只隐藏窗口，恢复入口是菜单栏/托盘图标：
 * macOS 在状态栏、Windows 在任务栏通知区、Linux 在 AppIndicator。没有可用图标时降级成最小化。
 *
 * 插件可以经清单声明往托盘放两样东西：右键菜单项与卡片。菜单由宿主按声明绘制，
 * 点击后以命令激活唤起插件；卡片在左键单击时弹出的面板里显示。宿主只认「清单声明 + 来源插件」，
 * 不为任何插件写专属分支。
 *
 * 左键单击：有可显示的卡片就弹面板，没有就和以前一样恢复主窗。
 */
import { app, Menu, Tray, nativeImage, type MenuItemConstructorOptions } from 'electron'
import { logInfo, logWarn } from '@main/logs/logService'
import type { TrayMenuContribution } from '@shared/types/plugin/contributions'
import { resolveTrayIcon } from './applicationIcon'
import { dockClickAnchor, trayClickAnchor, type TrayAnchor } from './trayPanelPlacement'
import { hasTrayCards, readTrayMenuGroups, trayText } from '@main/tray/trayPanelService'

let tray: Tray | null = null
/** 由宿主注入：点托盘时把主窗显示出来（不直接 import，避免模块环）。 */
let restoreWindow: (() => void) | null = null
/** 由宿主注入：从托盘菜单真正退出（要走 shuttingDown 流程，不能裸调 app.quit）。 */
let quitApp: (() => void) | null = null
/** 由宿主注入：打开 Quick 小窗。 */
let openQuick: (() => void) | null = null
/** 由宿主注入：打开设置页的托盘分区。 */
let openTraySettings: (() => void) | null = null
let togglePanel: ((anchor: TrayAnchor) => Promise<void>) | undefined
/** 插件在运行时改写的菜单项状态；键 = 插件 id + 菜单项 id。实例退役后回到清单声明。 */
const menuState = new Map<string, { label?: string; checked?: boolean }>()
let customToolTip = ''

/** 开发版和安装版可以同时运行，悬停即可辨认两个相同的菜单栏图标。 */
function trayToolTip(): string {
  if (customToolTip) return customToolTip
  return app.isPackaged ? 'eNest' : text('eNest（开发版）', 'eNest (Development)')
}

export function updateTrayIcon(icon: string): void {
  if (!tray || tray.isDestroyed()) return
  try { tray.setImage(icon) } catch (error) { logWarn('main', `cannot update tray icon: ${String(error)}`) }
}

const text = (zh: string, en: string): string => trayText(zh, { 'zh-CN': zh, 'en-US': en })

/** 菜单分组；每组是一个带子菜单的条目，子项按清单顺序。 */
function pluginGroups(): MenuItemConstructorOptions[] {
  return readTrayMenuGroups().map(group => ({
    label: group.pluginName,
    submenu: group.items.map((item): MenuItemConstructorOptions => {
      const state = menuState.get(`${group.pluginId}:${item.id}`)
      return {
        label: state?.label ?? trayText(item.label, item.labels),
        ...(item.toggle || state?.checked !== undefined ? { type: 'checkbox' as const, checked: (state?.checked ?? false) === true } : {}),
        click: () => { void activateMenuItem(group.pluginId, item) }
      }
    })
  }))
}

function buildMenu(): Menu {
  const template: MenuItemConstructorOptions[] = [
    { label: text('显示 eNest', 'Show eNest'), click: () => restoreWindow?.() },
    { label: text('打开 Quick', 'Open Quick'), click: () => openQuick?.() }
  ]
  const groups = pluginGroups()
  if (groups.length) template.push({ type: 'separator' }, ...groups)
  template.push({ type: 'separator' })
  // 只有真的有插件往托盘放了东西时才给设置入口，否则用户点进去看到一张空卡片。
  if (groups.length || hasTrayCards()) {
    template.push({ label: text('托盘设置…', 'Tray Settings…'), click: () => openTraySettings?.() }, { type: 'separator' })
  }
  template.push({ label: text('退出 eNest', 'Quit eNest'), click: () => quitApp?.() })
  return Menu.buildFromTemplate(template)
}

/**
 * 菜单是否预先挂在图标上。
 *
 * macOS 不能预挂：系统一旦发现有挂着的菜单，就把左键单击也拿去弹菜单，click 事件不再触发。
 * 所以 macOS 不预挂，左键留给面板，右键那一刻当场建菜单弹出。
 * Windows 右键由系统弹菜单、Linux 的很多桌面环境只认预挂的菜单，这两个平台保持预挂。
 */
const trayMenuIsAttached = process.platform !== 'darwin'

/** 贡献点变更、语言切换、设置页开关后调用：按当前声明重新建菜单。 */
export function rebuildTrayMenu(): void {
  if (!tray || tray.isDestroyed() || !trayMenuIsAttached) return
  try { tray.setContextMenu(buildMenu()) } catch (error) { logWarn('main', `tray menu rebuild failed: ${String(error)}`) }
}

/** 语言变更时重建菜单；由设置处理器在广播给插件后调用。 */
export function onTrayLocaleChanged(): void {
  if (tray && !tray.isDestroyed()) tray.setToolTip(trayToolTip())
  rebuildTrayMenu()
}

/** 原生点击立即锁定位置。确实无法呈现时恢复主窗，避免收起到托盘后失去入口。 */
function handlePanelClick(anchor: TrayAnchor): boolean {
  if (!togglePanel || !hasTrayCards()) return false
  void togglePanel(anchor).catch(error => {
    logWarn('tray', `panel unavailable on display ${anchor.displayId}: ${String(error)}`)
    restoreWindow?.()
  })
  return true
}

/** Dock 和顶部状态栏使用同一张面板，普通的应用激活仍由主窗处理。 */
export function handleDockClick(): boolean {
  if (!app.dock?.isVisible()) return false
  const anchor = dockClickAnchor()
  return !!anchor && handlePanelClick(anchor)
}

/**
 * 挂上托盘图标；返回是否真的挂上了。
 *
 * 调用方（关闭按钮 / window-all-closed）用它决定关窗行为：托盘挂不上时
 * hide 之后用户就没有任何恢复入口了，那种情况下必须降级成「最小化」，
 * 至少任务栏/Dock 里还留着一项。
 *
 * 幂等：托盘常驻，不随窗口 show/hide 反复创建销毁
 * （Windows 反复 new Tray 会留残影图标，Linux 会让 AppIndicator 重排）。
 */
export function ensureTray(): boolean {
  if (tray && !tray.isDestroyed()) return true
  const path = resolveTrayIcon()
  if (!path) {
    logWarn('main', 'tray icon unavailable; skip tray registration')
    return false
  }
  try {
    const image = nativeImage.createFromPath(path)
    if (image.isEmpty()) throw new Error('empty tray icon')
    // macOS 菜单栏用模板图：系统按菜单栏深浅自动上色（深色栏渲染成白色），
    // 与系统其它状态图标一致。图形本身是实心六边形环，尺寸由 22pt 图片决定。
    if (process.platform === 'darwin') image.setTemplateImage(true)
    tray = new Tray(image)
    tray.setToolTip(trayToolTip())
    if (trayMenuIsAttached) tray.setContextMenu(buildMenu())
    // Windows：双击托盘图标回到窗口；Linux 很多桌面只响应菜单，所以菜单里也放一份。
    tray.on('double-click', () => restoreWindow?.())
    // 三个平台都响应系统派发的左键。右键是否由系统管理不影响卡片入口。
    tray.on('click', (_event, bounds, position) => {
      if (!handlePanelClick(trayClickAnchor(bounds, position))) restoreWindow?.()
    })
    if (!trayMenuIsAttached) {
      // 右键当场建菜单弹出。菜单是这一刻才建的，插件改了菜单项或设置页关了卡片，下次右键自然就是新的。
      tray.on('right-click', () => {
        try { tray?.popUpContextMenu(buildMenu()) } catch (error) { logWarn('main', `tray menu popup failed: ${String(error)}`) }
      })
    }
    return true
  } catch (error) {
    logWarn('main', `tray registration failed: ${(error as Error).message}`)
    tray = null
    return false
  }
}

export function destroyTray(): void {
  if (!tray) return
  try { tray.destroy() } catch { /* 退出流程里可能已释放 */ }
  tray = null
}

export function setTrayHandlers(handlers: {
  restore: () => void
  quit: () => void
  openQuick?: () => void
  openTraySettings?: () => void
  togglePanel?: (anchor: TrayAnchor) => Promise<void>
}): void {
  restoreWindow = handlers.restore
  quitApp = handlers.quit
  openQuick = handlers.openQuick ?? null
  openTraySettings = handlers.openTraySettings ?? null
  togglePanel = handlers.togglePanel
  rebuildTrayMenu()
}

/** 插件运行时改写自己的菜单项；只对清单里已声明的项生效。 */
export function setTrayMenuState(pluginId: string, id: string, state: { label?: string; checked?: boolean }): boolean {
  if (!readTrayMenuGroups().some(group => group.pluginId === pluginId && group.items.some(item => item.id === id))) return false
  const key = `${pluginId}:${id}`
  if (state.label === undefined && state.checked === undefined) return false
  const previous = menuState.get(key) ?? {}
  menuState.set(key, { ...(state.label !== undefined ? { label: state.label } : previous.label !== undefined ? { label: previous.label } : {}),
    ...(state.checked !== undefined ? { checked: state.checked } : previous.checked !== undefined ? { checked: previous.checked } : {}) })
  rebuildTrayMenu()
  return true
}

/** 插件实例退役后清掉它改写过的菜单项状态，菜单回到清单声明。 */
export function releaseTrayMenuState(pluginId: string): void {
  let changed = false
  for (const key of [...menuState.keys()]) if (key.startsWith(`${pluginId}:`)) { menuState.delete(key); changed = true }
  if (changed) rebuildTrayMenu()
}

/** 改托盘悬停提示；最长 64 个字符，空串恢复默认。 */
export function setTrayToolTip(value: unknown): boolean {
  const next = typeof value === 'string' ? value.trim().slice(0, 64) : ''
  customToolTip = next
  if (!tray || tray.isDestroyed()) return true
  try { tray.setToolTip(trayToolTip()) } catch { return false }
  return true
}

/**
 * 用户点了某个插件的菜单项。可切换项先翻转勾选；随后唤起插件并下发功能码，
 * 插件在命令处理器里响应，不再另发事件。点击到执行之间插件可能被停用或升级，提交前再核对一次。
 */
async function activateMenuItem(pluginId: string, item: TrayMenuContribution): Promise<void> {
  const { pluginRegistry } = await import('@main/plugin/PluginRegistry')
  const { invokePluginActivation, commandOutcome } = await import('@main/launcher/pluginActivation')
  const installedRevision = pluginRegistry.getInstalledRevision()
  if (item.toggle) {
    const previous = menuState.get(`${pluginId}:${item.id}`)
    setTrayMenuState(pluginId, item.id, { checked: !((previous?.checked ?? false) === true) })
  }
  const current = (): boolean => pluginRegistry.isEnabled(pluginId) && pluginRegistry.getInstalledRevision() === installedRevision
    && !!readTrayMenuGroups().some(group => group.pluginId === pluginId && group.items.some(row => row.id === item.id && row.code === item.code))
  if (!current()) return
  try {
    // 原生菜单点击是亲手操作：快捷键命令同一条路，就绪最长 15 秒。
    const outcome = commandOutcome(await invokePluginActivation(pluginId, 'command', { code: item.code, reason: 'launcher', guard: current }))
    if (outcome.type !== 'done') throw new Error('Tray menu activation must finish without presenting a view')
    logInfo('tray', `menu activated ${pluginId}/${item.id}`)
  } catch (error) {
    logWarn('tray', `menu activation ${pluginId}/${item.id}: ${String(error)}`)
  }
}
