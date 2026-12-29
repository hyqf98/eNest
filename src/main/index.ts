/**
 * Electron 主进程入口。就绪前固定数据环境并配置原生启动选项；就绪后按顺序导入数据、读取设置、
 * 内置首页与目录扫描并行，主壳在处理器全部注册后挂载。普通退出等待资源收尾，开发信号退出优先释放全局热键。
 */
import '@main/paths/startupProfile'
import { registerNotificationHandlers, showNotification } from '@main/window/notificationOverlay'
import { registerInstallSurfaceHandlers } from '@main/window/installSurface'
import { registerModalSurfaceHandlers } from '@main/window/modalSurface'
import { disposeNativeClipboard } from '@main/clipboard/nativeClipboard'
import { app, BaseWindow, dialog, globalShortcut, Notification } from 'electron'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { registerSchemesAsPrivileged, initPluginProtocol } from '@main/plugin/pluginProtocol'
import { applyHardwareAccelerationBeforeReady } from '@main/settings/hardwareAcceleration'
import { getFixedDataRoot } from '@main/paths/dataProfile'
import { ensureAppDirs } from '@main/paths/pathsService'
import { migrateToDataRoot } from '@main/paths/migrate'
import { applyLogLineLimit, applyLogRetention, flushLogs, flushLogsSync, initLogService, logError, logInfo, logWarn, writeLog } from '@main/logs/logService'
import { markStartupPhase } from '@main/logs/startupTiming'
import { redactText } from '@main/logs/logRedact'
import { kvStore } from '@main/db/sqliteService'
import { flushAll } from '@main/db/pluginStorage'
import { themePackRegistry } from '@main/theme/themePacks'
import { createShellWindow, getMainWindow, getShellWebContents, sendShellEvent, setHomeEventSink, syncShellThrottling } from '@main/window/createShellWindow'
import { handleShellIpc, assertSurfaceSender } from '@main/ipc/ipcSecurity'
import { IpcChannels } from '@shared/types/ipc'
import { DEFAULT_THEME_IDENTITY } from '@shared/theme/defaultTheme/package'
import { isLaunchHidden, upgradeLoginItemToHidden } from '@main/settings/loginItemService'
import { hideDockForTray, restoreDock } from '@main/window/dockVisibility'
import { flushMainWindowState } from '@main/window/mainWindowState'
import {
  destroyOrbRailViews,
  layoutOrbRailViews
} from '@main/window/orbRailViews'
import { destroyQuickWindow } from '@main/window/createQuickWindow'
import { destroyTray, ensureTray, rebuildTrayMenu, setTrayHandlers, updateTrayIcon } from '@main/window/trayService'
import {
  destroyTrayPanel, hideTrayPanel, isTrayPanelVisible, postTrayPanelEvent, relayoutTrayPanel,
  refreshTrayPanel, scheduleTrayPanelPreload, shouldSuppressMainWindowActivationForTray, toggleTrayPanel
} from '@main/window/trayPanelWindow'
import { bindTrayPanel, hasTrayContributions, trayPanelAppearance } from '@main/tray/trayPanelService'
import { registerTrayHandlers } from '@main/ipc/trayHandlers'
import { bindDroplet, shutdownDroplet } from '@main/ipc/dropletHandlers'
import { watchSystemIcons } from '@main/window/applicationIcon'
import { presentPluginFromPanel, showMainWindowFromTray, showMainWindowOnActivate } from '@main/window/mainWindowActivation'
import { decideCloseAction, shouldQuitAfterAllWindowsClosed } from '@main/window/windowClosePolicy'
import { pluginHost } from '@main/plugin/PluginHost'
import { applyPluginMemoryMonitorSetting, stopPluginMemoryMonitor } from '@main/plugin/diagnostics/pluginMemoryMonitor'
import { setPerformanceHidden, stopPerformanceSampling, unsubscribePerformance } from '@main/sys/systemMetricsService'
import { broadcastNotice } from '@main/plugin/shellNotices'
import { disposeGithubSession, onGithubAuthenticated, refreshProfileOnBoot } from '@main/auth/githubAuthService'
import { restoreGithubOnLogin, waitForGithubSync } from '@main/auth/githubSyncService'
import { recoverPluginSync } from '@main/plugin/portablePluginData'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { appearanceService } from '@main/theme/appearanceService'
import { settingsStore } from '@main/settings/SettingsStore'
import { applyProxyFromSettings } from '@main/proxy/proxyService'
import { restoreDevPlugins } from '@main/dev/DevConsole'
import { disposeDevPluginPreparations } from '@main/dev/devPluginRuntime'
import { stopAllDevServers } from '@main/dev/devServerManager'
import { registerShellHandlers } from '@main/ipc/shellHandlers'
import { registerHardwareAccelerationHandlers } from '@main/ipc/hardwareAccelerationHandlers'
import { registerPluginHandlers } from '@main/ipc/pluginHandlers'
import { registerQuickHandlers } from '@main/ipc/quickHandlers'
import { registerPluginWindowHandlers } from '@main/ipc/pluginWindowHandlers'
import { cancelPluginWindowDrag } from '@main/window/pluginWindowDrag'
import { destroyAllDetachedWindows } from '@main/window/detachedPluginWindows'
import { initQuickHotkeys, disposeQuickHotkeys } from '@main/hotkey/quickHotkey'
import { initForceHotkeys } from '@main/hotkey/forceHotkey'
import {
  initPluginLaunchHotkeys,
  releaseAllPluginLaunchHotkeys
} from '@main/hotkey/pluginLaunchHotkeys'
import { scanApplications } from '@main/launcher/appScanner'
import { deferStartupIndexSync } from '@main/launcher/pluginActivation'
import { initUpdateService } from '@main/update/updateService'
import {
  flushPendingOpenWith, handleOpenFile, handleOpenUrl, handleOpenWithArgv, setOpenWithReadyProbe
} from '@main/openWith/openWithRouter'
import { startPluginBackgrounds, disposePluginBackgrounds } from '@main/plugin/pluginBackgroundRuntime'
import { startPluginServices, disposePluginServices } from '@main/plugin/pluginServiceRuntime'
import { stopClipboardChanges } from '@main/clipboard/clipboardNativeEvents'
import { disposePluginInstallWorkers } from '@main/plugin/pluginInstallTasks'
import { disposeInstallSources } from '@main/plugin/installQueue'
import { registerAuxiliaryHandlers, disposeAuxiliaryWindows } from '@main/window/pluginAuxiliaryWindows'
import { closeAllWebLoginWindows } from '@main/window/webLoginWindow'
import { disposeFileStreams } from '@main/plugin/pluginFileStreams'
import {
  destroyHomeSurface,
  homeSurfaceManager,
  layoutHomeSurface,
  prewarmHomeSurface
} from '@main/home/HomeSurfaceManager'
import { registerHomeIpc } from '@main/home/homeIpc'
import { resetFileSearch } from '@main/launcher/fileSearchService'
import { initDeadlineTasks, shutdownDeadlineTasks, shutdownDeadlineTasksSync } from '@main/timer/deadlineTaskService'
import { registerThemeSettingsHandlers } from '@main/theme/themeSettingsSurface'
import { registerMcpHandlers } from '@main/ipc/mcpHandlers'
import { registerShellLogHandlers } from '@main/ipc/shellLogHandlers'
import { mcpService } from '@main/mcp/mcpService'

