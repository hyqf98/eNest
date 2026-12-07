/** 为允许跟随主题的存活插件发布权威外观及样式，不维护独立可写的外观状态。 */
import { nativeTheme, type WebContentsView } from 'electron'
import { IpcChannels } from '@shared/types/ipc'
import { type PluginEventPayload } from '@shared/types/ipc/pluginEvents'
import type { PluginUiConfig } from '@shared/types/plugin/presentation'
import { resolveThemeTokens, themeTokensToInjectScript } from '@main/theme/resolveThemeCss'
import { appearanceService } from '@main/theme/appearanceService'
import { writeLog } from '@main/logs/logService'
import { broadcastAuxiliaryTheme } from '@main/window/pluginAuxiliaryWindows'

interface ThemeTarget {
  view: WebContentsView
  ui: PluginUiConfig
}

export class PluginViewAppearance {
  private watching = false

  constructor(private readonly entries: () => Iterable<ThemeTarget>) {}

  watchNativeTheme(): void {
    if (this.watching) return
    this.watching = true
    nativeTheme.on('updated', () => this.broadcast())
  }

  broadcast(): void {
    broadcastAuxiliaryTheme()
    for (const { view, ui } of this.entries()) {
      if (!ui.themeAware) continue
      const resolved = resolveThemeTokens(ui.preferredColorScheme)
      const payload: PluginEventPayload = { type: 'theme-change', mode: resolved.mode, tokens: resolved.tokens }
      try {
        if (view.webContents.isDestroyed()) continue
        void view.webContents.executeJavaScript(
          themeTokensToInjectScript(resolved, { transparent: ui.background === 'transparent' }), true
        ).catch(() => {})
        view.webContents.send(IpcChannels.PluginEvent, payload)
        const appearance = appearanceService.getAppearance(ui.preferredColorScheme)
        view.webContents.send(IpcChannels.PluginEvent, { type: 'appearance-change', appearance } satisfies PluginEventPayload)
      } catch (error) {
        // 主题注入失败会让插件页停在旧配色上，用户看到的是「换个主题这个插件没变」。
        writeLog({ kind: 'plugin', level: 'warn', source: 'theme-inject',
          message: error instanceof Error ? error.message : String(error) })
      }
    }
  }
}
