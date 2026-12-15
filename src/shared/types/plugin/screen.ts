/** 屏幕区域（设备像素，相对 capture 的 display） */
export interface ScreenBounds {
  x: number
  y: number
  width: number
  height: number
}

/** 截图结果：PNG dataURL 和实际编码的像素尺寸。 */
export interface ScreenCaptureResult {
  dataUrl: string
  width: number
  height: number
  displayId?: number
}

export interface DesktopDipBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface CaptureDisplay {
  id: number
  bounds: DesktopDipBounds
  workArea: DesktopDipBounds
  scaleFactor: number
  primary: boolean
}

/**
 * 截图选区的吸附候选：目标屏上某个窗口落在屏内的可见矩形。
 * 坐标相对目标屏左上角，单位是桌面逻辑像素（DIP），可直接除以 scaleFactor 换成选区页的 CSS 像素。
 * 数组按窗口叠放顺序从前到后排列：同一位置命中多个窗口时，越靠前的候选越位于上层。
 */
export interface ScreenWindowCandidate {
  /** 系统窗口号，只用于同一屏内区分候选，不能当长期标识保存。 */
  id: number
  /** 窗口标题；系统未授予屏幕录制时退回进程名。 */
  name: string
  x: number
  y: number
  width: number
  height: number
}
