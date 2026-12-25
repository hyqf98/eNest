/** 原生窗口按内容调整，渲染页保留能测量完整卡片的视口。单位均为桌面逻辑像素。 */
export const DROPLET_IDLE_WIDTH = 112
export const DROPLET_IDLE_HEIGHT = 32
export const DROPLET_RADIUS = DROPLET_IDLE_HEIGHT / 2
export const DROPLET_EXPANDED_WIDTH = 384
export const DROPLET_EXPANDED_HEIGHT = 276
/** 顶部紧邻工作区，左右与底部只给阴影和回弹留出很小的空间。 */
export const DROPLET_TOP_GAP = 4
export const DROPLET_FRAME_INSET = 8
export const DROPLET_WINDOW_WIDTH = DROPLET_EXPANDED_WIDTH + DROPLET_FRAME_INSET * 2
export const DROPLET_WINDOW_HEIGHT = DROPLET_EXPANDED_HEIGHT + DROPLET_TOP_GAP + DROPLET_FRAME_INSET

interface Size { width: number; height: number }

/** 限制渲染页可申请的窗口范围。视口与窗口同轴，切换到更小的显示器时卡片仍在屏内。 */
export function dropletLayout(area: Size & { x: number; y: number }, content: Size) {
  const viewportWidth = Math.min(DROPLET_WINDOW_WIDTH, Math.max(1, area.width - 24))
  const viewportHeight = Math.min(DROPLET_WINDOW_HEIGHT, Math.max(1, Math.floor(area.height * 0.6)))
  const width = Math.min(viewportWidth, Math.max(DROPLET_IDLE_WIDTH, Math.ceil(content.width)) + 2 * DROPLET_FRAME_INSET)
  const height = Math.min(viewportHeight, Math.max(DROPLET_IDLE_HEIGHT, Math.ceil(content.height)) + DROPLET_TOP_GAP + DROPLET_FRAME_INSET)
  return {
    window: { x: Math.round(area.x + (area.width - width) / 2), y: area.y, width, height },
    view: { x: Math.round((width - viewportWidth) / 2), y: 0, width: viewportWidth, height: viewportHeight }
  }
}
