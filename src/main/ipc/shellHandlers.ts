/** 编排壳导航、插件 Tab 生命周期及其他壳通道；设置是宿主视图，不属于 Workspace 路由。 */
import { assertSurfaceSender, getTrustedSurfaceRole, handleShellIpc, onShellIpc } from '@main/ipc/ipcSecurity'
import { activateRailContribution } from '@main/contrib/railContributions'
import { registerShortcutHandlers } from '@main/ipc/shortcutHandlers'
import { refreshPluginMemoryAfterClose } from '@main/plugin/diagnostics/pluginMemoryMonitor'
import { showNotification } from '@main/window/notificationOverlay'
import { Notification, shell } from 'electron'
import { IpcChannels } from '@shared/types/ipc'
import { NOTIFICATION_TITLE_LIMIT } from '@shared/notifications/notification'
import { type OrbRailSyncRequest } from '@shared/types/ipc/orbRail'
import { APP_NAME } from '@shared/shell/application'
import { toPluginId, toTabId } from '@shared/plugin/identity'
import { logInfo, logWarn } from '@main/logs/logService'
import { pluginHost } from '@main/plugin/PluginHost'
import { openDevPluginTab } from '@main/dev/DevConsole'
import { launchPlugin } from '@main/launcher/pluginLauncher'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { stopPluginBackground } from '@main/plugin/pluginBackgroundRuntime'
import { stopPluginBackend } from '@main/plugin/pluginBackendRpc'
import { settingsStore } from '@main/settings/SettingsStore'
import { appearanceService } from '@main/theme/appearanceService'
import { homeSurfaceManager, prewarmHomeSurface, setHomeSurfaceVisible } from '@main/home/HomeSurfaceManager'
import { BUILT_IN_HOME_SOURCE } from '@main/home/homeContract'
import { normalizeWorkspaceRoute } from '@main/home/workspaceRoute'
import type { WorkspaceRoute } from '@shared/types/workspace'
import { checkForUpdates, downloadUpdate, getUpdateState, quitAndInstallUpdate } from '@main/update/updateService'
import { getMainWindow, getShellWebContents, sendShellEvent, setPluginLeftInset, setPluginTopInset } from '@main/window/createShellWindow'
import { applyWindowControl } from '@main/window/desktopWindowFrame'
import { applyOrbRailVisibility, getOrbDragSurface, getOrbRailState, layoutOrbRailViews, refreshOrbRailPointer, setOrbRailCaptionOpen, setOrbRailExpandedView, setOrbRailState } from '@main/window/orbRailViews'
import { registerShellCatalogHandlers } from '@main/ipc/shellCatalogHandlers'
import { registerShellAppearanceHandlers } from '@main/ipc/shellAppearanceHandlers'
import { registerShellDeveloperHandlers } from '@main/ipc/shellDeveloperHandlers'
import { registerShellSettingsHandlers } from '@main/ipc/shellSettingsHandlers'
import { registerShellAccountHandlers } from '@main/ipc/shellAccountHandlers'

let workspaceNavigationIntent = 0

export async function navigateWorkspace(input: WorkspaceRoute, fromChrome = false): Promise<void> {
  const route = normalizeWorkspaceRoute(input)
  const intent = ++workspaceNavigationIntent
  const recoveryEpoch = homeSurfaceManager.recoveryEpoch
  pluginHost.hideAllViews()
  // 圆轨或主题标题栏的首页按钮也要能从插件返回本地入口。启动调用仍须等待真实路由确认。
  if (fromChrome && route.page === 'catalog' && homeSurfaceManager.getState().status === 'error') {
    sendShellEvent({ type: 'set-view', view: 'home' })
    return
  }
  // Startup handoff includes a paired fallback, not just the first provider's ACK.
  await prewarmHomeSurface()
  if (homeSurfaceManager.recoveryEpoch !== recoveryEpoch) throw new Error('Workspace navigation was cancelled by recovery')
  if (intent !== workspaceNavigationIntent) throw new Error('Workspace navigation was replaced')
  sendShellEvent({ type: 'set-view', view: 'home' })
  await homeSurfaceManager.navigate(route)
}

