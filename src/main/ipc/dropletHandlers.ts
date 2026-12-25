/** 水滴屏的接入点：把窗口层作为端口交给服务层，注册渲染页的 IPC，并让开关与外观变化立刻生效。 */
import { IpcChannels } from '@shared/types/ipc'
import type { DropletRequestResult } from '@shared/types/droplet'
import { getTrustedSurfaceRole, handleShellIpc } from '@main/ipc/ipcSecurity'
import type { PluginHost } from '@main/plugin/PluginHost'
import type { ShellEventPayload } from '@shared/types/ipc/shellEvents'
import {
  collapseDroplet, handleDropletRequest, hasDropletContent, isDropletEnabled, readDropletState, refreshDropletState, resetDroplet, runDropletDemo, setDropletOpenPlugin, setDropletPort
} from '@main/droplet/dropletService'
import {
  destroyDropletWindow, hideDropletWindow, isDropletWindowVisible, ownsDropletDocument, postDropletEvent, presentDropletWindow, setDropletHitRegion, setDropletWindowHooks
} from '@main/window/dropletWindow'
import { isAppearanceSettingKey, setDropletShellEventSink } from '@main/window/createShellWindow'
import { presentPluginFromPanel } from '@main/window/mainWindowActivation'
import { logError, logInfo } from '@main/logs/logService'

type DropletOpenPluginTarget = Pick<PluginHost, 'getPlacement' | 'openPlugin' | 'launchPluginIn'>

let registered = false
let started = false
let lastRestart = 0

/** 开启只允许显示。第一条消息或任务到来时再创建窗口。 */
async function syncDropletWindow(preview = false): Promise<boolean> {
  if (!started) return false
  if (!isDropletEnabled()) {
    resetDroplet()
    destroyDropletWindow()
    return false
  }
  if (!hasDropletContent()) return false
  if (!preview && isDropletWindowVisible()) return true
  try { return await presentDropletWindow(preview) }
  catch (error) {
    logError('droplet', `window sync failed: ${String(error)}`)
    return false
  }
}

function onShellEvent(payload: ShellEventPayload): void {
  if (payload.type === 'settings-changed' && payload.generalKeys.includes('dropletEnabled')) {
    void syncDropletWindow()
    return
  }
  // 外观或语言变了就整份重发，渲染页按新的颜色、字体、动画档位和文案重画。
  if (payload.type === 'appearance-changed' || payload.type === 'theme-changed' || payload.type === 'theme-packs-changed'
    || payload.type === 'settings-changed' && payload.generalKeys.some(isAppearanceSettingKey)) {
    refreshDropletState()
  }
}

/** 启动时调一次：窗口层与服务层在这里接上。pluginHost 由入口传入，服务层与窗口层都不直接依赖它。 */
export function bindDroplet(pluginHost: DropletOpenPluginTarget): void {
  if (registered) return
  registered = true
  setDropletPort({
    isVisible: isDropletWindowVisible,
    present: syncDropletWindow,
    hide: hideDropletWindow,
    send: postDropletEvent,
    measure: measured => setDropletHitRegion(measured)
  })
  setDropletShellEventSink(onShellEvent)
  setDropletWindowHooks({
    hasContent: hasDropletContent,
    onEscape: collapseDroplet,
    onRendererGone: () => {
      // 偶发崩溃自动恢复一次。连续崩溃时留给下一次手动预览重试。
      if (!started || !isDropletEnabled() || Date.now() - lastRestart < 30_000) return
      lastRestart = Date.now()
      refreshDropletState()
    }
  })
  setDropletOpenPlugin((pluginId, code, still) => presentPluginFromPanel(pluginHost, pluginId, code, still))

  handleShellIpc(IpcChannels.DropletGetState, event => {
    if (!ownsDropletDocument(event.sender)) throw new Error('Stale droplet document')
    return readDropletState()
  })
  handleShellIpc(IpcChannels.DropletRequest, async (event, request: unknown): Promise<DropletRequestResult> => {
    if (!ownsDropletDocument(event.sender)) return { ok: false, error: 'stale' }
    // 收起后迟到的请求（尺寸上报、打开插件）一律丢弃。
    if (!isDropletWindowVisible() && (request as { type?: string } | null)?.type !== 'measure') return { ok: false, error: 'stale' }
    await handleDropletRequest(request)
    return { ok: true }
  })
  // 设置页的「测试」按钮：只认原生壳页面，场景名在服务层核对，桥上不能传任意内容。
  handleShellIpc(IpcChannels.ShellDropletDemo, async (event, scene: unknown) => {
    if (getTrustedSurfaceRole(event.sender.id) !== 'shell') throw new Error('IPC denied: droplet demo requires the native shell')
    // 先提交内容，再按需显示，避免播放时闪过一个空白窗口。
    if (!started || !isDropletEnabled()) return false
    const ok = await runDropletDemo(scene)
    logInfo('droplet', `demo scene=${String(scene)} accepted=${ok}`)
    return ok
  })
  started = true
}

/** 退出时调：销毁窗口并清空消息与活动。 */
export function shutdownDroplet(): void {
  started = false
  resetDroplet()
  destroyDropletWindow()
}
