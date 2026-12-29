/** 主窗启动以外观加载、首页 ready 和路由 ACK、开屏结束为交接门禁；各自完成不能提前显示主界面。 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ShellLayout } from './ShellLayout'
import { SurfaceErrorBoundary } from '@renderer/components/SurfaceErrorBoundary'
import { NotificationHost } from '@renderer/features/notification/NotificationHost'
import { Splash } from './Splash'
import { AppBackground } from './AppBackground'
import { prepareIncomingHome } from './homeTransitionFrame'
import { waitForSettingsPaint } from '@renderer/features/settings/settingsPaint'
import { scheduleSettingsPreload } from '@renderer/features/settings/SettingsSurfaceController'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAppearanceStore } from '@renderer/hooks/useAppearance'
import { DEFAULT_THEME_IDENTITY } from '@shared/theme/defaultTheme/package'
import { useAppearanceSync } from '@renderer/hooks/useAppearanceSync'
import { useDuplicatePluginNotice } from '@renderer/features/shell/useDuplicatePluginNotice'
import { useShellStore } from '@renderer/stores/shellStore'
import { initMotion } from '@renderer/gsap/marketMotion'
import { shellApi } from '@renderer/services/shellApi'
import { markStartupPhase } from '@renderer/services/startupTiming'
import { visibleScenery, warmScenery } from '@renderer/themes/default/scenery/sceneryLayer'

const QuickLauncherApp = lazy(() => import('@renderer/features/quick/QuickLauncherApp').then(module => ({ default: module.QuickLauncherApp })))

function isQuickSurface(): boolean {
  if (typeof window === 'undefined') return false
  return new URLSearchParams(window.location.search).get('surface') === 'quick'
}

function shouldSkipSplash(): boolean {
  return new URLSearchParams(window.location.search).get('splash') === 'none'
}

/** 首页图标先反馈，插件在原生视图中并行加载。切换标签、就绪或出错时立即结束交接等待。 */
function handOffHomeToPlugin() {
  const { activeTabId, tabs, pluginReady, pluginError } = useShellStore.getState()
  const status = tabs.find(tab => tab.id === activeTabId)?.status
  const hideHome = async () => { await shellApi.setHomeVisible?.(false).catch(() => undefined) }
  if (pluginReady || pluginError || (status !== 'queued' && status !== 'loading')) return void hideHome()

  // 等待主壳绘制期间仍监听就绪。原生正文先到时，新请求会让旧的绘制等待失效。
  const timer = window.setTimeout(() => void hideHome().finally(unsubscribe), 160)
  const unsubscribe = useShellStore.subscribe(state => {
    if (state.view === 'plugin' && state.activeTabId === activeTabId && !state.pluginReady && !state.pluginError) return
    cancel()
    if (state.view === 'plugin') void hideHome()
  })
  function cancel() {
    window.clearTimeout(timer)
    unsubscribe()
  }
  return cancel
}

