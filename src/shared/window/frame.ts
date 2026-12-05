import type { HomeAction } from '@shared/types/home'

export type WindowControl = Extract<HomeAction, { type: 'window' }>['control']

/** 原生窗口轮廓与自绘控制按钮共用的几何参数，单位为 DIP。 */
export const DESKTOP_CORNER_RADIUS = 12
export const WINDOW_BUTTON_LAYOUT = { left: 20, diameter: 12, pitch: 20 } as const
