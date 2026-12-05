/** 在壳、Quick 和独立容器之间移动同一原生视图；同插件迁移串行执行，失败尽力复原。 */
import type { WebContentsView } from 'electron'
import { pluginChromeBarHeight } from '@shared/window/chrome'
import type { PluginUiConfig } from '@shared/types/plugin/presentation'
import type { PluginPlacement } from '@shared/types/plugin-window'
import { getMainWindow, getPluginContentBounds } from '@main/window/createShellWindow'
import { ensureQuickWindow, getQuickPluginBounds, getQuickPluginParent } from '@main/window/createQuickWindow'
import { getDetachedParent, getDetachedPluginBounds } from '@main/window/detachedPluginWindows'
import { getFloatParent, getFloatPluginBounds } from '@main/window/floatPluginWindow'
import { raiseTransientViews } from '@main/window/transientViews'

export function pluginViewParent(pluginId: string, placement: PluginPlacement) {
  if (placement.kind === 'detached') return getDetachedParent(pluginId)
  if (placement.kind === 'float') return getFloatParent(pluginId)
  if (placement.kind === 'quick') return getQuickPluginParent()
  return getMainWindow()?.contentView
}

function pluginViewBounds(pluginId: string, placement: PluginPlacement, ui: PluginUiConfig) {
  if (placement.kind === 'detached') return getDetachedPluginBounds(pluginId)
  if (placement.kind === 'float') return getFloatPluginBounds(pluginId)
  if (placement.kind === 'quick') return getQuickPluginBounds()
  return getPluginContentBounds(pluginChromeBarHeight(ui.chrome))
}

export function relocatePluginView(pluginId: string, view: WebContentsView, ui: PluginUiConfig, source: PluginPlacement, target: PluginPlacement): void {
  if (target.kind === 'quick') ensureQuickWindow()
  const sourceParent = pluginViewParent(pluginId, source), targetParent = pluginViewParent(pluginId, target)
  if (!targetParent) throw new Error('target plugin window is unavailable')
  const oldBounds = view.getBounds()
  const bounds = pluginViewBounds(pluginId, target, ui)
  try {
    sourceParent?.removeChildView(view)
    targetParent.addChildView(view)
    view.setBounds(bounds)
    raiseTransientViews()
  } catch (error) {
    try { targetParent.removeChildView(view); sourceParent?.addChildView(view); view.setBounds(oldBounds) } catch { /* renderer/parent may have closed */ }
    throw error
  }
}

export class PluginViewTransfers {
  private operations = new Map<string, Promise<void>>()

  run(pluginId: string, action: () => Promise<void>): Promise<void> {
    const previous = this.operations.get(pluginId)
    const operation = (previous ? previous.catch(() => {}) : Promise.resolve()).then(action)
    this.operations.set(pluginId, operation)
    void operation.finally(() => {
      if (this.operations.get(pluginId) === operation) this.operations.delete(pluginId)
    }).catch(() => {})
    return operation
  }

  has(pluginId: string): boolean { return this.operations.has(pluginId) }

  values(): IterableIterator<Promise<void>> { return this.operations.values() }
}
