/** 托盘面板与设置页的 IPC：面板只能读状态与上报请求，设置页的开关只认原生壳页面。 */
import type { IpcMainInvokeEvent } from 'electron'
import { IpcChannels } from '@shared/types/ipc'
import type { TrayCardOrderPatch, TraySwitchPatch } from '@shared/types/tray'
import { handleShellIpc, getTrustedSurfaceRole } from '@main/ipc/ipcSecurity'
import { isPreparingTrayPanel, isTrayPanelVisible, markTrayPanelLayout, toggleTrayPanel } from '@main/window/trayPanelWindow'
import { trayClickAnchor } from '@main/window/trayPanelPlacement'
import {
  handleTrayPanelRequest, readTrayContributions, readTrayPanelState, writeTrayCardOrder, writeTraySwitch
} from '@main/tray/trayPanelService'

let registered = false

function assertNativeSettingsSender(event: IpcMainInvokeEvent): void {
  if (getTrustedSurfaceRole(event.sender.id) !== 'shell') throw new Error('IPC denied: tray settings require the native shell')
}

const isId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)

export function registerTrayHandlers(): void {
  if (registered) return
  registered = true

  handleShellIpc(IpcChannels.TrayPanelGetState, () => readTrayPanelState())
  // 面板收起后迟到的请求（高度上报、打开插件）一律丢弃，句柄已随会话作废。
  handleShellIpc(IpcChannels.TrayPanelRequest, async (event, request: unknown) => {
    if (request && typeof request === 'object' && 'type' in request && request.type === 'panel-ready'
      && 'revision' in request && typeof request.revision === 'number' && Number.isSafeInteger(request.revision)) {
      markTrayPanelLayout(event.sender, request.revision)
      return { ok: true }
    }
    const preparing = request && typeof request === 'object' && 'type' in request &&
      (request.type === 'card-ready' || request.type === 'card-height') && isPreparingTrayPanel(event.sender)
    if (!preparing && !isTrayPanelVisible()) return { ok: false, error: 'stale' }
    return handleTrayPanelRequest(request)
  })

  handleShellIpc(IpcChannels.ShellTrayList, event => {
    assertNativeSettingsSender(event)
    return readTrayContributions()
  })
  handleShellIpc(IpcChannels.ShellTrayPreview, event => {
    assertNativeSettingsSender(event)
    return toggleTrayPanel(trayClickAnchor())
  })
  handleShellIpc(IpcChannels.ShellTraySetSwitch, async (event, patch: TraySwitchPatch) => {
    assertNativeSettingsSender(event)
    if (!patch || !isId(patch.pluginId) || typeof patch.target !== 'string' || patch.target.length > 64 || typeof patch.disabled !== 'boolean') throw new Error('无效的托盘开关')
    await writeTraySwitch(patch.pluginId, patch.target, patch.disabled)
    return readTrayContributions()
  })
  handleShellIpc(IpcChannels.ShellTraySetCardOrder, async (event, patch: TrayCardOrderPatch) => {
    assertNativeSettingsSender(event)
    if (!patch || !isId(patch.pluginId) || !Array.isArray(patch.cardIds) || patch.cardIds.length > 4 || !patch.cardIds.every(isId)) throw new Error('无效的卡片排序')
    await writeTrayCardOrder(patch.pluginId, patch.cardIds)
    return readTrayContributions()
  })
}
