/** 将剪贴板、屏幕和系统工具调用路由给宿主服务；实例身份与交互资格按当前运行代次核对。 */
import { getRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { importGrantedFile } from '@main/plugin/importPrivateFile'
import { manageImageInbox, takeInboxImage } from '@main/plugin/localImageInbox'
import { pluginHost } from '@main/plugin/PluginHost'
import { bindQuickInputHost, clearQuickInput, configureQuickInput, escapeQuickInput } from '@main/plugin/quickInputService'
import { savePluginFile } from '@main/plugin/pluginFiles'
import { getPluginBlob, putPluginBlob, removePluginBlob, putPluginAsset, listPluginAssets, getPluginAsset, removePluginAsset } from '@main/plugin/pluginAssets'
import { listPluginStoredFiles, getPluginStoredFile, removePluginStoredFile, exportPluginStoredFile, revealPluginStoredFile } from '@main/plugin/pluginFileStreams'
import { getMainWindow, sendShellEvent } from '@main/window/createShellWindow'
import { hideQuickWindow, showQuickWindow, getQuickShowRevision } from '@main/window/createQuickWindow'
import { nativeCapabilities, pasteToOriginal, requestNativePermission, type PasteOwner } from '@main/clipboard/nativeClipboard'
import { assertSystemPermission, requestSystemPermission } from '@main/plugin/systemPermissionService'
import { inspectGrantedFilePaths, localFilesFromDrop, revealLocalFile } from '@main/plugin/localFiles'
import { resolvePluginPath } from '@main/plugin/pluginPathResolve'
import { readQuickEnterInput } from '@main/launcher/quickInputContext'
import { startDeadlineTask, getDeadlineTask, pauseDeadlineTask, resumeDeadlineTask, skipDeadlineTask, cancelDeadlineTask } from '@main/timer/deadlineTaskService'
import type { PluginPathResolveInput } from '@shared/types/plugin/paths'
import type { QuickInputConfig } from '@shared/types/plugin-tools'
import type { DeadlineTaskStart } from '@shared/types/deadline-task'
import type { PluginStoredFileReadOptions, PluginStoredFileExportOptions } from '@shared/types/file-stream'
import { assertInteractive, assertInteractionEpoch, getInteractionEpoch } from '@main/plugin/pluginInteractionPolicy'

/**
 * 工具方法 → 是否需要用户亲手操作。只对会弹系统窗口或抢焦点的操作标 true，
 * 其余在后台与 MCP 工具调用中同样可用。
 */
export const PLUGIN_TOOL_INTERACTIVE: Record<string, boolean> = {
  'storage.files.import': false, 'localFiles.imageInbox': false, 'localFiles.takeInboxImage': false,
  'quickInput.configure': false, 'quickInput.release': false, 'quickInput.escape': false, 'quickInput.readContext': false, 'ui.openSettings': true,
  'storage.blobs.put': false, 'storage.blobs.get': false, 'storage.blobs.remove': false,
  'storage.assets.put': false, 'storage.assets.list': false, 'storage.assets.get': false, 'storage.assets.remove': false, 'storage.assets.delete': false,
  'storage.files.list': false, 'storage.files.get': false, 'storage.files.remove': false, 'storage.files.export': true, 'storage.files.reveal': true,
  'shell.saveFile': true, 'shell.saveTextFile': true,
  'shell.resolvePath': false,
  'clipboard.capabilities': false, 'clipboard.requestPermission': true,
  'clipboard.paste': true, 'clipboard.inspectFiles': false, 'clipboard.revealFile': true,
  'deadlineTasks.start': false, 'deadlineTasks.get': false, 'deadlineTasks.pause': false,
  'deadlineTasks.resume': false, 'deadlineTasks.skip': false, 'deadlineTasks.cancel': false
}
let bound = false
export function bindPluginTools(): void {
  if (bound) return
  bound = true
  bindQuickInputHost({
    current: () => pluginHost.getQuickPlugin(),
    owns: id => pluginHost.isQuickInputOwner(id),
    detached: id => pluginHost.getPlacement(id).kind === 'detached',
    publish: (id, event) => pluginHost.sendSurfaceEvent(id, event),
    focus: id => { pluginHost.focusPlugin(id) },
    send: (id, event) => pluginHost.sendEvent(id, event),
    dismiss: id => pluginHost.dismissQuickPlugin(id)
  })
}
function pasteOwner(pluginId: string): PasteOwner {
  const scope = getRuntimeScope(pluginId), container = pluginHost.getPlacement(pluginId).kind
  assertInteractive(pluginId)
  const interactionEpoch = getInteractionEpoch(scope!)
  const placementRevision = pluginHost.getPlacementRevision(pluginId)
  let revision = getQuickShowRevision(), hidden = false
  const runtimeCurrent = () => {
    assertInteractionEpoch(scope!, interactionEpoch)
    assertInteractive(scope!)
    return !!scope?.isCurrent() && !scope.isClosing && pluginHost.getPlacementRevision(pluginId) === placementRevision
  }
  const isCurrent = () => runtimeCurrent() && (container !== 'quick' || getQuickShowRevision() === revision && (hidden ? !pluginHost.getQuickPlugin() : pluginHost.getQuickPlugin() === pluginId))
  return {
    isCurrent,
    beforePaste() {
      if (container !== 'quick' || !isCurrent()) return
      hideQuickWindow('clipboard-paste'); hidden = true; revision = getQuickShowRevision()
      return async () => {
        if (!isCurrent()) return
        const canRestore = () => runtimeCurrent() && !pluginHost.getQuickPlugin()
        if (await showQuickWindow(canRestore) && canRestore()) await pluginHost.openPlugin(pluginId, undefined, { container: 'quick' })
      }
    }
  }
}
export async function dispatchPluginTool(pluginId: string, method: string, args: unknown[]): Promise<unknown> {
  const first = args[0] as never
  switch (method) {
    case 'storage.files.import': return importGrantedFile(pluginId, String(args[0] ?? ''))
    case 'localFiles.imageInbox': return manageImageInbox(pluginId, String(args[0] ?? ''))
    case 'localFiles.takeInboxImage': return takeInboxImage(pluginId, String(args[0] ?? ''))
    case 'quickInput.configure': return configureQuickInput(pluginId, first as QuickInputConfig)
    case 'quickInput.release': clearQuickInput(pluginId); return true
    case 'quickInput.escape': assertInteractive(pluginId); return escapeQuickInput(pluginId)
    case 'quickInput.readContext': {
      // Auto-hide retains ownership; an explicit exit must not expose a previous search.
      const scope = getRuntimeScope(pluginId)
      if (!scope?.isCurrent() || scope.isClosing || !pluginHost.isQuickInputOwner(pluginId)) return null
      return readQuickEnterInput(pluginId, scope.owner.generation)
    }
    case 'ui.openSettings': {
      assertInteractive(pluginId)
      hideQuickWindow('plugin-settings'); pluginHost.hideAllViews()
      const win = getMainWindow(); if (win && !win.isDestroyed()) { win.show(); win.focus() }
      sendShellEvent({ type: 'plugin-open-settings', pluginId }); return true
    }
    case 'storage.blobs.put': return putPluginBlob(pluginId, first)
    case 'storage.blobs.get': return getPluginBlob(pluginId, String(args[0] ?? ''))
    case 'storage.blobs.remove': return removePluginBlob(pluginId, String(args[0] ?? ''))
    case 'storage.assets.put': return putPluginAsset(pluginId, first)
    case 'storage.assets.list': return listPluginAssets(pluginId)
    case 'storage.assets.get': return getPluginAsset(pluginId, String(args[0] ?? ''))
    case 'storage.assets.remove':
    case 'storage.assets.delete': return removePluginAsset(pluginId, String(args[0] ?? ''))
    case 'storage.files.list': return listPluginStoredFiles(pluginId, first)
    case 'storage.files.get': return getPluginStoredFile(pluginId, String(args[0] ?? ''), args[1] as PluginStoredFileReadOptions | undefined)
    case 'storage.files.remove': return removePluginStoredFile(pluginId, String(args[0] ?? ''))
    case 'storage.files.export': return exportPluginStoredFile(pluginId, String(args[0] ?? ''), args[1] as PluginStoredFileExportOptions | undefined)
    case 'storage.files.reveal': return revealPluginStoredFile(pluginId, String(args[0] ?? ''))
    case 'shell.saveFile': case 'shell.saveTextFile': return savePluginFile(pluginId, first)
    case 'shell.resolvePath': return resolvePluginPath(pluginId, first as PluginPathResolveInput)
    case 'clipboard.capabilities': return nativeCapabilities()
    // 请求辅助功能授权：统一由系统权限服务弹说明框、跳系统设置，插件只拿最终状态。
    case 'clipboard.requestPermission': {
      assertInteractive(pluginId)
      if (process.platform === 'linux') {
        // Linux Wayland 的剪贴板授权走桌面 portal，由原生 helper 的 requestPermission 完成。
        const requested = await requestNativePermission()
        const permissionState = requested.paste ? 'granted' as const
          : requested.permissionState ?? (requested.permissionRequired ? 'denied' as const : 'notDetermined' as const)
        return { ...await nativeCapabilities(), permissionState }
      }
      const snapshot = await requestSystemPermission(pluginId, 'accessibility', '回贴内容到其他程序')
      return { ...await nativeCapabilities(), permissionState: snapshot.status === 'granted' ? 'granted' as const : snapshot.status === 'denied' ? 'denied' as const : 'notDetermined' as const }
    }
    case 'clipboard.paste':
      assertInteractive(pluginId)
      await assertSystemPermission(pluginId, 'accessibility', '回贴内容到其他程序')
      return pasteToOriginal(getRuntimeScope(pluginId)?.signal, pasteOwner(pluginId))
    case 'clipboard.inspectFiles': return inspectGrantedFilePaths(pluginId, first)
    case 'clipboard.revealFile': {
      const scope = getRuntimeScope(pluginId)
      const handles = await localFilesFromDrop(pluginId, [String(args[0] ?? '')])
      if (!scope?.isCurrent() || scope.isClosing) throw new Error('plugin runtime is closing or stale')
      return handles[0] ? revealLocalFile(pluginId, handles[0].id) : false
    }
    case 'deadlineTasks.get': return getDeadlineTask(pluginId, String(args[0] ?? ''))
    case 'deadlineTasks.start': return startDeadlineTask(pluginId, first as DeadlineTaskStart)
    case 'deadlineTasks.pause': return pauseDeadlineTask(pluginId, String(args[0] ?? ''))
    case 'deadlineTasks.resume': return resumeDeadlineTask(pluginId, String(args[0] ?? ''))
    case 'deadlineTasks.skip': return skipDeadlineTask(pluginId, String(args[0] ?? ''))
    case 'deadlineTasks.cancel': return cancelDeadlineTask(pluginId, String(args[0] ?? ''))
    default: throw new Error('Unknown plugin tool method')
  }
}
