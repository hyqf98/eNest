/**
 * macOS 的 Dock 图标与「关闭到托盘」联动。
 *
 * 关闭到托盘后窗口隐藏，恢复入口是菜单栏图标；此时 Dock 里再留一个图标会让用户以为
 * 应用还开着窗口。所以关窗时把 Dock 项一并收走，从托盘或 Finder 重新打开主窗时再放回来。
 *
 * 只在用户主动关窗时隐藏；Quick 呼出、系统激活等临时动作不改变这个状态。
 * 其它平台没有 Dock，函数直接返回，调用方不必分平台判断。
 */
import { app } from 'electron'

let hiddenByTray = false

/** 关窗到托盘时隐藏 Dock 项；返回 Dock 是否可作为恢复入口（隐藏后为 false）。 */
export function hideDockForTray(): boolean {
  if (process.platform !== 'darwin' || !app.dock) return false
  if (hiddenByTray) return false
  try {
    app.dock.hide()
    hiddenByTray = true
  } catch { /* Dock 不可用时保持原状，调用方仍有托盘入口 */ }
  return false
}

/** 主窗重新显示时把 Dock 项放回来；未隐藏过则什么也不做。 */
export function restoreDock(): void {
  if (process.platform !== 'darwin' || !app.dock || !hiddenByTray) return
  hiddenByTray = false
  void app.dock.show().catch(() => { /* 用户可能在系统设置里固定了 Dock 行为 */ })
}

/** 是否处于「关闭到托盘」导致的 Dock 隐藏状态。 */
export function isDockHiddenForTray(): boolean {
  return hiddenByTray
}
