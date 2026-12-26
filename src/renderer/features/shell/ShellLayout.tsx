/**
 * 编排主窗标签、宿主视图和覆盖层，DOM 高度变化时同步原生插件视图的边界。
 * Classic 使用顶部标签和左下角头像入口；Orb 用左侧圆轨承载首页、插件和设置导航。
 */
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { TitleBar } from './TitleBar'
import { AppBackground } from './AppBackground'
import { HomeRecovery } from './HomeRecovery'
import { shellApi } from '@renderer/services/shellApi'
import { PluginHostChrome } from './PluginHostChrome'
import { InstallDropHost } from '@renderer/features/install/InstallDropOverlay'
import { InstallProgressPanel } from '@renderer/features/install/InstallProgressPanel'
import { UpdateDialog } from '@renderer/features/modal/UpdateDialog'
import { TITLEBAR_HEIGHT, TITLEBAR_REVEAL_HEIGHT } from '@shared/window/chrome'
import { ConfirmDialog } from '@renderer/features/modal/ConfirmDialog'
import { useShellStore } from '@renderer/stores/shellStore'
import { useShellEvents } from '@renderer/features/shell/useShellEvents'
import { useAppearanceStore } from '@renderer/hooks/useAppearance'
import { useI18n } from '@renderer/hooks/useI18n'
import { SettingsSurfaceController } from '@renderer/features/settings/SettingsSurfaceController'
import { useSettingsExitMotion } from '@renderer/themes/default/settings/settingsMotion'
import { prepareIncomingHome } from './homeTransitionFrame'

/** 按窗口宽度写入 --shell-scale（0.85–1.1）；标题栏 36px 固定不缩放。 */
function useShellScale(): void {
  useEffect(() => {
    const root = document.documentElement
    const update = () => {
      const w = root.clientWidth || window.innerWidth
      const t = Math.min(1, Math.max(0, (w - 900) / 700))
      const scale = 0.85 + t * 0.25
      root.style.setProperty('--shell-scale', scale.toFixed(3))
    }
    update()
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update)
      ro.observe(root)
      return () => ro.disconnect()
    }
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
}

