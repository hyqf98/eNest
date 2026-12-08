/**
 * 托盘常驻（三平台一致的「最小化到托盘」实质入口）。
 *
 * `closeBehavior = 'minimize-tray'` 时关窗只隐藏窗口，恢复入口是菜单栏/托盘图标：
 * macOS 在状态栏、Windows 在任务栏通知区、Linux 在 AppIndicator。三平台走同一套，
 * 关掉窗口后 Dock/任务栏不再保留常驻图标，避免「窗口已关但图标还挂着」的错觉。
 * 没有可用图标时降级成最小化，至少系统里还留一项能回到窗口。
 */
import { Menu, Tray, nativeImage } from 'electron'
import { logWarn } from '@main/logs/logService'
import { resolveWindowIcon, resolveTrayIcon } from './applicationIcon'

let tray: Tray | null = null
/** 由宿主注入：点托盘时把主窗显示出来（不直接 import，避免模块环）。 */
let restoreWindow: (() => void) | null = null
/** 由宿主注入：从托盘菜单真正退出（要走 shuttingDown 流程，不能裸调 app.quit）。 */
let quitApp: (() => void) | null = null

export function updateTrayIcon(icon: string): void {
  if (!tray || tray.isDestroyed()) return
  try { tray.setImage(icon) } catch (error) { logWarn('main', `cannot update tray icon: ${String(error)}`) }
}

function buildMenu(): Menu {
  return Menu.buildFromTemplate([
    { label: '显示 eNest', click: () => restoreWindow?.() },
    { type: 'separator' },
    { label: '退出 eNest', click: () => quitApp?.() }
  ])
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
    tray.setToolTip('eNest')
    tray.setContextMenu(buildMenu())
    // Windows：双击托盘图标回到窗口；Linux 很多桌面只响应菜单，所以菜单里也放一份。
    // macOS 状态栏点一下就回主窗（菜单项仍可右键打开）。
    tray.on('double-click', () => restoreWindow?.())
    tray.on('click', () => {
      if (process.platform !== 'win32') restoreWindow?.()
    })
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

export function setTrayHandlers(handlers: { restore: () => void; quit: () => void }): void {
  restoreWindow = handlers.restore
  quitApp = handlers.quit
}
