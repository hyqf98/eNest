/** 主窗启动以外观加载、首页 ready 和路由 ACK、开屏结束为交接门禁；各自完成不能提前显示主界面。 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ShellLayout } from './ShellLayout'
import { NotificationHost } from '@renderer/features/notification/NotificationHost'
import { notify } from '@renderer/features/notification/notifyService'
import { Splash } from './Splash'
import { AppBackground } from './AppBackground'
import { prepareIncomingHome } from './homeTransitionFrame'
import { waitForSettingsPaint } from '@renderer/features/settings/settingsPaint'
import { scheduleSettingsPreload } from '@renderer/features/settings/SettingsSurfaceController'
import { Button } from '@renderer/components/ui/Button'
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

export default function App() {
  useAppearanceSync()
  const { hydrate: hydrateI18n, t } = useI18n()
  const hydrateAppearance = useAppearanceStore((state) => state.hydrate)
  const hydrated = useAppearanceStore((state) => state.hydrated)
  const builtinHome = useAppearanceStore(state => state.appearance.home.source === DEFAULT_THEME_IDENTITY.source)
  const scenery = useAppearanceStore(state => visibleScenery(state.presentation.background))
  const hydrateSessionTabs = useShellStore((s) => s.hydrateSessionTabs)
  const [splashDone, setSplashDone] = useState(shouldSkipSplash)
  const [splashPlayed, setSplashPlayed] = useState(false)
  const [previewSplash, setPreviewSplash] = useState(false)
  const [startupStatus, setStartupStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [startupError, setStartupError] = useState<string>()
  const [workspacePrepared, setWorkspacePrepared] = useState(false)
  const [bootAttempt, setBootAttempt] = useState(0)
  const bootRef = useRef<HTMLDivElement>(null)
  const previewOpenerRef = useRef<HTMLElement | null>(null)
  const settingsReadRef = useRef<ReturnType<typeof shellApi.getSettings> | null>(null)
  const homePresented = useRef(false)
  const sessionPluginIdsRef = useRef<string[]>([])
  const quick = isQuickSurface()
  const view = useShellStore((s) => s.view)
  const settingsLeaving = useShellStore((s) => s.settingsLeaving)
  const workspaceReady = startupStatus === 'ready' && workspacePrepared && splashDone
  const startupSplashVisible = !quick && startupStatus !== 'error' && hydrated && !splashDone
  useDuplicatePluginNotice(!quick && workspaceReady)

  useLayoutEffect(() => {
    if (quick || !hydrated) return
    markStartupPhase('appearance-hydrated')
    if (startupSplashVisible) markStartupPhase('splash-mounted')
  }, [quick, hydrated, startupSplashVisible])

  const firstPaintReported = useRef(false)
  const awaitingFirstPaint = startupSplashVisible || workspaceReady || startupStatus === 'error'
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
    useShellStore.getState().setNativeChromeSyncEnabled(workspaceReady && !previewSplash)
    return () => useShellStore.getState().setNativeChromeSyncEnabled(false)
  }, [quick, workspaceReady, previewSplash])

  useEffect(() => {
    if (quick) return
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
    if (previewSplash || view !== 'home') {
      void shellApi.setHomeVisible?.(false).catch(() => undefined)
      return
    }
    const controller = new AbortController()
    void (async () => {
      if (!presented) await shellApi.setHomeVisible?.(true)
      if (!controller.signal.aborted) scheduleSettingsPreload(controller.signal)
    })().catch(() => undefined)
    return () => controller.abort()
  }, [quick, workspacePrepared, workspaceReady, previewSplash, view, builtinHome, settingsLeaving])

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

  useLayoutEffect(() => {
    if (!startupSplashVisible || !splashPlayed || !workspacePrepared) return
    const controller = new AbortController()
    const { signal } = controller
    void (async () => {
      await presentHome(signal)
      if (signal.aborted) return
      markStartupPhase('splash-done')
      setSplashDone(true)
    })().catch(() => {
      if (signal.aborted) return
      setWorkspacePrepared(false)
      setStartupError('首页暂时无法显示，请重试。')
      setStartupStatus('error')
    })
    return () => controller.abort()
  }, [startupSplashVisible, splashPlayed, workspacePrepared, presentHome])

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
        state.applyView('settings')
        notify.error('首页暂时无法显示，已保留设置页。请再次点击「首页」重试。')
      }
      return
    }
    if (!signal.aborted && useShellStore.getState().settingsLeaving) useShellStore.getState().finishSettingsExit()
  }, [presentHome])

  useEffect(() => {
    let cancelled = false
    initMotion()
    if (!quick) { setStartupStatus('loading'); setStartupError(undefined); setWorkspacePrepared(false); setSplashPlayed(false) }
    void (async () => {
      try {
        if (!quick && !settingsReadRef.current) {
          settingsReadRef.current = shellApi.getSettings('startup').finally(() => { settingsReadRef.current = null })
        }
        const [, settings] = await Promise.all([hydrateAppearance(), settingsReadRef.current])
        if (cancelled) return
        void hydrateI18n(settings ? { locale: settings.general?.locale } : undefined).catch(() => undefined)
        if (quick || !settings) return
        sessionPluginIdsRef.current = (settings.general?.sessionTabs ?? []).map(tab => tab.pluginId).filter(Boolean)
        setStartupStatus('ready')
      } catch {
        if (!cancelled && !quick) {
          setStartupError('无法读取外观或启动设置，请重试。')
          setStartupStatus('error')
        }
      }
    })()
    return () => { cancelled = true }
  }, [quick, bootAttempt, hydrateAppearance, hydrateI18n])

  useEffect(() => {
    const preview = () => {
      if (!workspaceReady) return
      previewOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setPreviewSplash(true)
    }
    window.addEventListener('enest:preview-splash', preview)
    return () => window.removeEventListener('enest:preview-splash', preview)
  }, [workspaceReady])

  useEffect(() => {
    if (bootRef.current) bootRef.current.inert = previewSplash
    if (!previewSplash) {
      previewOpenerRef.current?.focus()
      previewOpenerRef.current = null
    }
  }, [previewSplash])

  // 开屏期间并行准备原生首页；宿主收到新代次的路由 ACK 后才允许交接。
  useEffect(() => {
    if (quick || startupStatus !== 'ready') return
    let cancelled = false
    void (async () => {
      try {
        void hydrateSessionTabs(sessionPluginIdsRef.current).catch(() => undefined)
        await shellApi.navigateWorkspace?.({ page: 'catalog' })
        if (cancelled) return
        markStartupPhase('workspace-prepared')
        useShellStore.getState().applyView('home')
        setWorkspacePrepared(true)
      } catch {
        if (!cancelled) {
          setStartupError('首页暂时无法打开，请重试。')
          setStartupStatus('error')
        }
      }
    })()
    return () => { cancelled = true }
  }, [quick, startupStatus, hydrateSessionTabs])

  if (quick) return <Suspense fallback={<div role="status">{t('common.loading')}</div>}><QuickLauncherApp /></Suspense>

  return (
    <>
      {startupSplashVisible
        ? <Splash ready={workspacePrepared} prepareExit={prepareSplashExit} onDone={() => setSplashPlayed(true)} />
        : !workspaceReady && <AppBackground />}
      {startupStatus === 'error' && <section className="home-recovery" aria-label="启动恢复" role="alert">
        <span className="home-recovery-mark" aria-hidden="true">eNest</span>
        <h1>暂时无法启动首页</h1>
        <p>{startupError}</p>
        <div className="home-recovery-actions"><Button onClick={() => setBootAttempt(attempt => attempt + 1)}>重新加载</Button></div>
      </section>}
      {workspaceReady && previewSplash && <Splash preview onDone={() => setPreviewSplash(false)} />}
      <div ref={bootRef} className={`app-boot${workspaceReady ? ' ready' : ''}`} aria-hidden={!workspaceReady || previewSplash}>
        {workspaceReady && <ShellLayout onSettingsPainted={revealSettings} onSettingsExited={revealHome} />}
      </div>
      <NotificationHost />
    </>
  )
}