registerSchemesAsPrivileged()

// 必须在 app ready 之前只读设置并决定是否禁用硬件加速。
const gpuEnabledAtStartup = applyHardwareAccelerationBeforeReady()

// win32：AppUserModelId 决定通知归属（未设置时通知可能显示为 Electron 默认名/被折叠）
if (process.platform === 'win32') {
  app.setAppUserModelId('com.github.eNest.shell')
}

// linux：Wayland 下屏幕捕获需 PipeWire 授权通道（app ready 前追加才生效）
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer')
}

// 自动化：ENEST_REMOTE_DEBUG=9331 时开启 CDP
const remoteDebug = process.env.ENEST_REMOTE_DEBUG
if (remoteDebug && /^\d+$/.test(remoteDebug)) {
  app.commandLine.appendSwitch('remote-debugging-port', remoteDebug)
}


/** 同步注销全部全局快捷键（信号退出 / 进程 exit 必调，避免 npm run dev 退出后 Alt+Space 仍生效） */
function releaseAllGlobalShortcutsSync(): void {
  try {
    globalShortcut.unregisterAll()
  } catch {
    /* 进程已在退出中 */
  }
}

/**
 * 退出中标记：一旦置位，窗口 close 不得再走「最小化到后台」分支。
 * Ctrl+C / SIGTERM 时 electron-vite 会尝试关窗，若被 minimize-tray 拦截
 * 会 hide 窗口并把进程留在后台，热键继续生效——这就是「控制台退出没退干净」。
 */
let shuttingDown = false

function beginShutdown(reason: string): void {
  mcpService.prepareShutdown()
  if (!shuttingDown) {
    shuttingDown = true
    // 窗口与标签保存会发设置变更；关闭开始后先停止向旧首页转发。
    setHomeEventSink(null)
    disposeDevPluginPreparations()
    flushMainWindowState(true)
    logInfo('main', `shutdown begin (${reason})`)
  }
  stopPluginMemoryMonitor()
  stopPerformanceSampling()
  // 无论是否重复触发，都立刻释放热键
  releaseAllGlobalShortcutsSync()
}

