/** 内容区标题栏高度（壳子 renderer）— 与 CSS --titlebar-h 保持一致 */
export const TITLEBAR_HEIGHT = 36
/** 原生子视图不能覆盖这条唤出区，否则壳页面收不到顶部鼠标事件。 */
export const TITLEBAR_REVEAL_HEIGHT = 8
/** 插件工具条高度：default / minimal / none */
export const PLUGIN_BAR_HEIGHT = 48
export const PLUGIN_BAR_HEIGHT_MINIMAL = 28
export const PLUGIN_BAR_HEIGHT_NONE = 0

/**
 * 原生导航 chrome（主窗口内顶层 WebContentsView，非独立窗口）：
 * orb 仅使用 rail，收起为左缘透明窄条（仅把手可见），hover 展开拓宽；设置位于轨道末尾。
 * classic 使用左下缘的设置侧签，仅悬停或键盘聚焦时展开。插件内容全宽渲染（inset 恒 0）。
 */
export const ORB_RAIL_COLLAPSED_W = 14
export const ORB_RAIL_EXPANDED_W = 84
/**
 * 悬停名称浮层额外需要的宽度：视图在展开宽度之外再拓宽这么多，
 * 让名称文字画在视图内部而不是溢出到视图边界外（DOM 无法越过 WebContentsView 边界）。
 * 值需要覆盖 CSS 里 .orb-caption 的 max-width（220px）+ 圆球右侧间隙。
 */
export const ORB_RAIL_CAPTION_EXTRA_W = 236
/** classic dock 的收起热区及展开尺寸 */
export const ORB_DOCK_REVEAL_W = 12
export const ORB_DOCK_VIEW_W = 80
export const ORB_DOCK_VIEW_H = 72
/** classic 设置钮的 CSS 左/下内间距；原生视图本身不另加外边距 */
export const ORB_DOCK_PAD_LEFT = 18
export const ORB_DOCK_PAD_BOTTOM = 18

/** 按 manifest.ui.chrome 计算插件条像素高度 */
export function pluginChromeBarHeight(
  chrome: 'default' | 'minimal' | 'none' | undefined
): number {
  if (chrome === 'none') return PLUGIN_BAR_HEIGHT_NONE
  if (chrome === 'minimal') return PLUGIN_BAR_HEIGHT_MINIMAL
  return PLUGIN_BAR_HEIGHT
}

/** 壳子 chrome 线性图标描边（Lucide 风格，区间 1.5–1.75） */
export const UI_ICON_STROKE_WIDTH = 1.75
