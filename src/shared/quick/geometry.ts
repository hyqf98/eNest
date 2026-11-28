/** Quick 展开面板圆角与内容边框；mini 原生视图按同一轮廓裁切。 */
export const QUICK_CORNER_RADIUS = 20
export const QUICK_BORDER_WIDTH = 1
/** Quick 小窗默认宽度（px） */
export const QUICK_WIDTH = 720
/**
 * 默认呼出与返回列表时只展示两行常用项。
 * 高度 = 输入条 64 + 边框 1 + 分组标题 22 + 两行卡片 2×60 + 行距 6 + 底部 5 + 气泡余量 18。
 *
 * 最后那 18px 是给「选中项名称气泡」留的：气泡画在卡片下沿（绝对定位，不撑高格子），
 * 第二排的气泡会落在面板之外，没有这块余量就会被窗口边缘裁掉。
 */
export const QUICK_HOME_HEIGHT = 236
export const QUICK_GRID_COLUMNS = 8
export const QUICK_HOME_ROWS = 2
/**
 * Quick 插件态输入条区域高度：quick 渲染层绘制的顶栏（返回/输入/固定）。
 * mini 插件 WebContentsView 从 y=QUICK_BAR_AREA_H 铺满剩余高度。
 * 与 QuickLauncherApp 的 --quick-bar-h 保持一致。
 */
export const QUICK_BAR_AREA_H = 64
/** 插件统一使用最大内容高度；搜索按内容展开，最多达到同一上限。 */
export const QUICK_CONTENT_HEIGHT = 480
export const QUICK_HEIGHT = QUICK_BAR_AREA_H + QUICK_CONTENT_HEIGHT + QUICK_BORDER_WIDTH
