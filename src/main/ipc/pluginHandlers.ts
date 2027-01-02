/**
 * pluginHandlers — 插件 IPC 调用分发器
 * 职责：接收插件 preload 发起的 `plugin:call`，校验发送者身份与运行实例，按 method 分发到具体实现；
 *       把「会弹系统窗口的操作」限制在用户亲手操作时，其余能力在后台与 MCP 调用中同样可用；
 *       转发 `plugin:lifecycle-ack`（关闭、休眠、保存确认）到 PluginHost。
 * 被 registerPluginHandlers 在 index.ts 中注册。
 * 关键依赖：PluginHost（识别 sender）、systemPermissionService（系统层授权）、SettingsStore、
 * PluginSettingsBridge、themePacks、pluginStorage（storage.local 落 enest.db）、
 * quickHotkey（Quick 热键冲突预检，经 pluginRuntimeHotkeys 间接使用）。
 *
 * 体量说明：本文件是插件公开方法的唯一分发点，方法表、亲手操作判定与 switch 分支必须同处一文件才能
 * 逐行对照，拆成多文件会让「表里有、分支没有」这类错配难以审计（plugin-contracts 静态检查也依赖这一对应关系）。
 * 具体实现都下沉在各自的服务模块里，这里只做校验与转发，因此按整块保留。
 */
