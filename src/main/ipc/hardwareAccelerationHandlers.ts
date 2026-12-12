/** GPU 偏好只在启动时生效。可信主壳先保存，只有用户在原生对话框明确确认后才退出。 */
import { accessSync, constants } from 'node:fs'
import { isAbsolute } from 'node:path'
import { app, dialog } from 'electron'
import { getTrustedSurfaceRole, handleShellIpc } from '@main/ipc/ipcSecurity'
import { logWarn } from '@main/logs/logService'
import { getAppPathsGeneration } from '@main/paths/pathsService'
import { pluginHost } from '@main/plugin/PluginHost'
import { trackNativeInteraction } from '@main/plugin/pluginInteractionPolicy'
import { settingsStore } from '@main/settings/SettingsStore'
import { readHardwareRendering } from '@main/settings/hardwareAcceleration'
import { getMainWindow, getShellWebContents } from '@main/window/createShellWindow'
import { IpcChannels } from '@shared/types/ipc'
import type { HardwareAccelSetResult, HardwareAccelState } from '@shared/types/shell'

export function registerHardwareAccelerationHandlers(enabledAtStartup: boolean): void {
  let revision = 0
  let promptOpen = false
  let relaunchScheduled = false
  const state = (): HardwareAccelState => {
    const enabled = settingsStore.getHardwareAccelerationPreference()
    const rendering = readHardwareRendering()
    return { enabled, needRestart: enabled !== enabledAtStartup, ...(rendering ? { rendering } : {}) }
  }

  handleShellIpc(IpcChannels.ShellGetHardwareAccel, state)
  handleShellIpc(IpcChannels.ShellSetHardwareAccel, async (event, enabled: boolean): Promise<HardwareAccelSetResult> => {
    const previous = state()
    if (previous.enabled === enabled || relaunchScheduled) return previous
    settingsStore.commitGeneralPreferences({ hardwareAcceleration: enabled })
    const change = ++revision
    if (enabled === enabledAtStartup || promptOpen) return state()

    const owner = getMainWindow(), frame = event.senderFrame, root = getAppPathsGeneration()
    const current = () => change === revision && root === getAppPathsGeneration() && state().needRestart
      && owner === getMainWindow() && !!owner && !owner.isDestroyed() && owner.isVisible()
      && !event.sender.isDestroyed() && event.sender === getShellWebContents() && event.sender.mainFrame === frame
      && getTrustedSurfaceRole(event.sender.id) === 'shell'
    if (!owner || !current()) return state()

    promptOpen = true
    try {
      const en = settingsStore.getLocale() === 'en-US'
      const message = en ? 'Restart eNest to apply GPU rendering changes' : '重启 eNest 后应用 GPU 渲染设置'
      if (!app.isPackaged) {
        await trackNativeInteraction(dialog.showMessageBox(owner, { type: 'info', message,
          detail: en ? 'Your setting is saved. Restart eNest using its development launch command when you’re ready. This session will stay open.'
            : '设置已保存，当前会话不会退出。准备好后，请停止并重新运行启动 eNest 的开发命令。',
          buttons: [en ? 'OK' : '知道了'], defaultId: 0, cancelId: 0 }))
        return state()
      }

      const choice = await trackNativeInteraction(dialog.showMessageBox(owner, { type: 'question', message,
        detail: en ? 'Your setting is saved. Restart now, or keep working and apply it the next time you open eNest.'
          : '设置已保存。可以立即重启，也可以继续使用，等下次启动 eNest 时生效。',
        buttons: en ? ['Later', 'Restart now'] : ['稍后', '立即重启'], defaultId: 0, cancelId: 0 }))
      if (choice.response !== 1 || !current()) return state()
      const saved = await pluginHost.requestSaveAll('app-quit').then(result => !result.timedOut, error => {
        logWarn('settings', `Plugin save before GPU restart failed: ${String(error)}`)
        return false
      })
      if (!current()) return state()
      if (!saved) return { ...state(), restartIssue: 'plugin-save' }

      // AppImage 的进程路径在临时挂载点内；重新运行原包，不重放启动时关联打开的文件或 URL。
      const appImage = process.platform === 'linux' ? process.env.APPIMAGE : undefined
      if (appImage) {
        if (!isAbsolute(appImage)) return { ...state(), restartIssue: 'manual-restart' }
        accessSync(appImage, constants.X_OK)
      }
      app.relaunch({ ...(appImage ? { execPath: appImage } : {}), args: process.argv.slice(1).filter(arg => arg.startsWith('--')) })
      relaunchScheduled = true
      app.quit()
      return { ...previous, enabled, needRestart: true }
    } catch (error) {
      logWarn('settings', `GPU restart prompt or relaunch failed: ${String(error)}`)
      return { ...state(), restartIssue: 'manual-restart' }
    } finally { promptOpen = false }
  })
}
