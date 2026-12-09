/** 主窗启动以外观加载、首页 ready 和路由 ACK、开屏结束为交接门禁；各自完成不能提前显示主界面。 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ShellLayout } from './ShellLayout'
import { NotificationHost } from '@renderer/features/notification/NotificationHost'
import { Splash } from './Splash'
import { AppBackground } from './AppBackground'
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
  const hydrateSessionTabs = useShellStore((s) => s.hydrateSessionTabs)
  const [splashDone, setSplashDone] = useState(shouldSkipSplash)
  const [previewSplash, setPreviewSplash] = useState(false)
  const [startupStatus, setStartupStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [startupError, setStartupError] = useState<string>()
  const [workspacePrepared, setWorkspacePrepared] = useState(false)
  const [bootAttempt, setBootAttempt] = useState(0)
  const bootRef = useRef<HTMLDivElement>(null)
  const previewOpenerRef = useRef<HTMLElement | null>(null)
  const settingsReadRef = useRef<ReturnType<typeof shellApi.getSettings> | null>(null)
  const sessionPluginIdsRef = useRef<string[]>([])
  const quick = isQuickSurface()
  const view = useShellStore((s) => s.view)
  const workspaceReady = startupStatus === 'ready' && workspacePrepared && splashDone
  const startupSplashVisible = !quick && startupStatus !== 'error' && hydrated && !splashDone
  useDuplicatePluginNotice(!quick && workspaceReady)

  useLayoutEffect(() => {
    if (quick || !hydrated) return
    markStartupPhase('appearance-hydrated')
    if (startupSplashVisible) markStartupPhase('splash-mounted')
  }, [quick, hydrated, startupSplashVisible])

  // 开屏真正挂上之后才回报宿主显示窗口。
  // 必须等 hydrated：未水合时 Splash 渲染的是 splash--pending 占位（纯底色），
  // 那时显示窗口就是一块白屏。startupSplashVisible 为 true 才代表开屏已按主题画好。
  const firstPaintReported = useRef(false)
  useEffect(() => {
    if (quick || !startupSplashVisible || firstPaintReported.current) return
    firstPaintReported.current = true
    shellApi.reportFirstPaint?.()
  }, [quick, startupSplashVisible])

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
    // 首页是盖在主壳之上的原生视图。交接必须「首页先显示、开屏后撤」：
    // 若等开屏淡出结束（splashDone）才让首页显示，淡出那 0.24s 背后没有任何内容，
    // 露出的就是窗口底色——实测表现为从开屏切到首页时闪一下白。
    // 因此只要首页准备完成（路由已 ACK、页面已画）就让它显示，由它直接盖住开屏。
    if (quick || (workspacePrepared && !previewSplash && view === 'settings' && builtinHome)) return
    void shellApi.setHomeVisible?.(workspacePrepared && !previewSplash && view === 'home')
      .catch(() => undefined)
    if (!workspaceReady) void shellApi.hidePlugins?.().catch(() => undefined)
  }, [quick, workspacePrepared, workspaceReady, previewSplash, view, builtinHome])

  const revealSettings = useCallback(async () => {
    if (useShellStore.getState().view === 'settings') await shellApi.setHomeVisible?.(false).catch(() => undefined)
  }, [])

  useEffect(() => {
    let cancelled = false
    initMotion()
    if (!quick) { setStartupStatus('loading'); setStartupError(undefined); setWorkspacePrepared(false) }
    void (async () => {
      try {
        if (!quick && !settingsReadRef.current) {
          settingsReadRef.current = shellApi.getSettings().finally(() => { settingsReadRef.current = null })
        }
        const [, settings] = await Promise.all([hydrateAppearance(), settingsReadRef.current])
        void hydrateI18n().catch(() => undefined)
        if (cancelled || quick || !settings) return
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
        await shellApi.hidePlugins?.()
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
        ? <Splash ready={workspacePrepared} onDone={() => { markStartupPhase('splash-done'); setSplashDone(true) }} />
        : !workspaceReady && <AppBackground />}
      {startupStatus === 'error' && <section className="home-recovery" aria-label="启动恢复" role="alert">
        <span className="home-recovery-mark" aria-hidden="true">eNest</span>
        <h1>暂时无法启动首页</h1>
        <p>{startupError}</p>
        <div className="home-recovery-actions"><Button onClick={() => setBootAttempt(attempt => attempt + 1)}>重新加载</Button></div>
      </section>}
      {workspaceReady && previewSplash && <Splash preview onDone={() => setPreviewSplash(false)} />}
      <div ref={bootRef} className={`app-boot${workspaceReady ? ' ready' : ''}`} aria-hidden={!workspaceReady || previewSplash}>
        {workspaceReady && <ShellLayout onSettingsPainted={revealSettings} />}
      </div>
      <NotificationHost />
    </>
  )
}
