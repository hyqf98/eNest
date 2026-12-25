/** 托盘点击时一次性选屏。只保存相对屏幕的位置，异步打开和卡片变高时都使用同一块屏的最新工作区。 */
import { screen, type Display, type Point, type Rectangle } from 'electron'
import {
  TRAY_CARD_MIN_HEIGHT, TRAY_PANEL_INSET, TRAY_PANEL_MAX_HEIGHT, TRAY_PANEL_MAX_SCREEN_RATIO, TRAY_PANEL_SCREEN_INSET, TRAY_PANEL_WIDTH
} from '@shared/tray/geometry'
import { isWaylandWindowSystem } from './linuxWindowSystem'

const ICON_GAP = 6

export interface TrayAnchor {
  displayId: number
  edge: 'top' | 'bottom' | 'left' | 'right'
  /** 在屏幕边缘上的相对位置，改变分辨率或移动屏幕原点后仍能还原。 */
  along: number
  /** 菜单栏自动隐藏时，仍要避开点击时露出的图标。 */
  depth: number
}

function contains(rect: Rectangle, point: Point): boolean {
  return rect.width > 0 && rect.height > 0 && point.x >= rect.x && point.x < rect.x + rect.width
    && point.y >= rect.y && point.y < rect.y + rect.height
}

function anchorAt(display: Display, edge: TrayAnchor['edge'], point: Point, depth = 0): TrayAnchor {
  const { bounds } = display
  const along = edge === 'left' || edge === 'right'
    ? (point.y - bounds.y) / bounds.height
    : (point.x - bounds.x) / bounds.width
  return { displayId: display.id, edge, along, depth }
}

export function trayClickAnchor(icon?: Rectangle, position?: Point): TrayAnchor {
  if (isWaylandWindowSystem()) return { displayId: screen.getPrimaryDisplay().id, edge: 'top', along: .5, depth: 0 }
  // macOS 同一个状态项会出现在多块屏上，事件中的图标矩形有时仍属主屏。按点击瞬间的指针选屏。
  const cursor = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursor)
  const { bounds, workArea } = display
  const hit = position && contains(bounds, position) && icon && contains(icon, position) ? position : cursor
  const validIcon = icon && contains(icon, hit) && icon.width <= bounds.width && icon.height <= bounds.height
  const center = validIcon ? { x: icon.x + icon.width / 2, y: icon.y + icon.height / 2 } : hit
  if (process.platform === 'linux' && !validIcon && !position) return { displayId: display.id, edge: 'top', along: .5, depth: 0 }
  if (process.platform !== 'darwin') {
    if (hit.x < workArea.x) return anchorAt(display, 'left', center)
    if (hit.x >= workArea.x + workArea.width) return anchorAt(display, 'right', center)
    if (hit.y >= bounds.y + bounds.height / 2) {
      return anchorAt(display, 'bottom', center, validIcon ? bounds.y + bounds.height - icon.y : 0)
    }
  }
  return anchorAt(display, 'top', center, validIcon ? icon.y + icon.height - bounds.y : 0)
}

/** macOS 的 activate 也会由重新打开应用触发。只在指针落在 Dock 占用的边缘时呼出卡片。 */
export function dockClickAnchor(): TrayAnchor | null {
  if (process.platform !== 'darwin') return null
  const point = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(point)
  const { bounds, workArea } = display
  if (!contains(bounds, point) || point.y < workArea.y) return null
  // Dock 刚从另一块屏唤出时，新屏可能还没扣除占用空间。沿用已知厚度，坐标始终取点击屏。
  for (const other of screen.getAllDisplays()) {
    const area = other.workArea
    const bottom = other.bounds.y + other.bounds.height - area.y - area.height
    const left = area.x - other.bounds.x
    const right = other.bounds.x + other.bounds.width - area.x - area.width
    if (point.y >= bounds.y + bounds.height - bottom) return anchorAt(display, 'bottom', point, bottom)
    if (point.x < bounds.x + left) return anchorAt(display, 'left', point, left)
    if (point.x >= bounds.x + bounds.width - right) return anchorAt(display, 'right', point, right)
  }
  return null
}

function screenInset(area: Rectangle): number {
  return Math.min(TRAY_PANEL_SCREEN_INSET, Math.floor((Math.min(area.width, area.height) - 1) / 2))
}

export function trayPanelWidth({ workArea }: Display): number {
  return Math.min(TRAY_PANEL_WIDTH, workArea.width - 2 * screenInset(workArea))
}

/** 每次排版都按当前工作区夹紧两个轴，支持负坐标、纵向排列和不同缩放比例。 */
export function trayPanelBounds(anchor: TrayAnchor, contentHeight: number, display: Display): Rectangle {
  const { workArea: area, bounds } = display
  const inset = screenInset(area)
  const width = trayPanelWidth(display)
  const height = Math.min(
    Math.max(TRAY_CARD_MIN_HEIGHT, Math.ceil(contentHeight) + TRAY_PANEL_INSET * 2),
    TRAY_PANEL_MAX_HEIGHT, Math.max(1, Math.floor(area.height * TRAY_PANEL_MAX_SCREEN_RATIO)), area.height - 2 * inset
  )
  const gap = Math.min(ICON_GAP, inset)
  const right = area.x + area.width - width
  const bottom = area.y + area.height - height
  if (anchor.edge === 'left' || anchor.edge === 'right') {
    const center = bounds.y + bounds.height * anchor.along
    const x = anchor.edge === 'left'
      ? Math.max(area.x, bounds.x + anchor.depth) + gap
      : Math.min(area.x + area.width, bounds.x + bounds.width - anchor.depth) - width - gap
    return {
      x: Math.round(Math.max(area.x + gap, Math.min(x, right - gap))),
      y: Math.round(Math.max(area.y + inset, Math.min(center - height / 2, bottom - inset))),
      width, height
    }
  }
  const center = bounds.x + bounds.width * anchor.along
  const y = anchor.edge === 'top'
    ? Math.max(area.y, bounds.y + anchor.depth) + gap
    : Math.min(area.y + area.height, bounds.y + bounds.height - anchor.depth) - height - gap
  return {
    x: Math.round(Math.max(area.x + inset, Math.min(center - width / 2, right - inset))),
    y: Math.round(Math.max(area.y + gap, Math.min(y, bottom - gap))),
    width, height
  }
}
