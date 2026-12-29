// 按宿主快照展示内置或隔离主题；不可委托的原生拖柄和文件检索入口保留在可信表面。
import { lazy, Suspense, type CSSProperties, type RefObject } from 'react'
import { QUICK_BAR_AREA_H, QUICK_CORNER_RADIUS } from '@shared/quick/geometry'
import type { QuickThemeAction, QuickThemeActionResult, QuickThemeConfig, QuickThemeSnapshot } from '@shared/types/quickTheme'
import { shellApi } from '@renderer/services/shellApi'
import { useI18nStore } from '@renderer/i18n/locale'
import { DefaultQuickSurface, type DefaultQuickSurfaceHandle } from '@renderer/themes/default/quick/DefaultQuickSurface'
import type { DefaultQuickStateClient } from '@renderer/themes/default/quick/usageState'
import { QuickThemeSurface, type QuickThemeSurfaceHandle } from './QuickThemeSurface'

const QuickFileSearch = lazy(() => import('@renderer/themes/default/quick/QuickFileSearch').then(module => ({ default: module.QuickFileSearch })))

interface QuickLauncherViewProps {
  root: RefObject<HTMLDivElement>
  nativeBar: RefObject<HTMLDivElement>
  defaultView: RefObject<DefaultQuickSurfaceHandle>
  remoteView: RefObject<QuickThemeSurfaceHandle>
  snapshot: QuickThemeSnapshot
  gripIcon: string | undefined
  visible: boolean
  theme: QuickThemeConfig | null
  themeReady: boolean
  customSearch: boolean
  catalogPending: boolean
  fileInput: string | null
  fileSurface: string | null
  retryRevision: number
  privateState: DefaultQuickStateClient
  action: (request: QuickThemeAction, trusted?: boolean) => Promise<QuickThemeActionResult>
  onDetach: () => Promise<QuickThemeActionResult>
  onReady: (ready: boolean) => void
  onFailure: () => void
  onBackFromFiles: () => void
}

export function QuickLauncherView({ root, nativeBar, defaultView, remoteView, snapshot, gripIcon, visible,
  theme, themeReady, customSearch, catalogPending, fileInput, fileSurface, retryRevision, privateState, action,
  onDetach, onReady, onFailure, onBackFromFiles }: QuickLauncherViewProps) {
  const english = useI18nStore(state => state.locale === 'en-US')
  return <div ref={root} className="quick-host" data-mode={snapshot.plugin ? 'plugin' : 'list'} data-suspended={!visible || undefined}
    style={{ '--quick-bar-h': `${QUICK_BAR_AREA_H}px`, '--quick-radius': `${QUICK_CORNER_RADIUS}px` } as CSSProperties}>
    <div className="quick-default-provider" hidden={themeReady || fileSurface !== null}>
      <DefaultQuickSurface ref={defaultView} snapshot={snapshot} gripIcon={gripIcon} active={visible && !themeReady && fileSurface === null} searchActive={visible && fileSurface === null && (!themeReady || !customSearch)} catalogPending={catalogPending} fileInput={fileInput} fileSearch={shellApi.searchFiles}
        retryRevision={retryRevision} privateState={privateState} onAction={request => action(request, true)} />
    </div>
    {theme && <div hidden={fileSurface !== null}><QuickThemeSurface key={theme.key} ref={remoteView} config={theme} snapshot={snapshot} gripIcon={gripIcon} onDetach={onDetach}
      onAction={request => action(request)} onReady={onReady} onFailure={onFailure} /></div>}
    {fileSurface !== null && !snapshot.plugin && (
      <Suspense fallback={<div className="pk-loading-state is-overlay" role="status">{english ? 'Loading…' : '正在加载…'}</div>}>
        <QuickFileSearch initial={fileSurface} search={shellApi.searchFiles} resize={shellApi.quickResize}
          hide={() => shellApi.quickHide?.()} back={onBackFromFiles} />
      </Suspense>
    )}
    <div ref={nativeBar} className="quick-host-native-bar" aria-hidden />
  </div>
}
