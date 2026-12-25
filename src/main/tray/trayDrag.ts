/** 托盘的左键手势归原生窗口。隔离卡片不参与判定，鼠标跨越多张卡片仍只有一次拖放。 */
import { screen, type MouseInputEvent, type Point, type WebContents } from 'electron'
import type { TrayPanelEvent } from '@shared/types/tray'

type DragEvent = Extract<TrayPanelEvent, { type: 'drag' }>
const HOLD_MS = 260
const DRAG_DISTANCE = 7

export function trayDrag(contents: WebContents, origin: () => Point, canStart: () => boolean, send: (message: DragEvent) => void) {
  let press: Point | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let dragging = false
  let cancelled = false

  // 多进程子框的 x / y 相对于子框自身。以同一屏幕坐标系定位，避免把第二行当作第一行。
  function localPoint(input: MouseInputEvent): Point {
    const point = input.globalX != null && input.globalY != null
      ? { x: input.globalX, y: input.globalY } : screen.getCursorScreenPoint()
    const bounds = origin()
    return { x: point.x - bounds.x, y: point.y - bounds.y }
  }

  function emit(phase: DragEvent['phase'], point: Point) {
    const zoom = contents.getZoomFactor()
    send({ type: 'drag', phase, x: point.x / zoom, y: point.y / zoom })
  }

  function begin() {
    clearTimeout(timer)
    if (!press || !canStart()) return
    dragging = true
    emit('start', press)
  }

  function cancel() {
    clearTimeout(timer)
    const moving = dragging
    if (press && moving) emit('cancel', press)
    if (press) cancelled = true
    press = undefined
    dragging = false
    return moving
  }

  // 已经变成拖动的鼠标抬起不能再给卡片签发一次「打开」手势。
  function mouse(input: MouseInputEvent) {
    if (input.type === 'mouseDown' && input.button === 'left') {
      cancel()
      cancelled = false
      if (canStart()) {
        press = localPoint(input)
        timer = setTimeout(begin, HOLD_MS)
      }
    } else if (input.type === 'mouseMove' && press) {
      const point = localPoint(input)
      if (!dragging && Math.hypot(point.x - press.x, point.y - press.y) >= DRAG_DISTANCE) begin()
      if (dragging) emit('move', point)
    } else if (input.type === 'mouseUp' && input.button === 'left') {
      clearTimeout(timer)
      const consumed = dragging || cancelled
      if (dragging) emit('drop', localPoint(input))
      press = undefined
      dragging = cancelled = false
      return consumed
    } else if (input.type === 'mouseWheel' && !dragging) cancel()
    return false
  }

  contents.on('blur', cancel)
  contents.once('destroyed', () => clearTimeout(timer))
  return { mouse, cancel }
}