export function ShellLayout({ onSettingsPainted, onSettingsExited, onHomeRecovered }: {
  onSettingsPainted: () => Promise<void>
  onSettingsExited: (signal: AbortSignal) => Promise<void>
  onHomeRecovered: () => void
}) {
  useShellEvents()
  useShellScale()
  const { t } = useI18n()
  const requestedView = useShellStore((s) => s.view)
  const homeFailure = useShellStore(s => s.homeFailure)
  const settingsLeaving = useShellStore((s) => s.settingsLeaving && s.view === 'home')
  const view = settingsLeaving ? 'settings' : requestedView
  const stageRef = useRef<HTMLDivElement>(null)
  const settingsTransition = useAppearanceStore((s) => s.appearance.layout.settingsTransition ?? 'none')
  useSettingsExitMotion(stageRef, settingsLeaving ? 'leaving' : view === 'settings' ? 'active' : 'idle', settingsTransition, prepareIncomingHome, onSettingsExited)
  useLayoutEffect(() => {
    if (!settingsLeaving) return
    return () => {
      if (useShellStore.getState().view === 'settings') void shellApi.setHomeVisible?.(false).catch(() => undefined)
    }
  }, [settingsLeaving])
  const tabStyle = useShellStore((s) => s.tabStyle)
  const appearanceTabStyle = useAppearanceStore((s) => s.appearance.layout.tabStyle)
  const appearanceTabAutoHide = useAppearanceStore((s) => s.appearance.layout.tabAutoHide)
  const [titleBarRevealed, setTitleBarRevealed] = useState(false)
  const [chromeSyncFailed, setChromeSyncFailed] = useState(false)
  const [titlebarHeight, setTitlebarHeight] = useState(TITLEBAR_HEIGHT)
  const [nativeTitlebarReady, setNativeTitlebarReady] = useState(true)
  const nativeLayoutQueue = useRef(Promise.resolve())
  const layoutVersion = useRef(0)
  const mounted = useRef(true)
  const motionHidden = useRef(false)
  const autoHide = view !== 'home' && appearanceTabStyle !== 'orb' && appearanceTabAutoHide === true && !chromeSyncFailed
  const requested = useRef({ autoHide, revealed: titleBarRevealed })
  requested.current = { autoHide, revealed: titleBarRevealed }
  const revealed = !autoHide || (titleBarRevealed && nativeTitlebarReady)
  const collapsed = autoHide && !revealed
  const revealTitlebar = useCallback(() => {
    if (!requested.current.revealed) layoutVersion.current++
    requested.current.revealed = true
    setTitleBarRevealed(true)
  }, [])
  const collapseTitlebar = useCallback(() => {
    requested.current.revealed = false
    setTitleBarRevealed(false)
  }, [])

  useEffect(() => {
    useShellStore.getState().applyTabStyle(appearanceTabStyle === 'orb' ? 'orb' : 'classic', appearanceTabAutoHide === true)
  }, [appearanceTabStyle, appearanceTabAutoHide])

  useEffect(() => {
    if (!autoHide) setTitleBarRevealed(false)
  }, [autoHide])

  const syncTitlebarHeight = useCallback((height: number) => {
    const version = ++layoutVersion.current
    nativeLayoutQueue.current = nativeLayoutQueue.current.then(async () => {
      if (!mounted.current || version !== layoutVersion.current) return
      if (!shellApi.setPluginTopInset && height !== TITLEBAR_HEIGHT) throw new Error('Titlebar layout unavailable')
      if (height !== TITLEBAR_HEIGHT) setNativeTitlebarReady(false)
      await shellApi.setPluginTopInset?.(TITLEBAR_HEIGHT - height)
      if (mounted.current && version === layoutVersion.current) {
        setTitlebarHeight(height)
        setNativeTitlebarReady(height === TITLEBAR_HEIGHT)
      }
    }).catch(() => {
      if (mounted.current && version === layoutVersion.current) {
        setChromeSyncFailed(true)
        setTitlebarHeight(TITLEBAR_HEIGHT)
        setNativeTitlebarReady(true)
      }
    })
  }, [])

  // 先让原生视图空出标题栏，再进场；退场完成后才能把空间交还内容。
  useEffect(() => {
    if (!autoHide || titleBarRevealed) syncTitlebarHeight(TITLEBAR_HEIGHT)
    else if (motionHidden.current) syncTitlebarHeight(TITLEBAR_REVEAL_HEIGHT)
  }, [autoHide, titleBarRevealed, syncTitlebarHeight])

  const onTitlebarMotionStart = useCallback(() => { layoutVersion.current++; motionHidden.current = false }, [])
  const onTitlebarMotionComplete = useCallback((shown: boolean) => {
    motionHidden.current = !shown
    if (!shown && requested.current.autoHide && !requested.current.revealed) syncTitlebarHeight(TITLEBAR_REVEAL_HEIGHT)
  }, [syncTitlebarHeight])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      layoutVersion.current++
      void nativeLayoutQueue.current.then(() => shellApi.setPluginTopInset?.(0)).catch(() => undefined)
    }
  }, [])

  return (
    <div className={`app${tabStyle === 'orb' ? ' tab-orb' : ''}`} data-shell-view={view} data-local-home={homeFailure ? '' : undefined} data-titlebar-state={collapsed ? 'collapsed' : 'expanded'}
      style={{ '--shell-titlebar-height': `${titlebarHeight}px`, '--titlebar-reveal-height': `${TITLEBAR_REVEAL_HEIGHT}px` } as CSSProperties}>
      {!homeFailure && <AppBackground paused={view === 'home'} />}
      <div className="app-chrome">
        <TitleBar
          autoHide={autoHide}
          revealed={revealed}
          onReveal={revealTitlebar}
          onCollapse={collapseTitlebar}
          onMotionStart={onTitlebarMotionStart}
          onMotionComplete={onTitlebarMotionComplete}
        />
        <div className="stage" ref={stageRef}>
          <Suspense fallback={<div className="page" role="status" aria-busy="true"><div className="empty">{t('common.loading')}</div></div>}>
            {view === 'home' && homeFailure && <HomeRecovery failure={homeFailure} onRecovered={onHomeRecovered} />}
            {view === 'settings' && <SettingsSurfaceController onPainted={onSettingsPainted} />}
          </Suspense>
          {view === 'plugin' && <PluginHostChrome />}
        </div>
      </div>
      {/* 原生 dock / 可选圆轨在内容上方浮动，不挤占内容宽度。可见性只由 App 门禁控制。 */}
      <InstallDropHost />
      <InstallProgressPanel />
      {/* 应用更新弹框（available/downloaded 状态由设置页入口触发打开） */}
      <UpdateDialog />
      {view !== 'plugin' && <ConfirmDialog key={view} />}
    </div>
  )
}