/**
 * 终端 Ctrl+C / kill（electron-vite dev）：
 * 1) 置 shuttingDown，禁止 close→hide
 * 2) 同步注销热键
 * 3) app.exit 立即退出（不走 before-quit 异步清理，避免被 hide/挂起）
 */
function handleFatalSignal(sig: NodeJS.Signals | string): void {
  beginShutdown(String(sig))
  try {
    disposeQuickHotkeys()
  } catch {
    /* ignore */
  }
  try {
    shutdownDeadlineTasksSync()
    pluginHost.prepareSessionShutdown()
    flushAll()
    settingsStore.flushNow()
  } catch {
    /* 尽力落盘 */
  }
  try {
    destroyQuickWindow()
  } catch {
    /* ignore */
  }
  try {
    destroyTray()
  } catch {
    /* ignore */
  }
  logInfo('main', `${sig} → shortcuts released, app.exit(0)`)
  flushLogsSync()
  app.exit(0)
}

process.once('SIGINT', () => handleFatalSignal('SIGINT'))
process.once('SIGTERM', () => handleFatalSignal('SIGTERM'))
process.once('SIGHUP', () => handleFatalSignal('SIGHUP'))
process.once('exit', () => {
  releaseAllGlobalShortcutsSync()
  flushLogsSync()
})

// 未捕获异常：必须落盘+stderr，否则热键路径硬崩时「整包退出且无日志」
process.on('uncaughtException', (err) => {
  const stack = (err as Error)?.stack || String(err)
  try {
    logError('main', `uncaughtException: ${stack}`)
  } catch {
    console.error('[main] uncaughtException (log failed):', stack)
  }
  console.error('[main] uncaughtException:', stack)
  try {
    settingsStore.flushNow()
  } catch {
    /* ignore */
  }
})
process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? (reason.stack || reason.message) : String(reason)
  try {
    logError('main', `unhandledRejection: ${msg}`)
  } catch {
    console.error('[main] unhandledRejection (log failed):', msg)
  }
  console.error('[main] unhandledRejection:', msg)
})

/**
 * 系统子进程意外消失（GPU、网络服务、工具进程等）此前完全没有记录。
 * 正常退出（clean-exit）是常态，不记；其余原因都写进崩溃日志，带进程类型、名称与退出码。
 */
app.on('child-process-gone', (_event, details) => {
  if (details.reason === 'clean-exit') return
  try {
    writeLog({ kind: 'crash', level: 'error', source: 'child-process',
      message: `type=${details.type}${details.name ? ` name=${details.name}` : ''}${details.serviceName ? ` service=${details.serviceName}` : ''} reason=${details.reason} exitCode=${details.exitCode}` })
  } catch { /* 日志不能拖垮业务 */ }
})

/** 开发态：父进程（electron-vite）死亡时子 Electron 必须退出，防止孤儿进程占着热键 */
function watchDevParentProcess(): void {
  if (app.isPackaged) return
  const ppid = process.ppid
  if (!ppid || ppid <= 1) return
  const timer = setInterval(() => {
    try {
      process.kill(ppid, 0)
    } catch {
      clearInterval(timer)
      handleFatalSignal(`parent-exit:ppid=${ppid}`)
    }
  }, 800)
  timer.unref?.()
}

// 单实例：避免多次 npm run dev / 重复启动叠热键与窗口
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  logInfo('main', 'another instance holds the lock → quit')
  beginShutdown('second-instance')
  app.quit()
}

// —— 外部打开（双击文件 / 点击链接）——
// macOS 的 open-file/open-url 可能在 ready 前到达，必须提前注册；router 内部入队等窗口就绪。
app.on('open-file', (event, path) => {
  event.preventDefault()
  handleOpenFile(path)
})
app.on('open-url', (event, url) => {
  event.preventDefault()
  handleOpenUrl(url)
})
// Windows/Linux：第二实例把 argv（文件路径/URL）交给已运行实例
let acceptingWindowRequests = false
app.on('second-instance', (_event, argv) => {
  handleOpenWithArgv(argv)
  if (!acceptingWindowRequests || shuttingDown) return
  const win = getMainWindow()
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
})

let quitPhase: 'idle' | 'draining' | 'complete' = 'idle'