/** One host-owned transition, shared by shell controls and constrained theme actions. */
export function openShellSettings(sectionId?: 'general'): void {
  workspaceNavigationIntent++
  if (appearanceService.getAppearance().home.source !== BUILT_IN_HOME_SOURCE) setHomeSurfaceVisible(false)
  sendShellEvent({ type: 'set-view', view: 'settings', sectionId })
  pluginHost.hideAllViews()
}

/** 注册壳子渲染层所有 IPC 通道处理器 */
export function registerShellHandlers(): void {
  handleShellIpc(IpcChannels.ShellOpenExternal, async (_event, value: unknown) => {
    if (typeof value !== 'string' || value.length > 8192) throw new Error('Invalid external URL')
    const url = new URL(value)
    if (!['https:', 'http:', 'mailto:'].includes(url.protocol) || url.username || url.password) throw new Error('Unsupported external URL')
    await shell.openExternal(url.href)
  })
  registerShortcutHandlers()
  registerShellDeveloperHandlers()
  handleShellIpc(IpcChannels.ShellRestoreTabs, (_e, ids: string[]) => pluginHost.restoreTabs(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []))

  handleShellIpc(
    IpcChannels.ShellOpenPlugin,
    async (event, pluginId: string, enter?: { code?: string; payload?: unknown }, intent?: 'debug') => {
      try {
        if (intent === 'debug') {
          if (getTrustedSurfaceRole(event.sender.id) !== 'shell' || enter !== undefined) throw new Error('请从开发者页启动调试')
          return { ok: true, data: await openDevPluginTab(pluginId) }
        }
        if (!enter && pluginHost.selectPendingDebugTab(pluginId)) return { ok: true, data: toTabId(pluginId) }
        const manifest = pluginRegistry.getManifest(pluginId)
        const featureActivation = manifest?.features?.find(feature => feature.code === enter?.code)?.activation
        const activation = manifest?.activation || featureActivation
        const placement = pluginHost.getPlacement(pluginId)
        const focusResident = !featureActivation && (placement.kind === 'detached' || placement.kind === 'float')
        let tabId: string
        if (activation && !focusResident) {
          const result = await launchPlugin({ pluginId, source: 'settings', mode: 'shell', enter })
          if (!result.ok) return { ok: false, error: result.error || 'Plugin launch was cancelled' }
          tabId = toTabId(pluginId)
        } else tabId = await pluginHost.openPlugin(pluginId, enter, { trustedUserNavigation: true })
        logInfo('plugin', `open ${pluginId} tab=${tabId}${enter?.code ? ` code=${enter.code}` : ''}`)
        return { ok: true, data: tabId }
      } catch (err) {
        logWarn('plugin', `open failed ${pluginId}: ${(err as Error).message}`)
        return { ok: false, error: (err as Error).message }
      }
    }
  )

  handleShellIpc(IpcChannels.ShellClosePlugin, async (event, tabId: string) => {
    try {
      const rail = getTrustedSurfaceRole(event.sender.id) === 'orb' ? event.sender : null
      if (typeof tabId !== 'string' || tabId.length > 300) throw new Error('Invalid plugin identifier')
      const hasWorkspace = homeSurfaceManager.getMemoryOwners().some(owner => owner.pluginId === toPluginId(tabId))
      // 普通 Tab 与同 ID 的 Workspace 是不同实例；仅拒绝释放仍被 Workspace 独占的插件。
      if (hasWorkspace && !pluginHost.hasShellTab(tabId)) {
        return { ok: false, error: settingsStore.getAll().general.locale === 'en-US'
          ? 'Switch themes before releasing this workspace plugin' : '请先切换主题，再释放正在使用的首页插件' }
      }
      await pluginHost.closePresentation(tabId, hasWorkspace)
      if (rail) refreshOrbRailPointer(rail)
      await refreshPluginMemoryAfterClose()
      return { ok: true }
    } catch (error) {
      logWarn('lifecycle', String(error))
      const en = settingsStore.getAll().general.locale === 'en-US'
      try {
        showNotification(getMainWindow(), {
          title: en ? 'Plugin cleanup incomplete' : '插件资源回收未完成', level: 'error', duration: 12000,
          body: en ? 'Some plugin resources are still in use. Check Settings > Performance for remaining processes.'
            : '部分资源尚未确认释放，请在“设置 → 性能”查看剩余进程。'
        }, { owner: pluginHost, source: 'eNest' })
      } catch { /* The closing window may no longer have a notification surface. */ }
      return { ok: false, error: en ? 'Plugin cleanup incomplete' : '插件资源回收未完成' }
    }
  })

  handleShellIpc(IpcChannels.ShellStopPluginResources, async (_e, pluginId: string) => {
    if (typeof pluginId !== 'string' || !pluginId || pluginId.length > 256) throw new Error('Invalid plugin identifier')
    if (homeSurfaceManager.getMemoryOwners().some(owner => owner.pluginId === pluginId)) throw new Error('Switch themes before releasing this workspace plugin')
    const release = pluginHost.blockPlugin(pluginId)
    try {
      stopPluginBackground(pluginId, 'user stopped plugin resources')
      await pluginHost.closePlugin(pluginId)
      await stopPluginBackend(pluginId)
      await refreshPluginMemoryAfterClose()
      return { ok: true }
    } finally { release() }
  })

  handleShellIpc(IpcChannels.ShellActivatePlugin, (_e, tabId: string) => {
    pluginHost.activatePlugin(tabId, undefined, true)
    return { ok: true }
  })

  handleShellIpc(IpcChannels.ShellHidePlugins, () => {
    pluginHost.hideAllViews()
    return { ok: true }
  })

  handleShellIpc(IpcChannels.ShellSetPluginInset, (_e, left: number) => {
    setPluginLeftInset(Number(left) || 0)
    pluginHost.layoutAll()
    return { ok: true }
  })

  handleShellIpc(IpcChannels.ShellSetPluginTopInset, (event, top: number) => {
    const win = getMainWindow()
    if (!win || win.isDestroyed() || event.sender !== getShellWebContents()) throw new Error('Main shell required')
    if (typeof top !== 'number' || !Number.isFinite(top)) throw new Error('Invalid titlebar inset')
    const layout = appearanceService.getAppearance().layout
    setPluginTopInset(layout.tabStyle !== 'orb' && layout.tabAutoHide === true ? top : 0)
    layoutOrbRailViews()
    pluginHost.layoutAll()
    homeSurfaceManager.layout()
    return { ok: true }
  })

  handleShellIpc(IpcChannels.ShellSyncOrbState, (event, state: OrbRailSyncRequest) => {
    // 退出时主窗口可能已释放，丢弃排队中的最后一帧，不再创建浮动导航。
    const owner = getShellWebContents()
    if (!owner || owner.isDestroyed()) return { ok: false }
    if (event.sender !== owner) throw new Error('Main shell required')
    const { chromeVisible, view, activeTabId, tabs } = state
    if (tabs === undefined) {
      // 同一主文档的全量和激活消息在同一通道同步提交。缺少目标时由主壳按最新状态补发全量。
      const current = getOrbRailState()
      if (view !== 'plugin' || !current.tabs.some(tab => tab.id === activeTabId)) return { ok: false }
      setOrbRailState({ view, activeTabId, tabStyle: current.tabStyle })
      return { ok: true }
    }
    const tabStyle = appearanceService.getAppearance().layout.tabStyle === 'orb' ? 'orb' : 'classic'
    setOrbRailState({ view, activeTabId, tabs, tabStyle })
    // Only App opens this gate; orb uses the rail and classic uses the fixed settings dock.
    applyOrbRailVisibility(tabStyle, chromeVisible === true)
    return { ok: true }
  })

  handleShellIpc(IpcChannels.ShellGetOrbState, () => getOrbRailState())

  handleShellIpc(IpcChannels.ShellActivateRailContribution, async (event, id: unknown) => {
    const role = getTrustedSurfaceRole(event.sender.id)
    const frame = event.senderFrame
    const current = (): boolean => {
      try {
        assertSurfaceSender(event, IpcChannels.ShellActivateRailContribution)
        if (event.senderFrame !== frame || event.sender.mainFrame !== frame || getTrustedSurfaceRole(event.sender.id) !== role) return false
        return role === 'orb' ? !!getOrbDragSurface(event.sender.id)
          : role === 'shell' && event.sender === getShellWebContents()
      } catch { return false }
    }
    await activateRailContribution(id, current)
  })

  handleShellIpc(IpcChannels.ShellGoHome, async () => {
    await navigateWorkspace({ page: 'catalog' }, true)
    return { ok: true }
  })

  handleShellIpc(IpcChannels.ShellSetView, async (event, view: string) => {
    if (getTrustedSurfaceRole(event.sender.id) === 'dock' && view !== 'settings') throw new Error('Settings dock action required')
    if (view === 'settings') {
      openShellSettings()
    } else if (view === 'plugin') sendShellEvent({ type: 'set-view', view })
    else await navigateWorkspace({ page: 'catalog' }, true)
    return { ok: true }
  })

  handleShellIpc(IpcChannels.ShellNavigateWorkspace, (_event, route: WorkspaceRoute) => navigateWorkspace(route))

  /** 圆轨 rail 视图展开/收起：renderer CSS 动画先行，主进程跟进切换视图宽度 */
  handleShellIpc(IpcChannels.ShellSetOrbRailExpanded, (_e, expanded: boolean) => {
    setOrbRailExpandedView(expanded === true)
    return { ok: true }
  })

  /** 圆轨拖拽只能请求换边，当前主题和可写字段由外观服务确定。 */
  handleShellIpc(IpcChannels.ShellSetOrbDock, (_e, dock: unknown) => {
    if (dock !== 'left' && dock !== 'right') throw new Error('Invalid orb dock side')
    appearanceService.setOrbDockSide(dock)
    return { ok: true }
  })

  /**
   * shell:set-orb-rail-caption — 悬停名称浮层开合。
   * 只接受布尔值；拓宽后的宽度由主进程常量决定（renderer 不能指定尺寸）。
   * 目的：WebContentsView 内的 DOM 画不出视图边界，名称必须画在视图内部，
   * 所以悬停期间把轨道视图临时加宽，离开即还原。
   */
  handleShellIpc(IpcChannels.ShellSetOrbRailCaption, (_e, open: unknown) => {
    if (typeof open !== 'boolean') throw new Error('Invalid orb caption state')
    setOrbRailCaptionOpen(open)
    return { ok: true }
  })

  registerShellCatalogHandlers()

  registerShellAppearanceHandlers()
  registerShellSettingsHandlers()

  // —— 系统级通知 ——

  /** shell:system-notify — 弹出 OS 通知（Electron Notification）；只接受字符串，长度与覆盖窗同一上限。 */
  handleShellIpc(
    IpcChannels.ShellSystemNotify,
    (_e, title?: unknown, body?: unknown): { ok: boolean; error?: string } => {
      try {
        if (title !== undefined && typeof title !== 'string') return { ok: false, error: 'invalid notification title' }
        if (body !== undefined && typeof body !== 'string') return { ok: false, error: 'invalid notification body' }
        if (!Notification.isSupported()) return { ok: false, error: 'notification unsupported' }
        const heading = (title ?? '').trim() || APP_NAME
        const text = body ?? ''
        if (!heading && !text.trim()) return { ok: false, error: 'toast message required' }
        new Notification({
          title: heading.slice(0, NOTIFICATION_TITLE_LIMIT),
          body: text.slice(0, 500)
        }).show()
        return { ok: true }
      } catch (err) {
        logWarn('ipc', `shell:system-notify failed: ${(err as Error).message}`)
        return { ok: false, error: (err as Error).message }
      }
    }
  )

  // —— 应用更新（GitHub Release）——

  handleShellIpc(IpcChannels.ShellCheckUpdate, () => checkForUpdates())
  handleShellIpc(IpcChannels.ShellDownloadUpdate, () => downloadUpdate())
  handleShellIpc(IpcChannels.ShellInstallUpdate, () => quitAndInstallUpdate())
  handleShellIpc(IpcChannels.ShellGetUpdateState, () => getUpdateState())

  /** 更新重启前：插件未保存数据快照 / 一键保存（save.requested 通知 + ack 等待） */
  handleShellIpc(IpcChannels.ShellGetPluginsDirty, () => ({ items: pluginHost.getDirtySnapshot() }))
  handleShellIpc(IpcChannels.ShellSaveAllPlugins, () => pluginHost.requestSaveAll('update'))

  registerShellAccountHandlers()
  onShellIpc(IpcChannels.WindowMinimize, () => applyWindowControl(getMainWindow(), 'minimize'))
  onShellIpc(IpcChannels.WindowMaximize, () => applyWindowControl(getMainWindow(), 'zoom'))
  onShellIpc(IpcChannels.WindowClose, () => applyWindowControl(getMainWindow(), 'close'))
}
