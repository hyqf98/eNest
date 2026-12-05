import { resolvePluginViews, type PluginLaunchMode, type PluginLaunchTarget, type PluginViewsConfig } from '@shared/types/plugin/presentation'

/** 按插件声明选择布局或回退值，不在此处决定 WebContentsView 的实际挂载位置。 */
export function resolvePluginLayoutMode(
  views: Partial<PluginViewsConfig> | null | undefined,
  requested: PluginLaunchMode
): PluginLaunchMode {
  const resolved = resolvePluginViews(views)
  return resolved.layouts.includes(requested) ? requested : resolved.default
}

export function resolvePluginLaunchPresentation(
  views: Partial<PluginViewsConfig> | null | undefined,
  requested: PluginLaunchTarget
): { target: PluginLaunchTarget; layoutMode: PluginLaunchMode } {
  const layoutMode = resolvePluginLayoutMode(views, requested)
  return { target: layoutMode, layoutMode }
}