import { fetchForPlugin } from '@main/net/pluginFetch'
import { websocketConnect, websocketSend, websocketClose } from '@main/net/websocketService'
import { isPluginPageUrl } from '@main/plugin/pluginSessionPolicy'
import { callPluginBackend, stopPluginBackend } from '@main/plugin/pluginBackendRpc'
import { reconcileService, serviceStatus } from '@main/plugin/pluginServiceRuntime'
import { isServiceSettingKey } from '@main/plugin/pluginServiceDeclaration'
import { isPluginSettingKey } from '@shared/plugin/settingsKeys'
import { callPluginBackground, refreshPluginBackgrounds } from '@main/plugin/pluginBackgroundRuntime'
import { isResidentSettingKey } from '@main/launcher/pluginActivation'
import { openWebLoginWindow, parseWebLoginRequest, webLoginOrigins } from '@main/window/webLoginWindow'
import { clipboard, ipcMain, nativeImage, Notification } from 'electron'
import { APP_NAME } from '@shared/shell/application'
import type { PluginCallRequest, PluginCallResult, PluginCallTraceEntry } from '@shared/types/ipc/pluginRpc'
import type { PluginEventPayload } from '@shared/types/ipc/pluginEvents'
import { IpcChannels } from '@shared/types/ipc'
import type { AppLocale } from '@shared/types/locale'
import type { PluginManifest } from '@shared/types/plugin/manifest'
import type { ScreenBounds } from '@shared/types/plugin/screen'
import type { SettingsSectionContribution } from '@shared/types/plugin/contributions'
import type { ThemePack } from '@shared/types/appearanceRegistration'
import { resolvePluginUi } from '@shared/types/plugin/presentation'
import { clearPluginStorage, commitPluginStorage, flushPluginStorage, getPluginStorageValue, initPluginStorage, removePluginStorageValue, setPluginStorageValue } from '@main/db/pluginStorage'
import type { PluginStorageOperation } from '@shared/types/storage'
import { pluginHost } from '@main/plugin/PluginHost'
import { hideQuickWindow } from '@main/window/createQuickWindow'
import { pickLocalFiles, readLocalFile, localFilesFromDrop, listLocalFiles, revealLocalFile, openLocalFile, trashLocalFile, trashLocalChildren, startLocalWatch, stopLocalWatchById, prepareLocalDrag, startLocalDrag, endLocalDrag } from '@main/plugin/localFiles'
import { grantDirectory, listDirectoryGrants, refreshDirectoryGrantState, revokeDirectory } from '@main/plugin/localDirectoryGrant'
import type { LocalFilePickOptions, PluginInputContext } from '@shared/types/local-files'
import { socketClose, socketConnect, socketList, socketSend, socketServeWs, type SocketConnectInput } from '@main/net/socketBridge'
import { renameLocalFile, renameLocalFiles, pickLocalSaveFile } from '@main/plugin/localFiles'
import { releaseLocalFileHandles } from '@main/plugin/localFiles'
import { sysProcesses, sysPorts, sysCpuUsage, sysKill } from '@main/sys/sysInspectService'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { getRuntimeScope, type PluginRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { randomUUID } from 'node:crypto'
import { bindPluginTools, dispatchPluginTool, PLUGIN_TOOL_INTERACTIVE } from '@main/ipc/pluginToolsHandlers'
import { getSessionValue, setSessionValue, removeSessionValue, clearPluginSession } from '@main/plugin/PluginSessionStore'
import { requestSystemPermission, SYSTEM_PERMISSION_KINDS, systemPermissionSnapshot } from '@main/plugin/systemPermissionService'
import type { SystemPermissionKind } from '@shared/types/plugin/permission'
import { registerRuntimeHotkey, unregisterRuntimeHotkey } from '@main/hotkey/pluginRuntimeHotkeys'
import { logInfo, logWarn } from '@main/logs/logService'
import { resolveThemeTokens } from '@main/theme/resolveThemeCss'
import { pluginSettingsBridge } from '@main/settings/PluginSettingsBridge'
import { settingsStore } from '@main/settings/SettingsStore'
import { showNotification } from '@main/window/notificationOverlay'
import { themePackRegistry } from '@main/theme/themePacks'
import { appearanceService } from '@main/theme/appearanceService'
import { contributionRegistry } from '@main/contrib/ContributionRegistry'
import { associationService } from '@main/openWith/associationService'
import { resolveQuickQuery } from '@main/launcher/quickProviders'
import { resolveTrayCardQuery } from '@main/tray/trayPanelService'
import { dropletNotify, dropletStartActivity, dropletUpdateActivity, dropletEndActivity, dropletTakesOver, dropletNotifyFromToast } from '@main/droplet/dropletService'
import { onTrayLocaleChanged, setTrayMenuState, setTrayToolTip } from '@main/window/trayService'
import { sendShellEvent } from '@main/window/createShellWindow'
import { captureScreen, listCaptureDisplays, resolveCaptureDisplay } from '@main/screen/screenService'
import { listScreenWindows } from '@main/screen/windowListService'
import { openAuxiliaryWindow, sendAuxiliaryMessage, closeAuxiliaryWindow, listAuxiliaryWindows } from '@main/window/pluginAuxiliaryWindows'
import { openFileStream, writeFileStream, finishFileStream, abortFileStream } from '@main/plugin/pluginFileStreams'
import { writeClipboardText, writeClipboardImage, writeClipboardFiles } from '@main/clipboard/clipboardNativeEvents'
import type { AuxiliaryOpen, AuxiliaryUpdate } from '@shared/types/auxiliary'
import type { FileStreamOpen } from '@shared/types/file-stream'
import { vaultSet, vaultHas, vaultRemove } from '@main/vault/secretVault'
import { assertInteractive, interactionError, interactionErrorCode, isIndexSyncActivation, isNonInteractive, runHostRpc } from '@main/plugin/pluginInteractionPolicy'
import { getLaunchIndexState, replaceLaunchIndex, markLaunchIndexDirty } from '@main/launcher/launchIndex'
import { registerPluginActivationHandlers } from '@main/launcher/pluginActivation'
import { openExternalGated } from '@main/plugin/externalLinkGate'
import { registerPluginHomeContributionHandler, registerPluginLifecycleAcknowledgement } from '@main/ipc/pluginLifecycleHandlers'

const runtimeLeases = new Map<string, { release: () => void; unregister: () => void; scope: PluginRuntimeScope }>()
const CLOSE_SAFE = /^(storage\.|files\.stream\.(write|finish|abort)$|auxiliary\.(send|close)$|runtime\.release$|backend\.stop$|net\.socket\.close$)/

/**
 * 会弹系统窗口、抢走用户焦点的操作只能在用户亲手点击时执行；
 * 后台运行和 MCP 工具调用一律拒绝，并返回「需要你在插件里亲手操作」。
 * 不弹窗口的能力（截图、剪贴板、联网、通知、结束进程等）在后台同样可用。
 * 截图与录屏的系统权限检查在 screenService 内部执行（靠近实际采集，等待授权期间可复核实例）。
 */
const METHOD_INTERACTIVE: Record<string, boolean> = {
  'openWith.register': false,
  'openWith.unregister': false,
  'contribute.replaceLaunchIndex': false,
  'contribute.launchIndexState': false,
  'contribute.markLaunchIndexDirty': false,
  'backend.call': false,
  'backend.stop': false,
  // 查询本插件声明的常驻服务状态：只读本插件自己的运行事实。
  'service.status': false,
  'background.call': false,
  'auxiliary.open': false,
  'auxiliary.send': false,
  'auxiliary.close': false,
  'auxiliary.list': false,
  'files.stream.open': false,
  'files.stream.write': false,
  'files.stream.finish': false,
  'files.stream.abort': false,
  ...PLUGIN_TOOL_INTERACTIVE,
  'runtime.acquire': false,
  'runtime.release': false,
  'ui.setTitle': false,
  'ui.setIcon': false,
  'ui.setBadge': false,
  'state.setDirty': false,
  'ui.resize': false,
  'ui.setHeight': false,
  'ui.openInShell': true,
  'ui.enterFloat': false,
  'ui.exitFloat': true,
  'ui.getPlacement': false,
  'ui.setInputContext': false,
  'ui.focus': true,
  'ui.focusSearch': true,
  'ui.dismissQuick': true,
  'ui.hide': true,
  'localFiles.read': false,
  'localFiles.pick': true,
  'localFiles.pickSave': true,
  'localFiles.fromDrop': true,
  'localFiles.release': false,
  'localFiles.list': false,
  'localFiles.reveal': true,
  'localFiles.open': true,
  'localFiles.trash': true,
  'localFiles.trashChildren': true,
  'localFiles.directoryGrants': false,
  'localFiles.watch': false,
  'localFiles.unwatch': false,
  // 持续目录授权会弹原生选择框和警告框，只认亲手点击；查询状态后台也能用
  'localFiles.grantDirectory': true,
  'localFiles.directoryGrant': false,
  'localFiles.revokeDirectory': true,
  'localFiles.prepareDrag': false,
  // A prepared export is already a caller-owned capability; asking during dragstart cancels the gesture.
  'localFiles.startDrag': false,
  'localFiles.endDrag': false,
  'ui.toast': false,
  // 托盘：只改本插件自己的菜单项状态与悬停提示，不弹窗口；回传卡片内容按请求编号核对。
  'tray.setMenuState': false,
  'tray.setToolTip': false,
  'tray.respondCard': false,
  // 水滴屏按需展示消息与活动，不抢焦点。只有用户实际点击水滴才允许宿主打开插件。
  'droplet.notify': false,
  'droplet.startActivity': false,
  'droplet.updateActivity': false,
  'droplet.endActivity': false,
  'log.write': false,
  'settings.register': false,
  'settings.get': false,
  'settings.set': false,
  'storage.get': false,
  'storage.set': false,
  'storage.remove': false,
  'storage.clear': false,
  'storage.flush': false,
  'storage.commit': false,
  'storage.session.get': false,
  'storage.session.set': false,
  'storage.session.remove': false,
  'storage.session.clear': false,
  'clipboard.readText': false,
  'clipboard.writeText': false,
  'clipboard.readImage': false,
  'clipboard.writeImage': false,
  'clipboard.writeFiles': false,
  'screen.capture': false,
  'screen.displays': false,
  // 只读窗口矩形，不取内容、不弹窗；吸附候选缺了也不影响手动框选。
  'screen.windows': false,
  'system.permission.status': false,
  'system.permission.request': true,
  'net.fetch': false,
  'shell.openExternal': true,
  'launcher.authorizeSession': true,
  'launcher.endSession': false,
  'launcher.showQuick': true,
  'launcher.showWorkspace': true,
  'launcher.pickTarget': true,
  'launcher.activateTarget': false,
  'launcher.forgetTarget': false,
  // 在应用内窗口登录外部站点：会打开一个窗口，只认亲手点击。
  'web.login': true,
  'notify': false,
  'theme.register': false,  'theme.getTokens': false,
  'theme.getAppearance': false,
  'hotkey.register': false,
  'hotkey.unregister': false,
  'contribute.registerQuickProvider': false,
  'contribute.unregisterQuickProvider': false,
  'contribute.respondQuickQuery': false,
  'i18n.getLocale': false,
  'vault.set': false,
  'vault.has': false,
  'vault.remove': false,
  'net.websocket.connect': false,
  'net.websocket.send': false,
  'net.websocket.close': false,
  'net.socket.connect': false,
  'net.socket.send': false,
  'net.socket.close': false,
  'net.socket.list': false,
  'net.socket.serveWs': false,
  'fs.rename': false,
  'fs.renameBatch': false,
  'sys.processes': false,
  'sys.ports': false,
  'sys.cpuUsage': false,
  // 结束进程前有原生确认框（保护壳子进程与 PID 1），属于会打断用户的操作。
  'sys.kill': true
}

/** 向指定插件的存活 webContents 推送 plugin:event 负载（找不到/已销毁则静默丢弃） */
function sendPluginEvent(pluginId: string, payload: PluginEventPayload): void {
  if (!pluginHost.isOpened(pluginId)) return
  pluginHost.sendEvent(pluginId, payload)
}

/** 调用跟踪环形缓冲上限（最近 N 条，超长丢弃最旧） */
const PLUGIN_CALL_TRACE_LIMIT = 200

/**
 * plugin:call 流量环形缓冲（DevConsole「调用跟踪」面板数据源）。
 * 记录走对象字面量 + push + 超长 shift，不做字符串拼接/时间格式化，
 * 保证热路径零额外开销。浅拷贝返回，防外部篡改缓冲本体。
 */
const pluginCallTrace: PluginCallTraceEntry[] = []

/** 读取最近 plugin:call 调用跟踪（浅拷贝，最新在后） */
export function getPluginCallTrace(): PluginCallTraceEntry[] {
  return pluginCallTrace.slice()
}

/** 慢调用阈值；超过它的调用写一条性能日志，全部调用都记量太大。 */
const SLOW_CALL_MS = 2000
// 系统选择器和权限窗口会等待用户响应。完整耗时保留在调用跟踪中，成功返回时不计作性能告警。
const USER_WAIT_METHODS = new Set(['localFiles.pick', 'localFiles.pickSave', 'launcher.pickTarget', 'system.permission.request'])

/** 追加一条调用跟踪（热路径：纯对象操作，永不抛错）。失败或慢调用另写一条性能日志。 */
function recordPluginCall(entry: PluginCallTraceEntry, cancelled = false): void {
  pluginCallTrace.push(entry)
  if (pluginCallTrace.length > PLUGIN_CALL_TRACE_LIMIT) pluginCallTrace.shift()
  // 实例关闭按约定中断正在执行的调用，开发者仍可在调用跟踪里查看取消记录。
  if (cancelled || (entry.ok && (entry.durationMs < SLOW_CALL_MS || USER_WAIT_METHODS.has(entry.method)))) return
  // 动态导入：加载本模块的测试按名字白名单替换日志服务，其中没有 writeLog。
  void import('@main/logs/logService').then(({ writeLog }) => writeLog({
    kind: 'performance', level: entry.ok ? 'warn' : 'error', source: 'plugin-call', pluginId: entry.pluginId,
    message: `${entry.method} ${entry.ok ? 'slow' : 'failed'} in ${entry.durationMs}ms${entry.error ? `: ${entry.error}` : ''}`
  })).catch(() => {})
}

/**
 * 向所有已打开插件广播 locale-change（settings.general.locale 变化时
 * 由 shellHandlers.ShellSetSettings 调用）。
 */
export function broadcastPluginLocale(locale: AppLocale): void {
  pluginHost.broadcastEvent({ type: 'locale-change', locale })
  // 托盘菜单由主进程绘制，文案不会随插件页面一起更新，需要重建。
  onTrayLocaleChanged()
}

/** 插件 UI 常传对象形参；与宿主位置参数签名对齐 */
function asObj(args: unknown[]): Record<string, unknown> {
  const a0 = args[0]
  return a0 && typeof a0 === 'object' && !Array.isArray(a0)
    ? (a0 as Record<string, unknown>)
    : {}
}

function argStr(args: unknown[], objKey: string, pos: number): string {
  const o = asObj(args)
  if (o[objKey] != null) return String(o[objKey])
  return String(args[pos] ?? '')
}

/** 按 method 分发到具体实现；权限已按「是否需要亲手操作」与系统权限两套规则前置处理 */
async function dispatch(
  pluginId: string,
  method: string,
  args: unknown[],
  manifest: PluginManifest,
  launcherAction?: (args: unknown[]) => Promise<unknown>
): Promise<unknown> {
  if (method in PLUGIN_TOOL_INTERACTIVE) {
    return dispatchPluginTool(pluginId, method, args)
  }
  switch (method) {
    case 'launcher.authorizeSession':
    case 'launcher.endSession':
    case 'launcher.showQuick':
    case 'launcher.showWorkspace':
    case 'launcher.pickTarget':
    case 'launcher.activateTarget':
    case 'launcher.forgetTarget':
      if (!launcherAction) throw new Error('Launcher request was not authorized')
      return launcherAction(args)
    case 'openWith.register': return associationService.register(pluginId, args[0])
    case 'openWith.unregister': return associationService.unregister(pluginId, args[0])
    case 'contribute.replaceLaunchIndex': return replaceLaunchIndex(pluginId, args[0])
    case 'contribute.launchIndexState': return getLaunchIndexState(pluginId)
    case 'contribute.markLaunchIndexDirty': return markLaunchIndexDirty(pluginId)
    case 'background.call': {
      // 后台能力由插件声明的开关控制，不再经过任何权限询问；
      // 后台页面能调的宿主方法本身是封闭白名单（只有自身数据与事件），不会弹系统窗口。
      const scope = getRuntimeScope(pluginId)
      if (!scope?.isCurrent() || scope.isClosing) throw new Error('plugin runtime is closing or stale')
      return callPluginBackground(pluginId, args[0], args[1], args[2])
    }
    case 'auxiliary.open': {
      // 录屏表面会持续捕获屏幕并压在其它窗口之上；后台与 MCP 调用不允许打开。
      const input = (args[0] ?? {}) as { entry: string; capture?: unknown; alwaysOnTop?: unknown; placement?: unknown }
      if ((input.capture || input.alwaysOnTop === true || input.placement === 'top-edge') && isNonInteractive(pluginId)) {
        throw interactionError('interaction-required', '录屏或置顶窗口需要你在插件里亲手打开')
      }
      return openAuxiliaryWindow(pluginId, args[0] as AuxiliaryOpen)
    }
    case 'auxiliary.send': return sendAuxiliaryMessage(pluginId, String(args[0] ?? ''), args[1], args[2] as AuxiliaryUpdate | undefined)
    case 'auxiliary.close': return closeAuxiliaryWindow(pluginId, String(args[0] ?? ''))
    case 'auxiliary.list': return listAuxiliaryWindows(pluginId)
    case 'files.stream.open': return openFileStream(pluginId, args[0] as FileStreamOpen)
    case 'files.stream.write': return writeFileStream(pluginId, String(args[0] ?? ''), args[1] as number, args[2] as ArrayBuffer)
    case 'files.stream.finish': return finishFileStream(pluginId, String(args[0] ?? ''))
    case 'files.stream.abort': return abortFileStream(pluginId, String(args[0] ?? ''))
    case 'backend.call': return callPluginBackend(pluginId, args[0], args[1], args[2])
    case 'backend.stop': return stopPluginBackend(pluginId)
    case 'service.status': return serviceStatus(pluginId)
    case 'runtime.acquire': {
      const scope = getRuntimeScope(pluginId)
      if (!scope?.isCurrent() || scope.isClosing || scope.signal.aborted) throw new Error('plugin runtime unavailable')
      if (args[0] !== undefined && (typeof args[0] !== 'string' || args[0].length > 160)) throw new Error('runtime reason must be a string of at most 160 characters')
      if (runtimeLeases.size >= 4096 || [...runtimeLeases.values()].filter(lease => lease.scope === scope).length >= 128) throw new Error('runtime activity lease limit reached')
      const token = randomUUID()
      const release = scope.acquireActivity(String(args[0] ?? 'plugin task'))
      const unregister = scope.addDisposer(() => { release(); runtimeLeases.delete(token) })
      runtimeLeases.set(token, { release, unregister, scope })
      return token
    }
    case 'runtime.release': {
      const token = String(args[0] ?? '')
      const lease = runtimeLeases.get(token)
      if (lease && lease.scope === getRuntimeScope(pluginId)) { lease.release(); lease.unregister(); runtimeLeases.delete(token) }
      return undefined
    }

    case 'ui.openInShell':
      assertInteractive(pluginId)
      pluginHost.pinToShell(pluginId)
      return true
    case 'ui.enterFloat':
      // 请求置顶的悬浮窗会压住其它程序；不要求置顶的按普通放置处理，后台也能用。
      if (asObj(args).alwaysOnTop !== false && isNonInteractive(pluginId)) {
        throw interactionError('interaction-required', '置顶悬浮窗需要你在插件里亲手打开')
      }
      return await pluginHost.floatPlugin(pluginId, args[0])
    case 'ui.exitFloat':
      assertInteractive(pluginId)
      return await pluginHost.exitFloat(pluginId)
    case 'ui.getPlacement':
      return pluginHost.getPlacementKind(pluginId)
    case 'ui.setInputContext':
      pluginHost.setInputContext(pluginId, args[0] as PluginInputContext)
      return true
    case 'ui.focus':
      assertInteractive(pluginId)
      return pluginHost.focusPlugin(pluginId)
    case 'ui.focusSearch':
      assertInteractive(pluginId)
      return pluginHost.focusSearch(pluginId)
    case 'ui.dismissQuick': {
      assertInteractive(pluginId)
      // 插件提交完成主动收起小窗（如回车回贴/复制后）；走统一隐藏语义，
      // 下次呼出仍恢复本插件。非 quick 挂载者调用为无操作。
      if (pluginHost.getQuickPlugin() !== pluginId) return false
      hideQuickWindow('plugin-dismiss')
      return true
    }
    case 'ui.hide': {
      // 插件主动让出前台（如开始录屏时切回桌面）：quick 挂载收起小窗，
      // 主窗挂载最小化主窗；不改变挂载关系，下次唤起即恢复本插件视图。
      assertInteractive(pluginId)
      if (pluginHost.getQuickPlugin() === pluginId) {
        hideQuickWindow('plugin-hide')
        return true
      }
      const win = pluginHost.getContainerWindow(pluginId)
      if (!win || win.isDestroyed()) return false
      win.minimize()
      return true
    }
    case 'localFiles.read': return readLocalFile(pluginId, asObj(args) as { handleId: string; encoding?: 'text' | 'dataUrl'; maxBytes?: number })
    case 'localFiles.pick': return pickLocalFiles(pluginId, asObj(args) as LocalFilePickOptions)
    case 'localFiles.fromDrop': return localFilesFromDrop(pluginId, args[0] as string[])
    case 'localFiles.release': {
      const ids = args[0]
      if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => typeof id !== 'string' || id.length > 128)) throw new Error('Invalid file handles')
      return releaseLocalFileHandles(pluginId, ids.map(id => ({ id })))
    }
    case 'localFiles.list': return listLocalFiles(pluginId, asObj(args) as { handleId: string; relativePath?: string })
    case 'localFiles.reveal': return revealLocalFile(pluginId, String(args[0] ?? ''))
    case 'localFiles.open': return openLocalFile(pluginId, String(args[0] ?? ''))
    case 'localFiles.trash': return trashLocalFile(pluginId, String(args[0] ?? ''))
    case 'localFiles.trashChildren': return trashLocalChildren(pluginId, args[0])
    case 'localFiles.directoryGrants': return listDirectoryGrants(pluginId)
    case 'localFiles.watch': {
      const o = asObj(args)
      return startLocalWatch(pluginId, {
        handleId: o.handleId != null ? o.handleId : args[0],
        relativePath: o.relativePath,
        recursive: o.recursive === true
      })
    }
    case 'localFiles.unwatch': return stopLocalWatchById(pluginId, String(args[0] ?? ''))
    case 'localFiles.grantDirectory': return grantDirectory(pluginId, args[0])
    case 'localFiles.directoryGrant': return refreshDirectoryGrantState(pluginId)
    case 'localFiles.revokeDirectory': return revokeDirectory(pluginId, args[0])
    case 'localFiles.prepareDrag': return prepareLocalDrag(pluginId, asObj(args).handleIds as string[])
    case 'localFiles.startDrag': return startLocalDrag(pluginId, String(args[0] ?? ''))
    case 'localFiles.endDrag': return endLocalDrag(pluginId)
    case 'ui.setTitle': {
      return pluginHost.setTitle(pluginId, args[0])
    }
    case 'ui.setIcon': {
      return pluginHost.setIcon(pluginId, args[0])
    }
    case 'ui.setBadge': {
      return pluginHost.setBadge(pluginId, args[0])
    }
    case 'state.setDirty': {
      // 插件未保存标记（基础能力）：更新重启前的脏检测与一键保存依赖此上报
      if (typeof args[0] !== 'boolean') throw new Error('setDirty expects a boolean')
      pluginHost.setPluginDirty(pluginId, args[0])
      return true
    }
    case 'ui.resize': {
      const size = args[0] as { width?: number; height?: number } | undefined
      if (!size || typeof size !== 'object') throw new Error('invalid size')
      for (const value of [size.width, size.height]) {
        if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) {
          throw new Error('invalid size')
        }
      }
      pluginHost.resizePlugin(pluginId, size)
      return true
    }
    case 'ui.setHeight': {
      const raw = Number(args[0])
      if (!Number.isFinite(raw) || raw <= 0) throw new Error('invalid height')
      pluginHost.resizePlugin(pluginId, { height: raw })
      return true
    }
    case 'ui.toast': {
      // 应用内提示不抢焦点，后台与 MCP 调用同样可用。
      const scope = getRuntimeScope(pluginId)
      if (!scope || !scope.isCurrent() || scope.isClosing) throw new Error('plugin runtime unavailable')
      const container = pluginHost.getContainerWindow(pluginId)
      // 最小化时有些平台仍报告窗口可见。仅在水滴确实接收消息后才跳过原通知渠道。
      const hidden = container && !container.isDestroyed() && (!container.isVisible() || container.isMinimized())
      if (hidden && dropletTakesOver() && dropletNotifyFromToast(pluginId, args[0], manifest.name)) return true
      showNotification(container, args[0], {
        owner: scope, source: manifest.name, signal: scope.signal, fromPlugin: true
      })
      return true
    }
    case 'log.write': {
      // 不要求可交互：后台或正在关闭的插件同样需要留下记录。归属取自宿主的运行上下文。
      const { writePluginLog } = await import('@main/plugin/pluginLog')
      writePluginLog(pluginId, args[0])
      return true
    }
    case 'settings.register': {
      const section = args[0] as SettingsSectionContribution
      if (!section?.id || !section.title) throw new Error('invalid settings section')
      const items = Array.isArray(section.items) ? section.items.filter(item => isPluginSettingKey(item?.key)) : []
      pluginSettingsBridge.register(pluginId, {
        id: section.id,
        title: section.title,
        schemaVersion: section.schemaVersion,
        items
      })
      // 用已持久化值覆盖 bridge 中的 default，保证重启后 settings.get 读到上次写入
      const persisted = settingsStore.getPluginSettings(pluginId)
      for (const item of items) {
        if (item?.key && item.key in persisted) {
          pluginSettingsBridge.set(pluginId, item.key, persisted[item.key])
        }
      }
      return true
    }
    case 'settings.get': {
      const key = String(args[0] ?? '')
      if (!isPluginSettingKey(key)) throw new Error('reserved plugin settings key')
      // 持久化值优先（壳子/重启后写入），bridge 仅作未落盘时的 default 兜底
      const persisted = settingsStore.getPluginSettings(pluginId, key)
      if (Object.hasOwn(persisted, key)) return persisted[key]
      return pluginSettingsBridge.get(pluginId, key)
    }
    case 'settings.set': {
      const key = String(args[0] ?? '')
      if (!isPluginSettingKey(key)) throw new Error('reserved plugin settings key')
      const value = args[1]
      // key 白名单：必须在该插件注册的 settings item keys 内（运行时 register +
      // manifest contributes.settings 统一入 contributions 表），或为该插件声明的
      // resident / 常驻服务设置键（插件自有设置 UI 场景），防止任意键写库。
      // 服务开关键只接受布尔值：它直接决定宿主是否拉起一个常驻进程。
      const serviceSetting = isServiceSettingKey(manifest, key)
      if (!pluginSettingsBridge.isWritableKey(pluginId, key) && !isResidentSettingKey(pluginId, key) && !serviceSetting) {
        throw new Error(`unknown settings key: ${key}`)
      }
      if (serviceSetting && typeof value !== 'boolean') throw new Error('service setting must be a boolean')
      await settingsStore.setPluginSetting(pluginId, key, value)
      pluginSettingsBridge.set(pluginId, key, value)
      refreshPluginBackgrounds()
      if (serviceSetting) await reconcileService(pluginId)
      pluginHost.sendEvent(pluginId, { type: 'settings-change', key, value })
      sendShellEvent({ type: 'plugin-settings-changed', pluginId })
      return true
    }
    case 'localFiles.pickSave': return pickLocalSaveFile(pluginId, asObj(args))
    case 'storage.get': {
      const key = String(args[0] ?? '')
      return getPluginStorageValue(pluginId, key)
    }
    case 'storage.set': {
      const key = String(args[0] ?? '')
      setPluginStorageValue(pluginId, key, args[1])
      return true
    }
    case 'storage.remove': {
      const key = String(args[0] ?? '')
      removePluginStorageValue(pluginId, key)
      return true
    }
    case 'storage.clear': {
      clearPluginStorage(pluginId)
      return true
    }
    case 'storage.flush': return flushPluginStorage(pluginId)
    case 'storage.commit': return commitPluginStorage(pluginId, args[0] as PluginStorageOperation[])
    case 'storage.session.get': {
      const key = String(args[0] ?? '')
      return getSessionValue(pluginId, key)
    }
    case 'storage.session.set': {
      const key = String(args[0] ?? '')
      setSessionValue(pluginId, key, args[1])
      return true
    }
    case 'storage.session.remove': {
      const key = String(args[0] ?? '')
      removeSessionValue(pluginId, key)
      return true
    }
    case 'storage.session.clear': {
      clearPluginSession(pluginId)
      return true
    }
    case 'clipboard.readText': {
      return clipboard.readText()
    }
    case 'clipboard.writeText': {
      const txt = String(args[0] ?? '')
      const options = args[1] as { excludeFromHistory?: unknown } | undefined
      if (options !== undefined && (!options || typeof options !== 'object' || Array.isArray(options) || (options.excludeFromHistory !== undefined && typeof options.excludeFromHistory !== 'boolean'))) throw new Error('invalid clipboard write options')
      await writeClipboardText(txt, { excludeFromHistory: options?.excludeFromHistory === true }, getRuntimeScope(pluginId)?.signal)
      return true
    }
    case 'clipboard.readImage': {
      // Electron 44：readImage 移除，经 read() → ClipboardItem(Blob) 重建
      const items = await clipboard.read()
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith('image/'))
        if (!type) continue
        const blob = (await item.getType(type)) as Blob
        const img = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()))
        if (img.isEmpty()) return null
        const size = img.getSize()
        return { dataUrl: img.toDataURL(), width: size.width, height: size.height }
      }
      return null
    }
    case 'clipboard.writeImage': {
      await writeClipboardImage(String(args[0] ?? ''), getRuntimeScope(pluginId)?.signal)
      return true
    }
    case 'clipboard.writeFiles': await writeClipboardFiles(args[0] as string[], getRuntimeScope(pluginId)?.signal); return true
    case 'screen.capture': {
      const opts = (args[0] ?? {}) as { displayId?: number; bounds?: ScreenBounds }
      return captureScreen(pluginId, opts)
    }
    case 'screen.displays': return listCaptureDisplays(pluginId)
    case 'screen.windows': {
      // 只给当前屏的候选矩形；没有枚举能力或调用失败都返回空数组，选区退回手动框选。
      const target = resolveCaptureDisplay(typeof args[0] === 'number' ? args[0] : undefined)
      return listScreenWindows(target)
    }
    case 'system.permission.status': {
      const kind = String(args[0] ?? '')
      if (!SYSTEM_PERMISSION_KINDS.includes(kind as SystemPermissionKind)) throw new Error('unknown system permission kind')
      return systemPermissionSnapshot(kind as SystemPermissionKind)
    }
    case 'system.permission.request': {
      const kind = String(args[0] ?? '')
      if (!SYSTEM_PERMISSION_KINDS.includes(kind as SystemPermissionKind)) throw new Error('unknown system permission kind')
      return requestSystemPermission(pluginId, kind as SystemPermissionKind, '插件请求系统权限')
    }
    case 'net.socket.connect': {
      const o = asObj(args)
      const input = (o.host != null ? o : args[0]) as SocketConnectInput
      return socketConnect(pluginId, {
        sessionId: typeof input.sessionId === 'string' ? input.sessionId : undefined,
        host: String(input.host ?? ''),
        port: Number(input.port),
        tls: input.tls === true,
        timeoutMs: input.timeoutMs != null ? Number(input.timeoutMs) : undefined
      })
    }
    case 'net.socket.send': {
      const o = asObj(args)
      const encoding = asObj(args).encoding ?? args[2] ?? 'utf8'
      if (encoding !== 'utf8' && encoding !== 'base64') throw new Error('encoding must be utf8 or base64')
      return socketSend(pluginId, argStr(args, 'socketId', 0), argStr(args, 'data', 1), encoding)
    }
    case 'net.socket.close': {
      return socketClose(pluginId, argStr(args, 'socketId', 0))
    }
    case 'net.socket.list': {
      return socketList(pluginId)
    }
    case 'net.socket.serveWs': {
      return socketServeWs(pluginId, argStr(args, 'socketId', 0))
    }
    case 'fs.rename': {
      const o = asObj(args)
      return renameLocalFile(
        pluginId,
        o.handleId != null ? String(o.handleId) : String(args[0] ?? ''),
        o.newName != null ? String(o.newName) : String(args[1] ?? '')
      )
    }
    case 'fs.renameBatch': {
      const o = asObj(args)
      const items = (o.items ?? args[0]) as Array<{ handleId?: string; newName?: string }>
      return renameLocalFiles(pluginId, {
        items: (Array.isArray(items) ? items : []).map((item) => ({
          handleId: String(item?.handleId ?? ''),
          newName: String(item?.newName ?? '')
        })),
        confirmed: o.confirmed === true
      })
    }
    case 'sys.processes': {
      return sysProcesses()
    }
    case 'sys.ports': {
      return sysPorts()
    }
    case 'sys.cpuUsage': {
      return sysCpuUsage()
    }
    case 'sys.kill': {
      const o = asObj(args)
      const pid = o.pid != null ? Number(o.pid) : Number(args[0])
      const signal =
        (o.signal ?? args[1]) === 'KILL' ? 'KILL'
        : (o.signal ?? args[1]) === 'INT' ? 'INT'
        : 'TERM'
      return sysKill(pluginId, pid, signal, o.confirmed === true || args[2] === true)
    }
    case 'net.websocket.connect': return websocketConnect(pluginId, args[0] as { url: string; protocols?: string[] })
    case 'net.websocket.send': return websocketSend(pluginId, String(args[0]), args[1] as string, args[2] as boolean | undefined)
    case 'net.websocket.close': return websocketClose(pluginId, String(args[0]))
    case 'net.fetch': return fetchForPlugin(pluginId, args[0], manifest, payload => sendPluginEvent(pluginId, payload))
    case 'shell.openExternal': {
      const url = String(args[0] ?? '')
      await openExternalGated(pluginId, url)
      return true
    }
    case 'web.login': {
      // 只能在插件的页面（主框架）里发起：登录窗口是它的子窗口，cookie 也只交回给它
      const scope = getRuntimeScope(pluginId)
      if (!scope) throw new Error('plugin runtime is closing')
      return await openWebLoginWindow(pluginId, scope.owner.wcId, scope, parseWebLoginRequest(asObj(args)), webLoginOrigins(manifest))
    }
    case 'notify': {
      // 系统通知不抢焦点，后台与 MCP 调用同样可用。
      const payload = (args[0] ?? {}) as { title?: string; body?: string }
      new Notification({
        title: payload.title ?? APP_NAME,
        body: payload.body ?? ''
      })
        // darwin 通知失败（典型：未授权/勿扰）无状态查询 API，仅记录引导日志
        .on('failed', (_e, reason) => {
          logWarn('notify', `notification failed (${reason}); check OS notification permission`)
        })
        .show()
      return true
    }
    case 'theme.register': {
      const pack = args[0] as ThemePack
      // 来源强制绑定当前插件 id，防伪造他人/内置来源（覆盖保护在 registry 内做）
      const saved = await themePackRegistry.registerPluginWithStatus(pack, pluginId)
      if (saved.changed) sendShellEvent({ type: 'theme-packs-changed' })
      return saved.pack
    }
    case 'theme.getTokens': {
      // 按插件 manifest.ui.preferredColorScheme 解析最终 Token
      const manifest = pluginRegistry.getManifest(pluginId)
      const ui = resolvePluginUi(manifest?.ui)
      return resolveThemeTokens(ui.preferredColorScheme)
    }
    case 'theme.getAppearance': {
      const manifest = pluginRegistry.getManifest(pluginId)
      const ui = resolvePluginUi(manifest?.ui)
      return appearanceService.getAppearance(ui.preferredColorScheme === 'light' || ui.preferredColorScheme === 'dark' ? ui.preferredColorScheme : 'auto')
    }
    case 'hotkey.register': {
      // opts.label names the feature and surfaces in conflict hints; anything else is ignored.
      const opts = args[1]
      return registerRuntimeHotkey(pluginId, String(args[0] ?? ''), (acc) => {
        sendPluginEvent(pluginId, { type: 'hotkey', accelerator: acc })
      }, opts && typeof opts === 'object' ? (opts as { label?: unknown }).label : undefined)
    }
    case 'hotkey.unregister': {
      return unregisterRuntimeHotkey(pluginId, String(args[0] ?? ''))
    }
    case 'contribute.registerQuickProvider': {
      const meta = (args[0] ?? {}) as { id?: string; explain?: string; schemaVersion?: string; fallbackFor?: 'file-names' }
      if (typeof meta.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(meta.id)
        || meta.explain !== undefined && (typeof meta.explain !== 'string' || meta.explain.length > 512)) throw new Error('Invalid Quick provider metadata')
      const providers = contributionRegistry.getQuickProviders()
      if (!providers.some(item => item.pluginId === pluginId && item.id === meta.id)
        && (providers.length >= 64 || providers.filter(item => item.pluginId === pluginId).length >= 8)) throw new Error('Quick provider registration budget exceeded')
      const result = contributionRegistry.registerQuickProvider(pluginId, {
        ...(meta.fallbackFor === 'file-names' ? { fallbackFor: meta.fallbackFor } : {}),
        id: String(meta?.id ?? ''),
        explain: typeof meta?.explain === 'string' ? meta.explain : undefined,
        schemaVersion: meta?.schemaVersion
      })
      if (result.ok) {
        logInfo('contrib', `quick provider registered: ${pluginId}:${String(meta?.id)}`)
      }
      return result
    }
    case 'contribute.unregisterQuickProvider': {
      return contributionRegistry.unregisterQuickProvider(pluginId, String(args[0] ?? ''))
    }
    case 'contribute.respondQuickQuery': {
      // quick-query 回传：reqId 命中 pending 才生效，未知 reqId 静默丢弃
      resolveQuickQuery(pluginId, String(args[0] ?? ''), args[1])
      return true
    }
    case 'tray.setMenuState': {
      const id = args[0], state = (args[1] ?? {}) as { label?: unknown; checked?: unknown }
      if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) throw new Error('invalid tray menu id')
      if (state.label !== undefined && (typeof state.label !== 'string' || !state.label.trim() || state.label.length > 64)) throw new Error('invalid tray menu label')
      if (state.checked !== undefined && typeof state.checked !== 'boolean') throw new Error('invalid tray menu checked')
      return setTrayMenuState(pluginId, id, {
        ...(state.label !== undefined ? { label: state.label } : {}),
        ...(state.checked !== undefined ? { checked: state.checked } : {})
      })
    }
    case 'tray.setToolTip': {
      const value = args[0]
      if (value !== undefined && value !== '' && (typeof value !== 'string' || !value.trim())) throw new Error('invalid tray tooltip')
      return setTrayToolTip(value)
    }
    case 'tray.respondCard': {
      // 托盘卡片内容回传：reqId 命中 pending、来源与运行代次一致才接收
      return resolveTrayCardQuery(pluginId, String(args[0] ?? ''), args[1])
    }
    // 水滴屏：归属、配额与功能码都在服务层按调用插件校验。
    case 'droplet.notify': return dropletNotify(pluginId, args[0])
    case 'droplet.startActivity': return dropletStartActivity(pluginId, args[0])
    case 'droplet.updateActivity': return dropletUpdateActivity(pluginId, args[0], args[1])
    case 'droplet.endActivity': return dropletEndActivity(pluginId, args[0], args[1])
    case 'i18n.getLocale': {
      const locale = settingsStore.getAll().general.locale
      return locale === 'en-US' ? 'en-US' : 'zh-CN'
    }
    // —— vault ——
    case 'vault.set': {
      const key = String(args[0] ?? '')
      const secret = args[1]
      const scope = getRuntimeScope(pluginId)
      return vaultSet(pluginId, key, String(secret ?? ''), () => {
        if (!scope?.isCurrent() || scope.isClosing || scope.signal.aborted) throw new Error('plugin runtime is closing or stale')
      })
    }
    case 'vault.has': {
      return vaultHas(pluginId, String(args[0] ?? ''))
    }
    case 'vault.remove': {
      return vaultRemove(pluginId, String(args[0] ?? ''))
    }
    default:
      throw new Error(`unknown method: ${method}`)
  }
}

