/** 为原生壳接入持久化设置、数据根、应用行为及系统设置，业务状态仍由各服务管理。 */
import { legacyCanvasExport } from '@main/settings/legacyCanvasExport'
import { getTrustedSurfaceRole, handleShellIpc } from '@main/ipc/ipcSecurity'
import { configureFileSearch } from '@main/launcher/fileSearchService'
import { applyPluginMemoryMonitorSetting } from '@main/plugin/diagnostics/pluginMemoryMonitor'
import { applyLogLineLimit, applyLogRetention, logWarn } from '@main/logs/logService'
import { normalizeLoggingSettings } from '@shared/types/logging'
import { writeFile } from 'node:fs/promises'
import { dialog } from 'electron'
import { IpcChannels } from '@shared/types/ipc'
import { getAppPaths, getAppPathsGeneration } from '@main/paths/pathsService'
import { openLocalPath } from '@main/paths/openLocalPath'
import { migrateDataRoot } from '@main/paths/dataRootMigration'
import { collectPluginDataUsage } from '@main/plugin/pluginDataUsage'
import { clearPluginDataFor, clearOrphanData } from '@main/plugin/pluginDataClear'
import { defaultPluginDataArchiveName, exportPluginData } from '@main/plugin/pluginDataExport'
import type { PluginDataExportResult } from '@shared/types/appData'
import { isPackageId } from '@main/plugin/packageIdentity'
import { pluginHost } from '@main/plugin/PluginHost'
import { setResidentSettingFromUser } from '@main/launcher/pluginActivation'
import { broadcastNotice } from '@main/plugin/shellNotices'
import { associationService } from '@main/openWith/associationService'
import type { OpenWithKey, OpenWithSetRequest } from '@shared/types/openWith'
import { validOpenWithValue } from '@shared/types/openWith'
import { refreshPluginBackgrounds } from '@main/plugin/pluginBackgroundRuntime'
import { broadcastPluginLocale } from '@main/ipc/pluginHandlers'
import { openDialogWithMemory, saveDialogWithMemory } from '@main/settings/dialogMemory'
import { settingsStore } from '@main/settings/SettingsStore'
import { getLoginItemState, setLoginItemEnabled } from '@main/settings/loginItemService'
import { destroyTray } from '@main/window/trayService'
import { pluginSettingsBridge } from '@main/settings/PluginSettingsBridge'
import { applyProxy, getActiveProxy, normalizeProxy, testProxyConnectivity } from '@main/proxy/proxyService'
import { appearanceService } from '@main/theme/appearanceService'
import { getMainWindow, getShellWebContents, sendShellEvent } from '@main/window/createShellWindow'
import { setOrbAnimationLevel } from '@main/window/orbRailViews'

/** shell:pick-file 支持的媒体过滤器 */
const PICK_FILTERS: Record<'image' | 'video' | 'media' | 'font', { name: string; extensions: string[] }> = {
  image: { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] },
  video: { name: '视频', extensions: ['mp4', 'webm'] },
  media: { name: '媒体', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'mp4', 'webm'] },
  font: { name: '字体', extensions: ['ttf', 'otf', 'woff', 'woff2'] }
}

type PickFilterKey = keyof typeof PICK_FILTERS

