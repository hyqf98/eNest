/** 插件分类展示色（效率/开发/设计/媒体/其它）— DevConsole、shellStore、设置页等共用单一来源 */
export const PLUGIN_CATEGORY_COLORS: Record<string, string> = {
  效率: '#5b8cff',
  开发: '#3ddc97',
  设计: '#a78bfa',
  媒体: '#38bdf8',
  其它: '#f5a524'
}

/** 未匹配到分类枚举时的兜底色 */
export const PLUGIN_CATEGORY_COLOR_DEFAULT = '#f5a524'

/** 按分类名取展示色；未知名回退默认色 */
export function pluginCategoryColor(category: string): string {
  return PLUGIN_CATEGORY_COLORS[category] ?? PLUGIN_CATEGORY_COLOR_DEFAULT
}

/** Tab / orb 轨道圆球图标显示边长（px） */
export const PLUGIN_ICON_DISPLAY_TAB = 20
/** 图标圆角 / 容器边长 比例（≈28%，与 app 图标语言一致） */
export const PLUGIN_ICON_RADIUS_RATIO = 0.28
/** 显示层 object-fit；源图非正方形时 cover 居中裁切 */
export const PLUGIN_ICON_OBJECT_FIT = 'cover' as const
