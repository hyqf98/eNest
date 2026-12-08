/** 解析随系统配色切换的窗口与托盘图标；macOS 由应用包声明处理，不在运行期覆盖。 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, BaseWindow, nativeTheme } from 'electron'
import { logWarn } from '@main/logs/logService'

type IconMode = 'light' | 'dark'
const resolved = new Map<IconMode, string | undefined>()

function iconRoots(): string {
  return app.isPackaged ? process.resourcesPath : app.getAppPath()
}

function runtimeIconDir(): string {
  return app.isPackaged ? join(iconRoots(), 'icons') : join(iconRoots(), 'assets', 'icons')
}

export function resolveWindowIcon(): string | undefined {
  if (process.platform === 'darwin') return undefined
  const windows = process.platform === 'win32'
  const dark = windows ? nativeTheme.shouldUseDarkColorsForSystemIntegratedUI : nativeTheme.shouldUseDarkColors
  const mode = dark ? 'dark' : 'light'
  if (resolved.has(mode)) return resolved.get(mode)
  const root = iconRoots()
  const icons = runtimeIconDir()
  const fallback = join(icons, 'enest-icon-256.png')
  const darkIcon = windows ? (app.isPackaged ? join(root, 'window-icons', 'icon.ico') : join(root, 'build', 'icon.ico')) : fallback
  const lightIcon = app.isPackaged ? join(root, 'window-icons', windows ? 'icon-light.ico' : 'icon-light.png')
    : join(icons, 'light', windows ? 'icon.ico' : 'enest-icon-256.png')
  const path = (dark ? [darkIcon, fallback] : [lightIcon, darkIcon, fallback]).find(candidate => existsSync(candidate))
  resolved.set(mode, path)
  return path
}

/**
 * 托盘/菜单栏图标。macOS 用透明底彩色图形（22/44px），深浅菜单栏都清楚；
 * Windows/Linux 沿用带底板与系统配色的窗口图标。
 */
export function resolveTrayIcon(): string | undefined {
  if (process.platform !== 'darwin') return resolveWindowIcon()
  const icons = runtimeIconDir()
  return [
    join(icons, 'tray-icon.png'),
    join(icons, 'tray-icon@2x.png'),
    join(icons, 'enest-icon-256.png')
  ].find(candidate => existsSync(candidate))
}

export function watchSystemIcons(updateTray: (icon: string) => void): void {
  if (process.platform === 'darwin') return
  let current = resolveWindowIcon()
  const update = (): void => {
    const icon = resolveWindowIcon()
    if (!icon || icon === current) return
    current = icon
    for (const win of BaseWindow.getAllWindows()) {
      if (win.isDestroyed()) continue
      try { win.setIcon(icon) } catch (error) { logWarn('main', `cannot update window icon: ${String(error)}`) }
    }
    updateTray(icon)
  }
  nativeTheme.on('updated', update)
  app.once('will-quit', () => nativeTheme.off('updated', update))
}
