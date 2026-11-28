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
