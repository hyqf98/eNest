/** 为 Linux 原生几何选择窗口系统分支；显式 Ozone 参数优先于桌面会话推断。 */
import { app } from 'electron'

export function isWaylandWindowSystem(): boolean {
  if (process.platform !== 'linux') return false
  const ozone = app.commandLine.getSwitchValue('ozone-platform')
  if (ozone === 'x11' || ozone === 'wayland') return ozone === 'wayland'
  return process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY
}
