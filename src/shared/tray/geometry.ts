/** 托盘卡片面板的原生几何；主进程定窗口尺寸，渲染层与隔离小窗按同一组常量排布。 */
import { QUICK_CORNER_RADIUS } from '@shared/quick/geometry'

/** 面板与卡片的圆角沿用 Quick 外轮廓，卡片内缩一级。 */
export const TRAY_CORNER_RADIUS = QUICK_CORNER_RADIUS
export const TRAY_CARD_CORNER_RADIUS = 18
/** 面板外边距：窗口透明区域到卡片边缘，留给阴影与拖动余量。 */
export const TRAY_PANEL_INSET = 9
/** 卡片之间与卡片到面板边缘的间距。 */
export const TRAY_CARD_GAP = 8

/** 414 像素的内容区能容纳两张 203 像素的短卡。 */
export const TRAY_PANEL_WIDTH = 432
export const TRAY_TWO_COLUMN_WIDTH = 380

/**
 * 单张卡片的高度上限。超过后卡片内部滚动，面板里其余卡片仍然可见。
 * 首次打开尚无历史高度时的占位高度。
 */
export const TRAY_CARD_MAX_HEIGHT = 500
export const TRAY_CARD_PLACEHOLDER_HEIGHT = 110
/** 卡片报高度时的最小值，低于它无法容纳标题行。 */
export const TRAY_CARD_MIN_HEIGHT = 48

/** 面板外框的最大高度（含上下留白）；内容再多也在面板内滚动。 */
export const TRAY_PANEL_MAX_HEIGHT = 760
/** 面板总高同时不超过屏幕工作区的这个比例，屏幕很矮时以它为准。 */
export const TRAY_PANEL_MAX_SCREEN_RATIO = 0.8
/** 面板定位时与屏幕边缘保持的距离。 */
export const TRAY_PANEL_SCREEN_INSET = 8

/** 两张相邻的半宽卡片共用一行，落单或窄屏时占满整行。窗口和页面都按这张行表计算。 */
export function trayCardRows<T extends { width?: 'half' | 'full' }>(cards: T[], panelWidth: number): T[][] {
  const rows: T[][] = []
  for (let index = 0; index < cards.length; index++) {
    const card = cards[index]
    if (panelWidth >= TRAY_TWO_COLUMN_WIDTH && card.width === 'half' && cards[index + 1]?.width === 'half') {
      rows.push([card, cards[++index]])
    } else rows.push([card])
  }
  return rows
}

/** 把卡片报来的高度夹到合法区间。 */
export function clampTrayCardHeight(height: unknown): number | null {
  if (typeof height !== 'number' || !Number.isFinite(height)) return null
  return Math.max(TRAY_CARD_MIN_HEIGHT, Math.min(TRAY_CARD_MAX_HEIGHT, Math.round(height)))
}