/**
 * 注册 plugin:call IPC 处理器：校验 sender 身份、pluginId 匹配与运行代次后分发；
 * 另注册 plugin:lifecycle-ack，供插件确认 beforeClose（可选，Host 侧 1500ms 超时兜底）。
 */
export function registerPluginHandlers(): void {
  bindPluginTools()
  // storage.local 底座：建表 + 一次性迁移旧 plugin-storage/*.json（幂等）
  initPluginStorage()
  registerPluginActivationHandlers()
  registerPluginHomeContributionHandler()
  ipcMain.handle(
    IpcChannels.PluginCall,
    async (event, request: PluginCallRequest): Promise<PluginCallResult> => {
      try {
        const senderId = event.sender.id
        // 仅允许 PluginHost 管理的 WebContents 发起调用
        const hostPluginId = pluginHost.getPluginIdByWebContentsId(senderId)
        if (!hostPluginId || event.senderFrame !== event.sender.mainFrame || !isPluginPageUrl(event.senderFrame.url, hostPluginId, pluginRegistry.getDevUrl(hostPluginId))) {
          return { ok: false, error: 'unauthorized sender' }
        }
        if (!request || typeof request !== 'object' || typeof request.method !== 'string' || (request.args !== undefined && !Array.isArray(request.args))) return { ok: false, error: 'invalid plugin request' }
        // 防止插件伪造其他插件身份发起调用
        if (request.pluginId && request.pluginId !== hostPluginId) {
          return { ok: false, error: 'plugin id mismatch' }
        }
        const manifest: PluginManifest | null = pluginHost.getManifestForWebContents(senderId)
        if (!manifest) {
          return { ok: false, error: 'manifest not found' }
        }
        const { method, args = [] } = request
        const scope = getRuntimeScope(hostPluginId)
        if (scope && isIndexSyncActivation(scope) && !['storage.get', 'storage.session.get', 'settings.get', 'theme.getTokens', 'theme.getAppearance',
          'i18n.getLocale', 'contribute.launchIndexState', 'runtime.release'].includes(method)) return { ok: false, error: 'Index synchronization may only read local plugin data' }
        const launchDocument = method.startsWith('launcher.') ? pluginHost.getMcpRuntime(hostPluginId)?.documentEpoch : undefined
        const allowed = () => scope?.owner.wcId === senderId && scope.isCurrent() && (!scope.isClosing || CLOSE_SAFE.test(method))
          && (!method.startsWith('launcher.') || launchDocument !== undefined && pluginHost.getMcpRuntime(hostPluginId)?.documentEpoch === launchDocument)
          && (!method.startsWith('openWith.') || pluginHost.isCurrentBuildSender(hostPluginId, senderId))
        if (!allowed()) return { ok: false, error: 'plugin runtime is closing or stale' }
        return await runHostRpc(scope!, async (): Promise<PluginCallResult> => {
          // 未知方法直接拒绝；是否需要在执行时再按参数细分（如写模式的选文件）见表内说明。
          const interactive = method === 'localFiles.pick' && asObj(args).access === 'write' ? true
            : method === 'ui.enterFloat' && asObj(args).alwaysOnTop !== false ? true
            : METHOD_INTERACTIVE[method]
          if (interactive === undefined) {
            return { ok: false, error: `unknown method: ${method}` }
          }
          const launcher = method.startsWith('launcher.') ? (await import('@main/launcher/pluginLauncherAccess')).prepareLauncherCall : undefined
          if (!allowed()) return { ok: false, error: 'plugin runtime is closing or stale' }
          const launcherAction = launcher?.(hostPluginId, method)
          // 会弹系统窗口、抢焦点的能力只认用户亲手操作；后台与 MCP 调用在这里拒绝。
          if (interactive && isNonInteractive(scope!)) {
            throw interactionError('interaction-required', `这个操作会在屏幕上弹出窗口，需要你在插件里亲手操作（${method}）`)
          }
          if (!allowed()) return { ok: false, error: 'plugin runtime is closing or stale' }
          const startedAt = Date.now()
          try {
            const data = await dispatch(hostPluginId, method, args, manifest, launcherAction)
            recordPluginCall({
              ts: startedAt,
              pluginId: hostPluginId,
              method,
              ok: true,
              durationMs: Date.now() - startedAt
            })
          return { ok: true, data }
        } catch (err) {
          const error = (err as Error).message
          const cancelled = scope?.isClosing && ['plugin runtime closed', 'plugin backend closed', 'plugin runtime is closing or stale'].includes(error)
          recordPluginCall({
            ts: startedAt,
            pluginId: hostPluginId,
            method,
            ok: false,
            durationMs: Date.now() - startedAt,
            error
          }, cancelled)
          return { ok: false, error, errorCode: interactionErrorCode(err) }
        }
        })
      } catch (err) {
        return { ok: false, error: (err as Error).message, errorCode: interactionErrorCode(err) }
      }
    }
  )

  registerPluginLifecycleAcknowledgement()
}
