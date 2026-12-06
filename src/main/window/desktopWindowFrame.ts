/** 统一创建桌面外框、标题栏控件和平台背景处理，让主窗与插件独立窗共用原生几何。 */
import { BaseWindow, type BaseWindowConstructorOptions } from 'electron'
import { TITLEBAR_HEIGHT } from '@shared/window/chrome'
import { DESKTOP_CORNER_RADIUS, WINDOW_BUTTON_LAYOUT, type WindowControl } from '@shared/window/frame'
import { trackWindowShape } from './windowShape'

export function createDesktopWindow(options: BaseWindowConstructorOptions & { backgroundColor: string }, controlsEdge: 'left' | 'right' = 'left'): BaseWindow {
  const linux = process.platform === 'linux'
  const { left, diameter, pitch } = WINDOW_BUTTON_LAYOUT
  const buttonPosition = (width: number) => ({
    x: controlsEdge === 'right' ? Math.max(0, width - left - diameter - 2 * pitch) : left,
    y: (TITLEBAR_HEIGHT - diameter) / 2,
  })
  const win = new BaseWindow({
    ...options, frame: false, roundedCorners: true, hasShadow: true,
    // Windows 可缩放的无边框窗口默认保留 WS_THICKFRAME，系统在左、右、下各留一圈缩放边框，
    // 而 setShape 的原点在这圈边框外侧，圆角裁剪因此错位并把左边框裁成一条常驻竖线。
    // 代价是没有系统阴影与窗口动画（已实测）：DWM 的非客户区渲染随样式位一起关闭。
    // 拖边缘与四角缩放不受影响，Chromium 自己响应命中测试，不依赖这个样式位；
    // Electron 文档称会失去拖边缩放，在当前版本上与实测不符。
    // 要保留阴影就得用系统度量算出那圈边框（Electron 的几何 API 不包含它），需要新增原生调用能力，暂不做。
    thickFrame: process.platform !== 'win32',
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden', trafficLightPosition: buttonPosition(options.width ?? 0) } : {}),
    ...(linux ? { transparent: true, backgroundColor: '#00000000' } : {}),
  })
  if (process.platform === 'darwin' && controlsEdge === 'right') {
    let lastWidth = options.width
    const alignButtons = () => {
      const { width } = win.getContentBounds()
      if (width === lastWidth) return
      lastWidth = width
      win.setWindowButtonPosition(buttonPosition(width))
    }
    alignButtons()
    win.on('resize', alignButtons)
  }
  if (linux) win.contentView.setBackgroundColor(options.backgroundColor)
  trackWindowShape(win, DESKTOP_CORNER_RADIUS, linux ? win.contentView : undefined)
  return win
}

export function setDesktopWindowBackground(win: BaseWindow, color: string): void {
  if (process.platform === 'linux') win.contentView.setBackgroundColor(color)
  else win.setBackgroundColor(color)
}

export function applyWindowControl(win: BaseWindow | null, control: WindowControl): boolean {
  if (!win || win.isDestroyed()) return false
  switch (control) {
    case 'close': win.close(); break
    case 'minimize': win.minimize(); break
    case 'zoom': if (win.isMaximized()) win.unmaximize(); else win.maximize(); break
    default: return false
  }
  return true
}