void app.whenReady().then(async () => {
  if (!gotLock) return
  let startupStep = '打开数据目录'
  let coreReady = false
  let settleRegistration!: (ready: boolean) => void
  const registration = new Promise<boolean>(resolve => { settleRegistration = resolve })
  const cancelRegistration = () => settleRegistration(false)
  app.once('before-quit', cancelRegistration)
  try {
    const appReadyAt = performance.now()
    watchDevParentProcess()
    const migration = await migrateToDataRoot(app.getPath('userData')).catch(error => {
      console.warn('[eNest] 旧数据未导入，原目录已保留：', error)
      return 'skipped'
    })
    ensureAppDirs()
    // 日志服务在数据目录就绪后立刻初始化，后续 boot / install 全部落盘。
    // 此时不清过期：保留天数要等下面的设置加载后才知道，过早清理会按默认值误删。
    initLogService()
    logInfo('main', 'ready')
    // 日志在目录就绪后才落盘；启动耗时仍从 Electron 实际 ready 的时刻计算。
    const packagedMac = app.isPackaged && process.platform === 'darwin'
    const translatedMac = packagedMac && app.runningUnderARM64Translation
    const location = packagedMac ? (app.isInApplicationsFolder() ? 'applications' : 'external')
      : app.isPackaged ? 'packaged' : 'development'
    markStartupPhase('app-ready', `version=${app.getVersion()} platform=${process.platform} arch=${process.arch} location=${location} translatedMac=${translatedMac}`, appReadyAt)
    if (migration !== 'skipped') logInfo('main', `legacy root ${migration}`)
    startupStep = '读取应用设置'
    await settingsStore.load()
    // 设置就绪后才能按用户的保留天数清理过期日志，并应用显示行数上限。
    {
      const logging = settingsStore.getLoggingSettings()
      applyLogRetention(logging.retentionDays)
      applyLogLineLimit(logging.visibleLines)
    }
    // 设置加载已打开数据根对应的库。系统代理探测与本地主题读取互不依赖，联网和建窗前都要完成。
    ensureAppDirs()
    const backend = kvStore.getBackend()
    logInfo('main', `kv backend=${backend}`)
    startupStep = '加载代理设置和主题'
    await Promise.all([applyProxyFromSettings(), themePackRegistry.load()])
    logInfo('main', 'proxy ok')
    appearanceService.invalidate()
    logInfo('main', 'theme packs ok')

    // 主壳与内置首页只预加载本地模块。所有数据读取等目录、开发插件和处理器完成注册后再放行。
    startupStep = '准备主窗口'
    initPluginProtocol()
    logInfo('main', 'protocol ok')
    handleShellIpc(IpcChannels.ShellWaitForStartup, async event => {
      const owner = event.senderFrame
      if (event.sender !== getShellWebContents() || !await registration || shuttingDown
        || event.sender.isDestroyed() || event.sender.mainFrame !== owner) return false
      assertSurfaceSender(event, IpcChannels.ShellWaitForStartup)
      return event.sender === getShellWebContents()
    })
    registerHomeIpc(homeSurfaceManager, registration)
    let shellReady = false
    setOpenWithReadyProbe(() => shellReady && !shuttingDown)
    const createMainWindow = (hidden: boolean) => {
      const win = createShellWindow({
        hidden, registration,
        onReady: ready => {
          shellReady = ready
          if (ready) flushPendingOpenWith()
        },
      })
      markStartupPhase('shell-window-created')
      return win
    }
    const hiddenRequested = isLaunchHidden()
    const active = settingsStore.getAppearanceSettings().active
    const warmBuiltin = !hiddenRequested && active.source === DEFAULT_THEME_IDENTITY.source && active.id === DEFAULT_THEME_IDENTITY.id
    markStartupPhase('registry-scan-start')
    // 市场目录先读上次成功的磁盘快照，首屏不等网络；联网只在本次启动的第一次 scan 里做一次。
    startupStep = '读取插件目录'
    pluginRegistry.loadCachedMarket()
    const scan = pluginRegistry.scan()
    const warmHome = () => void prewarmHomeSurface().catch(error => logWarn('home', `startup prepare failed: ${String(error)}`))
    let earlyWindow: BaseWindow | undefined
    try {
      if (warmBuiltin) {
        startupStep = '预热主窗口'
        earlyWindow = createMainWindow(false)
        earlyWindow.once('closed', cancelRegistration)
        warmHome()
      }
    } catch (error) {
      void scan.catch(() => undefined)
      throw error
    }
    startupStep = '读取插件目录'
    await scan
    if (shuttingDown) return
    if (earlyWindow?.isDestroyed()) { app.quit(); return }
    logInfo('main', 'registry ok')
    markStartupPhase('registry-metadata-ready')
    // 恢复上次加载过的开发态插件（dev.json → 源码目录仍存在则重新挂进 registry）
    await restoreDevPlugins()
    if (backend === 'sqlite') await recoverPluginSync()
    logInfo('main', 'dev plugins restored')
    markStartupPhase('dev-registrations-ready')
    try {
      await initDeadlineTasks((event) => {
        if (event.type === 'change') {
          pluginHost.sendEvent(event.pluginId, { type: 'deadline-task-change', taskId: event.taskId })
        } else {
          const manifest = pluginRegistry.getManifest(event.pluginId)
          if (!pluginRegistry.isEnabled(event.pluginId) || !manifest) return
          new Notification({ title: event.title, body: event.body })
            .on('failed', (_event, reason) => logWarn('timer', `notification failed: ${reason}`))
            .show()
        }
      }, id => pluginRegistry.isEnabled(id))
    } catch (error) { logWarn('timer', `initialization failed: ${String(error)}`) }
    if (shuttingDown) return
    if (earlyWindow?.isDestroyed()) { app.quit(); return }

    watchSystemIcons(updateTrayIcon)

    // 旧版本注册的登录项会直接弹主窗，升级成「隐藏到托盘」的写法。只动已开启的自启。
    upgradeLoginItemToHidden()

    // 登录自启：不弹主窗，只挂托盘，快捷键与后台插件照常可用。
    // 前提是托盘图标真的挂上了——挂不上还把窗口藏起来，用户就没有任何入口回到应用，
    // 所以那种情况照常显示窗口。托盘菜单的回调要在挂图标之前注入。
    const hiddenLaunch = hiddenRequested && (() => {
      setTrayHandlers({
        restore: () => { const current = getMainWindow(); if (current) showMainWindowFromTray(current) },
        quit: () => app.quit()
      })
      return ensureTray()
    })()

    startupStep = '创建主窗口'
    const win: BaseWindow = earlyWindow ?? createMainWindow(hiddenLaunch)
    logInfo('main', hiddenLaunch ? 'window ok (hidden to tray)' : 'window ok')

    // 托盘菜单的回调由宿主提供：恢复走 showMainWindowFromTray（用户明确要回来，
    // 不受 Quick 激活抑制影响），退出统一交给 before-quit。
    setTrayHandlers({
      restore: () => showMainWindowFromTray(win),
      quit: () => app.quit(),
      togglePanel: toggleTrayPanel,
      openQuick: () => { void import('@main/window/createQuickWindow').then(module => module.toggleQuickWindow()) },
      // 打开设置走宿主统一的入口：它同时收起首页表面与插件视图，不能只发一个切换事件。
      openTraySettings: () => {
        showMainWindowFromTray(win)
        void import('@main/ipc/shellHandlers').then(module => module.openShellSettings('general'))
      }
    })

    // 托盘面板：窗口层与服务层在这里接上。菜单与卡片按清单声明重建，不为任何插件写专属分支。
    const refreshTray = (): void => {
      if (hasTrayContributions()) ensureTray()
      rebuildTrayMenu()
      if (isTrayPanelVisible()) void refreshTrayPanel().catch(error => logWarn('tray', `refresh failed: ${String(error)}`))
    }
    bindTrayPanel({
      open: async (pluginId, code, cardId, current) => {
        await presentPluginFromPanel(pluginHost, pluginId, code, current)
        if (current()) pluginHost.sendEvent(pluginId, { type: 'tray-action', id: cardId, source: 'card' })
      },
      hide: reason => hideTrayPanel(reason),
      send: event => postTrayPanelEvent(event),
      resize: () => relayoutTrayPanel()
    }, change => {
      if (change !== 'order') refreshTray()
      sendShellEvent({ type: 'tray-changed' })
    })
    // 有插件往托盘放了东西时，启动就把图标挂上，用户才找得到入口；否则维持按需创建。
    refreshTray()
    pluginRegistry.onInstalledChanged(refreshTray)
    // 面板与卡片跟随宿主主题，和 Quick 小窗同一份外观快照；收起时下次打开会重新读到。
    appearanceService.subscribeAppearance(change => {
      if (isTrayPanelVisible()) postTrayPanelEvent({ type: 'appearance', ...trayPanelAppearance(change.appearance) })
    })

    // 水滴屏启动只注册消息入口，窗口随第一条消息或活动创建。
    bindDroplet(pluginHost)

    // 隐藏启动时窗口从不显示，'show'/'hide' 事件都不会来：这里直接按「不可见」同步各处状态，
    // 与「关闭到托盘」之后的形态一致。否则 PluginHost 的 shellVisible 会停在初始的 true，
    // 插件被当成在前台（视图设为可见、收到 enter）。首页照常在后台准备，只是不显示。
    if (hiddenLaunch) {
      pluginHost.setShellVisible(false)
      hideDockForTray()
      homeSurfaceManager.setWindowVisible(false)
    }

    const shellWc = getShellWebContents()
    if (shellWc) {
      // 重载与崩溃时旧页面没有机会退订，原生窗口仍可能保留相同的 webContents。
      const shellId = shellWc.id
      const releasePerformance = () => unsubscribePerformance(shellId)
      shellWc.on('did-start-navigation', details => {
        if (details.isMainFrame && !details.isSameDocument) releasePerformance()
      })
      shellWc.on('render-process-gone', releasePerformance)
      shellWc.once('destroyed', releasePerformance)
    }
    // 冷启动 argv（Windows/Linux 双击文件）：窗口创建后再解析，命中插件走 shell 模式
    handleOpenWithArgv(process.argv)

    setPerformanceHidden(!win.isVisible() || win.isMinimized())
    const syncShellVisibility = () => {
      const visible = win.isVisible() && !win.isMinimized()
      pluginHost.setShellVisible(visible)
      setPerformanceHidden(!visible)
      syncShellThrottling()
    }
    win.on('hide', syncShellVisibility)
    win.on('minimize', syncShellVisibility)
    win.on('show', syncShellVisibility)
    win.on('restore', syncShellVisibility)
    const syncHomeVisibility = () => {
      const visible = win.isVisible() && !win.isMinimized()
      // 主窗重新显示时把 Dock 项放回来；关闭到托盘隐藏的 Dock 不会一直缺席。
      if (visible) restoreDock()
      homeSurfaceManager.setWindowVisible(visible)
    }
    win.on('hide', syncHomeVisibility)
    win.on('minimize', syncHomeVisibility)
    win.on('show', syncHomeVisibility)
    win.on('restore', syncHomeVisibility)
    win.on('resize', () => {
      pluginHost.layoutAll()
      layoutHomeSurface()
      layoutOrbRailViews()
    })

    /**
     * 关闭行为（settings.general.closeBehavior）：
     * - minimize-tray（默认）：仅「用户点关闭」时隐藏窗口，进程保留、热键可用
     * - quit / 退出中（Ctrl+C、SIGTERM、before-quit）：放行 close 并真正退出
     *
     * 决策本身在 windowClosePolicy 里（纯函数，可测）；这里只负责执行。
     */
    win.on('close', (e) => {
      const behavior = settingsStore.getGeneralPreferences().closeBehavior ?? 'minimize-tray'
      // 「关闭到托盘」三平台语义一致：窗口隐藏，恢复入口统一是菜单栏/托盘图标。
      // macOS 关窗后连 Dock 项一起收走，避免「窗口已关、图标还挂着」；托盘图标就是唯一入口。
      // Win/Linux 任务栏项会随窗口消失，必须挂托盘图标才谈得上后台常驻。
      const hasRestoreEntry = behavior === 'minimize-tray' ? ensureTray() : false
      const action = decideCloseAction({ quitPhase, shuttingDown, behavior, hasRestoreEntry })

      if (action.kind === 'block') {
        e.preventDefault()
        return
      }
      if (action.kind === 'allow') {
        logInfo('main', 'close → allow (shutting down)')
        return
      }
      if (action.kind === 'quit') {
        logInfo('main', 'close → quit (closeBehavior=quit)')
        e.preventDefault()
        app.quit()
        return
      }
      // hide / minimize：两种都拦下 close，由我们自己决定窗口去哪。
      e.preventDefault()
      try {
        if (action.kind === 'hide') {
          win.hide()
          hideDockForTray()
        } else win.minimize()
      } catch {
        /* already gone */
      }
      logInfo('main', `close → ${action.kind} (closeBehavior=minimize-tray)，热键与托盘仍可用`)
    })
    win.on('closed', () => {
      destroyOrbRailViews()
      // 退出统一交给 before-quit / window-all-closed 处理，这里不重复调 app.quit()：
      // 同一个退出流程被三处触发（close、closed、window-all-closed），
      // 而 before-quit 里已经有 quitPhase 闸门和 12 秒强退兜底，
      // 多调一次只会在日志里留下互相打断的痕迹。
    })

    // 圆轨/设置钮视图：不在冷启动/ Splash 阶段显示；
    // 由壳子 splash 结束后 syncOrbState(tabStyle) → applyOrbRailVisibility 懒创建

    startupStep = '连接主窗口与应用服务'
    registerInstallSurfaceHandlers()
    registerNotificationHandlers()
    registerModalSurfaceHandlers()
    registerShellHandlers()
    registerHardwareAccelerationHandlers(gpuEnabledAtStartup)
    // 首页正在加载时，避免为了补齐搜索索引抢先创建隐藏的插件窗口。
    if (!hiddenLaunch) homeSurfaceManager.oncePresented(deferStartupIndexSync())
    registerPluginHandlers()
    registerMcpHandlers()
    registerQuickHandlers()
    registerTrayHandlers()
    registerPluginWindowHandlers()
    registerAuxiliaryHandlers()
    registerThemeSettingsHandlers()
    registerShellLogHandlers()
    homeSurfaceManager.refreshStartupAppearance()
    coreReady = true
    acceptingWindowRequests = true
    settleRegistration(true)
    earlyWindow?.removeListener('closed', cancelRegistration)
    app.removeListener('before-quit', cancelRegistration)
    logInfo('main', 'ipc ok')
    void mcpService.initialize().catch(error => logWarn('mcp', `initialization failed: ${String(error)}`))
    // 监控开关已持久化：启动即按上次状态生效，关闭时不再空跑采样循环。
    applyPluginMemoryMonitorSetting()
    // 隐藏登录启动没有首页显示事件，单独安排托盘文档的空闲加载。
    if (hiddenLaunch) scheduleTrayPanelPreload()
    homeSurfaceManager.oncePresented(() => {
      if (!hiddenLaunch) scheduleTrayPanelPreload()
      const cancel = () => clearTimeout(timer)
      const timer = setTimeout(() => {
        win.removeListener('closed', cancel)
        if (shuttingDown || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return
        if (translatedMac) {
          const english = settingsStore.getLocale() === 'en-US'
          try {
            showNotification(win, {
              title: english ? 'Running the Intel version of eNest' : '正在运行 Intel 版 eNest',
              body: english ? 'Translation may slow startup. Quit eNest from the menu bar, then open the Apple silicon version.'
                : '这台 Mac 需要转译 Intel 版，启动可能较慢。请从菜单栏退出 eNest，再打开 Apple 芯片版。',
              level: 'warn', duration: 8000,
            }, { owner: win, source: 'eNest' })
          } catch (error) { logWarn('startup', `architecture notice unavailable: ${String(error)}`) }
        }
        void scanApplications(false).catch(error => logWarn('quick', `app scan failed: ${String(error)}`))
      }, 1000)
      timer.unref()
      win.once('closed', cancel)
    })
    if (!earlyWindow) warmHome()

    // 快捷启动：先注册热键，本机应用在首页显示后或首次检索时扫描。
    // 不要在这里 ensureQuickWindow()：透明小窗按需创建，避免启动阶段并发初始化原生窗口。
    // 强制接管被外部占用的组合键：Windows 低级键盘钩子辅助进程（打包为 Resources/native）
    initForceHotkeys(app.isPackaged ? join(process.resourcesPath, 'native') : join(app.getAppPath(), '.cache/native/bin'))
    initQuickHotkeys()
    // 用户插件绑定（settings.pluginShortcuts；不随插件关闭或休眠释放）
    initPluginLaunchHotkeys()
    logInfo('main', 'quick launcher ok')

    startPluginBackgrounds()
    logInfo('main', 'plugin backgrounds ready (lazy)')
    // 声明了常驻服务的插件按用户的开关恢复；没有声明的插件不产生开销。
    startPluginServices()

    initUpdateService()
    logInfo('main', 'update service ok')

    // 有保存的 GitHub token 则静默刷新资料（401 自动登出）；失败不影响启动
    onGithubAuthenticated(restoreGithubOnLogin)
    void refreshProfileOnBoot().catch(() => { /* best effort */ })

    app.on('activate', () => {
      // macOS 的应用激活只负责主窗。卡片面板由菜单栏图标的原生单击事件触发。
      if (shuttingDown || shouldSuppressMainWindowActivationForTray()) return
      showMainWindowOnActivate(win)
    })
  } catch (err) {
    settleRegistration(false)
    app.removeListener('before-quit', cancelRegistration)
    const errorDetails = err instanceof Error ? err.stack ?? err.message : String(err)
    logError('main', `boot failed (${startupStep}): ${redactText(errorDetails.slice(0, 4096), homedir()).text}`)
    if (shuttingDown || coreReady) return
    if (getFixedDataRoot() !== undefined) { app.exit(1); return }
    const code = (err as NodeJS.ErrnoException | null)?.code
    const detail = code === 'EACCES' || code === 'EPERM' ? '请检查数据目录的读写权限。'
      : code === 'ENOSPC' ? '请清理磁盘空间后重试。' : '请重新打开 eNest。'
    // 早期初始化失败时，主窗口和托盘都可能还不存在，原生提示后结束本次启动。
    dialog.showErrorBox('eNest 启动失败', `无法${startupStep}。${detail}`)
    if (getMainWindow()) app.quit()
    else app.exit(1)
  }
})

app.on('window-all-closed', () => {
  if (shuttingDown) return
  // 「最小化到托盘」必须三平台一致：Windows/Linux 原本在这里无条件 app.quit()，
  // 于是关窗=退出，托盘的常驻语义根本无从谈起。
  const behavior = settingsStore.getGeneralPreferences().closeBehavior ?? 'minimize-tray'
  // 恢复入口统一是菜单栏/托盘图标；macOS 不再依赖 Dock。
  const hasRestoreEntry = ensureTray()
  if (shouldQuitAfterAllWindowsClosed({ behavior, hasRestoreEntry })) {
    // 最小化到后台却没有恢复入口：留在后台会变成看不见的僵尸进程，不如退出。
    if (behavior !== 'quit') logWarn('main', 'no tray entry available; quit instead of lingering in background')
    app.quit()
  }
})

// Electron 文档推荐：退出前注销全部全局快捷键；同时回收壳子拉起的插件 dev server
app.on('will-quit', () => {
  resetFileSearch()
  releaseAllGlobalShortcutsSync()
  stopAllDevServers()
})

app.on('before-quit', (event) => {
  if (quitPhase === 'complete') return
  event.preventDefault()
  if (quitPhase === 'draining') return
  quitPhase = 'draining'
  beginShutdown('before-quit')
  disposeGithubSession()
  pluginHost.prepareSessionShutdown()
  cancelPluginWindowDrag()
  // Plugins receive the same bounded lifecycle grace; no business-specific shutdown services run in main.
  const forceTimer = setTimeout(() => {
    logWarn('main', 'before-quit cleanup timeout → force exit')
    try { shutdownDeadlineTasksSync() } catch { /* forced exit: best effort */ }
    releaseAllGlobalShortcutsSync()
    flushLogsSync()
    app.exit(0)
  }, 12_000)
  forceTimer.unref?.()

  disposeQuickHotkeys()
  // 每插件启动热键显式簿记释放（releaseAllGlobalShortcutsSync 兜底仍生效）
  releaseAllPluginLaunchHotkeys()
  releaseAllGlobalShortcutsSync()
  disposePluginBackgrounds()
  // 常驻服务不依赖页面实例，需在此显式停止；未确认退出的记录到日志，由下面的强退兜底。
  void disposePluginServices().then(failures => {
    if (failures.length) logWarn('plugin-service', `service exit not confirmed on quit: ${failures.map(String).join('; ')}`)
  })
  // 在途的仓库安装先发中止信号：其克隆、依赖安装与构建进程被整树终止，再进入下面的异步收尾。
  disposeInstallSources()
  stopClipboardChanges()
  disposeNativeClipboard()
  // 壳统一通知：应用即将退出（插件随后收到 beforeClose(app-quit)）
  broadcastNotice('app.before-quit', { reason: 'quit' })
  destroyHomeSurface()
  // 先 destroyAll 再销毁 Quick 小窗：Quick 内嵌插件的 webContents 仍存活，
  // 能真正收到 beforeClose 并 flush；若先毁小窗，向已销毁目标只能空等 ack
  void Promise.allSettled([waitForGithubSync(), pluginHost.destroyAll(), disposePluginInstallWorkers(), mcpService.shutdown(), shutdownDeadlineTasks().catch(error => logWarn('timer', `shutdown save failed: ${String(error)}`))])
    .catch((error) => logWarn('main', `shutdown cleanup failed: ${String(error)}`))
    .then(() => {
      disposeAuxiliaryWindows()
      closeAllWebLoginWindows()
      return disposeFileStreams()
    })
    .then(() => {
      destroyQuickWindow()
      destroyTrayPanel()
      shutdownDroplet()
      destroyAllDetachedWindows()
      // 托盘最后销毁：清理链跑完之前，用户仍能从这里看到应用还在。
      destroyTray()
    })
    .finally(async () => {
      try {
        flushAll()
        settingsStore.flushNow()
      } catch {
        /* 退出路径尽力而为 */
      }
      try {
        kvStore.close()
      } catch {
        /* ignore */
      }
      releaseAllGlobalShortcutsSync()
      // 日志和其他退出任务共用强退时限，避免磁盘繁忙时无限等待。
      try { await flushLogs() } catch { flushLogsSync() }
      clearTimeout(forceTimer)
      quitPhase = 'complete'
      app.quit()
    })
})
