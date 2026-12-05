/** 顶部辅助表面只命中挂件所在区域。工作区避开菜单栏，在另一块屏的顶部触点按需迁移。 */
import { screen, type BrowserWindow, type Display, type Rectangle } from 'electron'
import { IpcChannels } from '@shared/types/ipc'
import { isWaylandWindowSystem } from './linuxWindowSystem'

export function topEdgeBounds(display: Display): Rectangle {
  const area = display.workArea, fallback = isWaylandWindowSystem()
  return { x: area.x, y: area.y, width: fallback ? Math.min(area.width, 560) : area.width, height: Math.min(area.height, fallback ? 240 : 368) }
}
export function attachTopEdge(win: BrowserWindow, initial: Display, moved: (display: Display) => void) {
  const fallback = isWaylandWindowSystem()
  let display = initial, bounds = topEdgeBounds(display), regions: Rectangle[] = [], ignored: boolean | undefined, near = false, heldUntil = 0
  function update(next: Display): void {
    display = next; bounds = topEdgeBounds(display); regions = []; near = false; win.setBounds(bounds); moved(next)
  }
  function tick(): void {
    if (fallback || win.isDestroyed() || !win.isVisible()) return
    const point = screen.getCursorScreenPoint(), nearest = screen.getDisplayNearestPoint(point), area = nearest.workArea
    const knot = Math.abs(point.x - area.x - area.width / 2) <= 40 && point.y >= area.y && point.y < area.y + 19
    if (knot && nearest.id !== display.id) update(nearest)
    const localX = point.x - bounds.x, localY = point.y - bounds.y
    const hit = knot || regions.some(rect => localX >= rect.x && localY >= rect.y && localX < rect.x + rect.width && localY < rect.y + rect.height)
    const ignore = !hit && Date.now() > heldUntil
    if (ignored !== ignore) { ignored = ignore; win.setIgnoreMouseEvents(ignore) }
    if (near !== hit) { near = hit; win.webContents.send(IpcChannels.AuxiliaryMessage, { type: 'enest:edge-hover', inside: hit }) }
  }
  if (!fallback) win.setIgnoreMouseEvents(true)
  const timer = fallback ? undefined : setInterval(tick, 60); timer?.unref()
  return {
    fallback, update,
    followPointer() { if (!fallback) { const next = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()); if (next.id !== display.id) update(next) } },
    hold(down: boolean) { heldUntil = down ? Date.now() + 15000 : 0 },
    regions(value: Rectangle[]) {
      if (!Array.isArray(value) || value.length > 48 || value.some(rect => !rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width < 0 || rect.height < 0)) throw new Error('命中区域无效')
      regions = value.map(rect => ({ x: Math.max(0, rect.x), y: Math.max(0, rect.y), width: Math.min(bounds.width, rect.width), height: Math.min(bounds.height, rect.height) })); tick()
    },
    close() { clearInterval(timer) }
  }
}