export default function App() {
  useAppearanceSync()
  const { hydrate: hydrateI18n, t } = useI18n()
  const hydrateAppearance = useAppearanceStore((state) => state.hydrate)
  const hydrated = useAppearanceStore((state) => state.hydrated)
  const builtinHome = useAppearanceStore(state => state.appearance.home.source === DEFAULT_THEME_IDENTITY.source)
  const scenery = useAppearanceStore(state => visibleScenery(state.presentation.background))
  const hydrateSessionTabs = useShellStore((s) => s.hydrateSessionTabs)
  const [splashDone, setSplashDone] = useState(false)
  const [splashPlayed, setSplashPlayed] = useState(false)
  const [splashFailed, setSplashFailed] = useState(false)
  const [previewSplash, setPreviewSplash] = useState(false)
  const [startupStatus, setStartupStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const homeFailure = useShellStore(state => state.homeFailure)
  const [workspacePrepared, setWorkspacePrepared] = useState(false)
  const bootRef = useRef<HTMLDivElement>(null)
  const previewOpenerRef = useRef<HTMLElement | null>(null)
  const settingsReadRef = useRef<ReturnType<typeof shellApi.getSettings> | null>(null)
  const homePresented = useRef(false)
  const sessionPluginIdsRef = useRef<string[]>([])
  const quick = isQuickSurface()
  const view = useShellStore((s) => s.view)
  const settingsLeaving = useShellStore((s) => s.settingsLeaving)
  const workspaceReady = startupStatus === 'ready' && workspacePrepared && splashDone
  // 本地入口有独立的显示条件，失效的原生首页仍须重新握手、确认路由后再呈现。
  const shellAvailable = workspaceReady || Boolean(homeFailure)
  const skipSplash = splashFailed || shouldSkipSplash()
  const startupSplashVisible = !quick && !skipSplash && startupStatus !== 'error' && hydrated && !splashDone
  useDuplicatePluginNotice(!quick && workspaceReady)

  const failStartup = useCallback((message: string, reloadShell = false) => {
    setWorkspacePrepared(false)
    useShellStore.setState({ homeFailure: { message, reloadShell }, settingsLeaving: false })
    setStartupStatus('error')
  }, [])

  useEffect(() => {
    if (quick) return
    if (homeFailure) shellApi.reportStartupState?.('recovery')
    else if (workspaceReady) shellApi.reportStartupState?.('ready')
  }, [quick, workspaceReady, homeFailure])

  useLayoutEffect(() => {
    if (quick || !hydrated) return
    markStartupPhase('appearance-hydrated')
    if (startupSplashVisible) markStartupPhase('splash-mounted')
  }, [quick, hydrated, startupSplashVisible])

  const firstPaintReported = useRef(false)
  const awaitingFirstPaint = startupSplashVisible || shellAvailable
  const firstPaintScenery = startupSplashVisible ? scenery : undefined
  useEffect(() => {
    if (quick || firstPaintReported.current || !awaitingFirstPaint) return
    const controller = new AbortController()
    void (async () => {
      if (firstPaintScenery) await warmScenery(firstPaintScenery)
      const painted = await waitForSettingsPaint(controller.signal, null)
      if (!painted || controller.signal.aborted) return
      firstPaintReported.current = true
      shellApi.reportFirstPaint?.()
    })()
    return () => controller.abort()
  }, [quick, awaitingFirstPaint, firstPaintScenery])

  useEffect(() => {
    const openLink = (event: MouseEvent): void => {
      if (!event.isTrusted || event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return
      const anchor = event.target.closest<HTMLAnchorElement>('a[target="_blank"]')
      if (!anchor) return
      event.preventDefault()
      void shellApi.openExternal(anchor.href).catch(error => console.warn('[enest] external link rejected', error instanceof Error ? error.message : 'invalid URL'))
    }
    document.addEventListener('click', openLink)
    return () => document.removeEventListener('click', openLink)
  }, [])

  useEffect(() => {
    if (quick) return
    useShellStore.getState().setNativeChromeSyncEnabled(shellAvailable && !previewSplash)
    return () => useShellStore.getState().setNativeChromeSyncEnabled(false)
  }, [quick, shellAvailable, previewSplash])

  useEffect(() => {
    if (quick) return
    if (homeFailure) {
      void shellApi.setHomeVisible?.(false).catch(() => undefined)
      return
    }
    if (!workspaceReady) {
      if (!workspacePrepared) {
        void shellApi.setHomeVisible?.(false).catch(() => undefined)
        void shellApi.hidePlugins?.().catch(() => undefined)
      }
      return
    }
    const presented = homePresented.current
    homePresented.current = false
    if (!previewSplash && (settingsLeaving || view === 'settings' && builtinHome)) return
    if (!previewSplash && view === 'plugin') return handOffHomeToPlugin()
    if (previewSplash || view !== 'home') {
      void shellApi.setHomeVisible?.(false).catch(() => undefined)
      return
    }
    const controller = new AbortController()
    void (async () => {
      if (!presented) await shellApi.setHomeVisible?.(true)
      if (!controller.signal.aborted) scheduleSettingsPreload(controller.signal)
    })().catch(() => {
      if (!controller.signal.aborted && useShellStore.getState().view === 'home') {
        failStartup('首页暂时无法显示，请重试。')
      }
    })
    return () => controller.abort()
  }, [quick, workspacePrepared, workspaceReady, previewSplash, view, builtinHome, settingsLeaving, homeFailure, failStartup])

  const prepareSplashExit = useCallback(async (signal: AbortSignal): Promise<false | (() => boolean)> => {
    if (!builtinHome || signal.aborted) return false
    const controller = new AbortController()
    const captureSignal = AbortSignal.any([signal, controller.signal])
    const invalidate = () => controller.abort()
    // 开屏末段复用同一张交接帧。换页、换外观或窗口几何变化时让原生交接重新检查。
    const presentation = useAppearanceStore.getState().presentation
    const offAppearance = useAppearanceStore.subscribe((state) => {
      if (state.presentation !== presentation) invalidate()
    })
    const offHome = shellApi.onEvent(event => { if (event.type === 'home-status') invalidate() })
    window.addEventListener('resize', invalidate, { signal: captureSignal })
    document.addEventListener('visibilitychange', invalidate, { signal: captureSignal })
    captureSignal.addEventListener('abort', () => { offAppearance(); offHome() }, { once: true })

    try {
      const frame = await prepareIncomingHome(captureSignal)
      if (frame && !captureSignal.aborted) {
        document.body.append(frame.image)
        const valid = () => frame.valid() && frame.image.isConnected
        if (await waitForSettingsPaint(captureSignal) && valid()) return valid
      }
    } catch { /* 临时帧准备失败时仍走宿主原生交接。 */ }
    invalidate()
    return false
  }, [builtinHome])

  const presentHome = useCallback(async (signal: AbortSignal) => {
    await shellApi.setHomeVisible?.(true, 'handoff')
    if (!signal.aborted) homePresented.current = true
  }, [])

  const finishRecovery = useCallback(() => {
    // 同步提交壳状态与开屏状态，防止本地入口先卸载、旧的启动分支再把刚恢复的首页隐藏。
    flushSync(() => {
      homePresented.current = true
      setWorkspacePrepared(true)
      setSplashDone(true)
      setStartupStatus('ready')
      useShellStore.setState({ homeFailure: undefined })
    })
  }, [])

  // 最小化或动画帧停滞时，只跳过剩余开屏。首页仍需通过就绪、路由和原生显示检查。
  useEffect(() => {
    if (!startupSplashVisible || !workspacePrepared || splashPlayed) return
    const timer = window.setTimeout(() => setSplashPlayed(true), 6000)
    return () => window.clearTimeout(timer)
  }, [startupSplashVisible, workspacePrepared, splashPlayed])

  useLayoutEffect(() => {
    if (quick || splashDone || !workspacePrepared || (!skipSplash && !splashPlayed)) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(() => {
      controller.abort()
      failStartup('首页已就绪，但主窗口长时间未确认显示。')
    }, 10_000)
    void (async () => {
      await presentHome(signal)
      if (signal.aborted) return
      markStartupPhase('splash-done')
      setSplashDone(true)
    })().catch(() => {
      if (signal.aborted) return
      failStartup('首页已就绪，但主窗口未能显示该页面。')
    }).finally(() => window.clearTimeout(timer))
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [quick, skipSplash, splashDone, splashPlayed, workspacePrepared, presentHome, failStartup])

  const revealSettings = useCallback(async () => {
    if (useShellStore.getState().view === 'settings') await shellApi.setHomeVisible?.(false).catch(() => undefined)
  }, [])

  const revealHome = useCallback(async (signal: AbortSignal) => {
    if (signal.aborted || !useShellStore.getState().settingsLeaving) return
    try {
      await presentHome(signal)
    } catch {
      const state = useShellStore.getState()
      if (!signal.aborted && state.settingsLeaving && state.view === 'home') {
        failStartup('从设置返回时无法显示首页，可以先使用本地插件。')
      }
      return
    }
    if (!signal.aborted && useShellStore.getState().settingsLeaving) useShellStore.getState().finishSettingsExit()
  }, [presentHome, failStartup])

  useEffect(() => {
    let cancelled = false
    initMotion()
    if (!quick) { setStartupStatus('loading'); setWorkspacePrepared(false); setSplashPlayed(false) }
    const timer = quick ? undefined : window.setTimeout(() => {
      cancelled = true
      failStartup('读取外观或启动设置超时，请重新加载。', true)
    }, 10_000)
    void (async () => {
      try {
        if (!quick && !settingsReadRef.current) {
          settingsReadRef.current = shellApi.getSettings('startup').finally(() => { settingsReadRef.current = null })
        }
        const [, settings] = await Promise.all([hydrateAppearance(), settingsReadRef.current])
        if (cancelled) return
        void hydrateI18n(settings ? { locale: settings.general?.locale } : undefined).catch(() => undefined)
        if (quick) return
        if (!settings) throw new Error('Missing startup settings')
        const savedTabs = settings.general?.sessionTabs
        sessionPluginIdsRef.current = Array.isArray(savedTabs)
          ? savedTabs.flatMap(tab => typeof tab?.pluginId === 'string' && tab.pluginId ? [tab.pluginId] : []) : []
        setStartupStatus('ready')
      } catch {
        if (!cancelled && !quick) failStartup('无法读取外观或启动设置，请重新加载。', true)
      } finally { window.clearTimeout(timer) }
    })()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [quick, hydrateAppearance, hydrateI18n, failStartup])

  useEffect(() => {
    const preview = () => {
      if (!workspaceReady || homeFailure) return
      previewOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setPreviewSplash(true)
    }
    window.addEventListener('enest:preview-splash', preview)
    return () => window.removeEventListener('enest:preview-splash', preview)
  }, [workspaceReady, homeFailure])

  useEffect(() => {
    if (bootRef.current) bootRef.current.inert = previewSplash
    if (!previewSplash) {
      previewOpenerRef.current?.focus()
      previewOpenerRef.current = null
    }
  }, [previewSplash])

  // 开屏期间并行准备原生首页；宿主收到新代次的路由 ACK 后才允许交接。
  useEffect(() => {
    if (quick || splashDone || startupStatus !== 'ready') return
    let cancelled = false
    const timer = window.setTimeout(() => {
      cancelled = true
      failStartup('主窗口未收到首页加载结果，请重试。')
    }, import.meta.env.DEV ? 75_000 : 26_000)
    void (async () => {
      try {
        void hydrateSessionTabs(sessionPluginIdsRef.current).catch(() => undefined)
        await shellApi.navigateWorkspace?.({ page: 'catalog' })
        if (cancelled) return
        markStartupPhase('workspace-prepared')
        useShellStore.getState().applyView('home')
        setWorkspacePrepared(true)
      } catch {
        if (!cancelled) failStartup('主窗口未能打开首页目录，请重试。')
      } finally { window.clearTimeout(timer) }
    })()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [quick, splashDone, startupStatus, hydrateSessionTabs, failStartup])

  if (quick) return <Suspense fallback={<div className="pk-loading-state" role="status">{t('common.loading')}</div>}><QuickLauncherApp /></Suspense>

  return (
    <>
      {!shellAvailable && !splashFailed && <SurfaceErrorBoundary onFailure={() => setSplashFailed(true)}>
        {startupSplashVisible
          ? <Splash ready={workspacePrepared} prepareExit={prepareSplashExit} onDone={() => setSplashPlayed(true)} />
          : <AppBackground />}
      </SurfaceErrorBoundary>}
      {workspaceReady && previewSplash && <SurfaceErrorBoundary onFailure={() => setPreviewSplash(false)}>
        <Splash preview onDone={() => setPreviewSplash(false)} />
      </SurfaceErrorBoundary>}
      <div ref={bootRef} className={`app-boot${shellAvailable ? ' ready' : ''}`} aria-hidden={!shellAvailable || previewSplash}>
        {shellAvailable && <ShellLayout onSettingsPainted={revealSettings} onSettingsExited={revealHome} onHomeRecovered={finishRecovery} />}
      </div>
      <NotificationHost />
    </>
  )
}