export function registerShellSettingsHandlers(): void {
  const visibleSettings = (settings: ReturnType<typeof settingsStore.getAll>) => {
    const { panels, general, ...rest } = settings
    const visibleGeneral = { ...general }
    for (const key of ['freePanel', 'panelAppearance', 'panelHotkey']) Reflect.deleteProperty(visibleGeneral, key)
    return { ...rest, general: visibleGeneral, hasLegacyCanvas: !!panels?.length }
  }
  handleShellIpc(IpcChannels.ShellGetSettings, () => visibleSettings(settingsStore.getAll()))
  handleShellIpc(IpcChannels.ExportLegacyCanvas, async event => {
    const owner = getMainWindow(), frame = event.senderFrame, rootGeneration = getAppPathsGeneration()
    const current = () => !!owner && !owner.isDestroyed() && owner.isVisible() && !event.sender.isDestroyed()
      && event.sender === getShellWebContents() && event.sender.mainFrame === frame && rootGeneration === getAppPathsGeneration()
    const panels = settingsStore.getAll().panels
    if (!current() || !owner || !panels?.length) return false
    const result = await dialog.showSaveDialog(owner, { title: '导出旧画布布局 / Export canvas layout',
      defaultPath: 'enest-canvas-layout.json', filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (!current() || result.canceled || !result.filePath) return false
    await writeFile(result.filePath, JSON.stringify(legacyCanvasExport(panels), null, 2), 'utf8')
    return true
  })
  handleShellIpc(IpcChannels.FileSearchPreferences, (event, request) => configureFileSearch(request, () => !event.sender.isDestroyed() && getTrustedSurfaceRole(event.sender.id) === 'shell' && getShellWebContents() === event.sender && event.senderFrame === event.sender.mainFrame))

  handleShellIpc(IpcChannels.ShellSetSettings, async (_e, partial) => {
    if (partial?.general && 'fileSearch' in partial.general) throw new Error('File search requires the native preferences API')
    if (partial?.general && 'hardwareAcceleration' in partial.general) throw new Error('GPU rendering requires the dedicated settings API')
    if (partial && typeof partial === 'object' && ('mcp' in partial || 'mcpToken' in partial
      || partial.general && typeof partial.general === 'object' && ('mcp' in partial.general || 'mcpToken' in partial.general))) {
      throw new Error('MCP security settings require the dedicated native API')
    }
    // A renderer only sees its own tab projection; it cannot overwrite the global session.
    if (partial && typeof partial === 'object' && 'panels' in partial) {
      const { panels: _panels, ...rest } = partial
      partial = rest
    }
    if (partial?.general && typeof partial.general === 'object') {
      const { sessionTabs: _tabs, sessionActivePluginId: _active, mainWindowState: _window,
        freePanel: _canvas, panelHotkey: _key, panelAppearance: _appearance, ...general } = partial.general
      if (general.quickLauncher && typeof general.quickLauncher === 'object') {
        const { enabled: _enabled, hotkeys: _hotkeys, activeHotkey: _hotkey, ...preferences } = general.quickLauncher
        general.quickLauncher = { ...settingsStore.getQuickLauncherSettings(), ...preferences }
      }
      partial = { ...partial, general }
    }
    // locale 变更检测：变化时向所有已打开插件广播 locale-change
    // （preload → enest.i18n.onLocaleChange）
    const prevLocale = settingsStore.getAll().general.locale
    const nextLocale = (
      partial as { general?: { locale?: unknown } } | undefined
    )?.general?.locale
    const result = await settingsStore.setAll(partial)
    if (
      (nextLocale === 'zh-CN' || nextLocale === 'en-US') &&
      nextLocale !== prevLocale
    ) {
      broadcastPluginLocale(nextLocale)
    }
    // 动画档位变更即时推给 orb 悬浮窗（独立文档，不随主壳 data-anim 联动）
    const lvl = (partial as { general?: { animationLevel?: unknown } } | undefined)?.general
      ?.animationLevel
    if (lvl === 'low' || lvl === 'medium' || lvl === 'high') {
      setOrbAnimationLevel(lvl)
      pluginHost.broadcastTheme()
      broadcastNotice('appearance.changed', { kind: 'animation' })
    }
    const generalPatch = (partial as { general?: Record<string, unknown> } | undefined)?.general
    if (generalPatch && ['fontFamily', 'fontFamilyEn', 'fontSizeScale', 'animationLevel', 'customFonts'].some(key => key in generalPatch)) {
      appearanceService.invalidate()
    }
    if (generalPatch && ['fontFamily', 'fontFamilyEn', 'fontSizeScale', 'customFonts'].some(key => key in generalPatch)) {
      pluginHost.broadcastTheme()
      broadcastNotice('appearance.changed', { kind: 'font' })
    }
    // 插件内存监控开关：立即按新值启停采样循环，避免关闭后仍在后台空跑。
    if (generalPatch && 'pluginMemoryMonitor' in generalPatch) applyPluginMemoryMonitorSetting()
    // 关闭行为改成「关闭即退出」时把托盘撤掉：托盘是「最小化到后台」的恢复入口，
    // 留在那里会出现「设置说关闭即退出，点托盘却还能唤回窗口」的矛盾。
    // 反过来（改成最小化到托盘）不预建托盘：真正关窗时才按需挂，避免常驻一个多余图标。
    if (generalPatch && 'closeBehavior' in generalPatch && result.general.closeBehavior === 'quit') destroyTray()
    // 日志保留天数与显示行数：立即生效；保留天数顺带清一次过期，行数调小时顺带裁现有文件。
    if (generalPatch && 'logging' in generalPatch) {
      const logging = normalizeLoggingSettings(result.general.logging)
      applyLogRetention(logging.retentionDays)
      applyLogLineLimit(logging.visibleLines)
    }
    return visibleSettings(result)
  })

  // —— 「打开方式」：壳统一能力（插件只声明，系统写入与路由在主进程）——

  const parseOpenWithKey = (raw: unknown): OpenWithKey | null => {
    if (typeof raw !== 'string') return null
    if (raw.startsWith('ext:') && validOpenWithValue('ext', raw.slice(4))) return raw as OpenWithKey
    if (raw.startsWith('scheme:') && validOpenWithValue('scheme', raw.slice(7))) return raw as OpenWithKey
    return null
  }

  handleShellIpc(IpcChannels.ShellOpenWithList, (_event, key?: unknown) => associationService.list(parseOpenWithKey(key) ?? undefined))

  handleShellIpc(IpcChannels.ShellOpenWithSetDefault, (_e, req: OpenWithSetRequest) => {
    const key = parseOpenWithKey(req?.key)
    const pluginId = String(req?.pluginId ?? '')
    if (!key || !pluginId) return { ok: false, error: 'invalid openWith request' }
    return associationService.setDefault(key, pluginId)
  })

  handleShellIpc(IpcChannels.ShellOpenWithClearDefault, (_e, rawKey: unknown) => {
    const key = parseOpenWithKey(rawKey)
    if (!key) return { ok: false, error: 'invalid openWith key' }
    return associationService.clearDefault(key)
  })

  handleShellIpc(IpcChannels.ShellOpenWithRoute, (_e, req: OpenWithSetRequest) => {
    const key = parseOpenWithKey(req?.key)
    const pluginId = String(req?.pluginId ?? '')
    if (!key || !pluginId) return { ok: false, error: 'invalid openWith request' }
    return associationService.route(key, pluginId)
  })

  handleShellIpc(IpcChannels.ShellOpenWithSetEnabled, (_e, req: unknown) => {
    const body = req && typeof req === 'object' ? (req as Record<string, unknown>) : {}
    return associationService.setEnabled(String(body.pluginId ?? ''), body.entryId, body.enabled)
  })

  handleShellIpc(IpcChannels.ShellOpenWithOpenSystemSettings, () => associationService.openSystemSettings())

  /** 设置页插件分组：已注册 section 列表 */
  handleShellIpc(IpcChannels.ShellGetSettingsSections, () => pluginSettingsBridge.listAll())

  /** 设置页插件分组：写入单项，同步 Bridge 与 settings.json */
  handleShellIpc(
    IpcChannels.ShellSetPluginSetting,
    async (event, pluginId: string, key: string, value: unknown) => {
      const id = String(pluginId ?? '')
      const k = String(key ?? '')
      if (!id || !k) return { ok: false, error: 'pluginId and key required' }
      if (!pluginSettingsBridge.isWritableKey(id, k)) return { ok: false, error: 'Unknown or read-only plugin settings key' }
      try {
        if (!await setResidentSettingFromUser(event, id, k, value)) await settingsStore.setPluginSetting(id, k, value)
        pluginSettingsBridge.set(id, k, value)
        refreshPluginBackgrounds()
        pluginHost.sendEvent(id, { type: 'settings-change', key: k, value })
        sendShellEvent({ type: 'plugin-settings-changed', pluginId: id })
        return { ok: true }
      } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
    }
  )

  // —— 路径与数据 ——

  handleShellIpc(IpcChannels.ShellGetPaths, () => getAppPaths())
  handleShellIpc(IpcChannels.ShellOpenPath, async (_e, path: string) => {
    await openLocalPath(path)
    return { ok: true }
  })

  handleShellIpc(
    IpcChannels.ShellPickFile,
    async (_e, options?: { filters?: PickFilterKey }): Promise<string | null> => {
      const key: PickFilterKey = options?.filters && PICK_FILTERS[options.filters]
        ? options.filters
        : 'media'
      const win = getMainWindow()
      const picked = await openDialogWithMemory({ properties: ['openFile'], filters: [PICK_FILTERS[key]] }, win as never)
      return picked[0] ?? null
    }
  )

  handleShellIpc(IpcChannels.ShellPickDirectory, async () => {
    const picked = await openDialogWithMemory({ properties: ['openDirectory', 'createDirectory'] }, getMainWindow() as never)
    return picked[0] ?? null
  })

  handleShellIpc(IpcChannels.ShellMigrateDataRoot, (_e, targetRoot: string) =>
    migrateDataRoot(typeof targetRoot === 'string' ? targetRoot : '')
  )

  handleShellIpc(IpcChannels.ShellGetPluginDataUsage, () => collectPluginDataUsage())

  /** pluginId 省略即「一键清理」全部插件 */
  handleShellIpc(IpcChannels.ShellClearPluginData, async (_e, pluginId?: string) => {
    if (pluginId != null && pluginId !== '' && !isPackageId(pluginId)) throw new Error('Invalid plugin identifier')
    return clearPluginDataFor(pluginId || undefined)
  })

  handleShellIpc(IpcChannels.ShellClearOrphanData, () => clearOrphanData())

  /**
   * 导出选中插件的数据成 zip：宿主弹保存对话框，用户选位置后写包。
   * 只接受已安装插件的 id，且一次最多 200 个（远超正常批量备份的量）。
   */
  handleShellIpc(IpcChannels.ShellExportPluginData, async (event, pluginIds: unknown): Promise<PluginDataExportResult> => {
    if (!Array.isArray(pluginIds) || !pluginIds.length || pluginIds.length > 200 || !pluginIds.every(isPackageId)) {
      throw new Error('无效的插件选择')
    }
    const owner = getMainWindow(), frame = event.senderFrame, rootGeneration = getAppPathsGeneration()
    const current = () => !!owner && !owner.isDestroyed() && !event.sender.isDestroyed()
      && event.sender === getShellWebContents() && event.sender.mainFrame === frame && rootGeneration === getAppPathsGeneration()
    if (!current() || !owner) return { cancelled: true, exported: [], failed: {}, entries: 0 }
    // 与日志导出共用同一个目录记忆，连续备份默认落在上次选的目录。
    const target = await saveDialogWithMemory({
      title: '导出插件数据 / Export plugin data',
      defaultPath: defaultPluginDataArchiveName(),
      filters: [{ name: 'ZIP', extensions: ['zip'] }],
    }, owner)
    // 对话框期间窗口可能被关闭，写盘前再确认一次。
    if (!target || !current()) return { cancelled: true, exported: [], failed: {}, entries: 0 }
    return exportPluginData(pluginIds as string[], target)
  })

  // —— 开机自启 ——

  /** 读系统实际注册状态；与持久化偏好不一致时以系统为准回写（用户可能在系统设置里改过）。 */
  handleShellIpc(IpcChannels.ShellGetLoginItem, async () => {
    const state = getLoginItemState()
    const persisted = settingsStore.getAll().general.launchAtLogin === true
    if (state.supported && state.enabled !== persisted) {
      // 用户可能在系统设置里改过自启，回写失败会让两处长期不一致，值得留一条记录。
      try { await settingsStore.setAll({ general: { launchAtLogin: state.enabled } }) }
      catch (error) { logWarn('settings', `launch-at-login preference sync failed: ${error instanceof Error ? error.message : String(error)}`) }
    }
    return state
  })

  /** 注册/注销系统自启（内部读回验证），成功后落偏好；失败时 UI 依返回值回滚。 */
  handleShellIpc(IpcChannels.ShellSetLoginItem, async (_e, enabled: boolean) => {
    const result = await setLoginItemEnabled(enabled === true)
    if (result.ok) {
      // 系统注册成功但偏好没落库：下次启动会把系统状态当成用户选择再回写一次，先记一条。
      try { await settingsStore.setAll({ general: { launchAtLogin: result.enabled } }) }
      catch (error) { logWarn('settings', `launch-at-login preference persist failed: ${error instanceof Error ? error.message : String(error)}`) }
    }
    return result
  })

  // —— 网络代理 ——

  handleShellIpc(IpcChannels.ShellGetProxy, () => {
    const fromSettings = (settingsStore.getAll().general as { proxy?: unknown }).proxy
    return fromSettings ? normalizeProxy(fromSettings) : getActiveProxy()
  })

  /** 写入 settings.general.proxy 并即时 session.setProxy；返回是否需要重启（否） */
  handleShellIpc(IpcChannels.ShellSetProxy, async (_e, config) => {
    const next = normalizeProxy(config)
    const all = settingsStore.getAll()
    await settingsStore.setAll({
      general: { ...all.general, proxy: next }
    })
    await applyProxy(next)
    return { needRestart: false, proxy: next }
  })

  /** TCP 探测代理 host:port（5s 超时）；未传 config 时测当前已保存配置 */
  handleShellIpc(IpcChannels.ShellTestProxy, (_e, config?) =>
    testProxyConnectivity(config ? normalizeProxy(config) : undefined)
  )
}
