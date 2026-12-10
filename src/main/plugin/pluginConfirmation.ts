/**
 * pluginConfirmation — 插件破坏性操作的原生确认。
 * 原生确认完成后再验实例和文档代次，不能把旧请求的回执用于新页面。
 */
import { getRuntimeScope, type PluginRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { assertInteractive, assertInteractionEpoch, getInteractionEpoch, trackNativeInteraction } from '@main/plugin/pluginInteractionPolicy'

const confirmationPending = new WeakSet<PluginRuntimeScope>()
/** 破坏性操作必须有新鲜的原生确认，不接受渲染端传入的布尔值。 */
export async function confirmPluginOperation(pluginId: string, message: string, detail: string,
  options: { title?: string; signal?: AbortSignal; requireVisible?: boolean } = {}): Promise<void> {
  const scope = getRuntimeScope(pluginId)
  if (!scope?.isCurrent() || scope.isClosing) throw new Error('plugin runtime unavailable')
  assertInteractive(scope)
  const interactionEpoch = getInteractionEpoch(scope)
  if (confirmationPending.has(scope)) throw new Error('another operation is awaiting native confirmation')
  confirmationPending.add(scope)
  let releaseInteraction = (): void => {}
  let releaseWindow = (): void => {}
  try {
    const [{ dialog }, { pluginHost }, { acquireQuickInteraction }] = await Promise.all([
      import('electron'), import('@main/plugin/PluginHost'), import('@main/window/createQuickWindow')
    ])
    const win = pluginHost.getContainerWindow(pluginId)
    if (!scope.isCurrent() || scope.isClosing || !win || win.isDestroyed()
      || options.signal?.aborted || options.requireVisible && !pluginHost.isPluginVisible(pluginId)) throw new Error('plugin runtime unavailable')
    assertInteractionEpoch(scope, interactionEpoch)
    assertInteractive(scope)
    releaseWindow = pluginHost.acquireWindowInteraction(pluginId)
    releaseInteraction = acquireQuickInteraction()
    const result = await trackNativeInteraction(dialog.showMessageBox(win, { type: 'warning', title: options.title, message, detail: `插件：${pluginId}\n${detail.slice(0, 1000)}`, buttons: ['取消', '确认操作'], defaultId: 0, cancelId: 0,
      signal: options.signal ? AbortSignal.any([scope.signal, options.signal]) : scope.signal }))
    if (result.response !== 1 || !scope.isCurrent() || scope.isClosing || options.signal?.aborted
      || options.requireVisible && !pluginHost.isPluginVisible(pluginId)) throw new Error('operation cancelled')
  } finally { releaseWindow(); releaseInteraction(); confirmationPending.delete(scope) }
}
