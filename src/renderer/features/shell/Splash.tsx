// 启动表面按有效外观选择主题内置呈现，完成信号交回 App 决定窗口交接，不自行显示首页。
import { useAppearanceStore } from '@renderer/hooks/useAppearance'
import { DefaultThemeSplash } from '@renderer/themes/default/DefaultThemeSplash'
import { PaperSplash } from '@renderer/themes/default/PaperSplash'
import type { PrepareSplashExit } from '@renderer/themes/default/motion/splashMotion'

/** Themes select host-rendered launch presets without taking over startup readiness. */
export function Splash(props: { onDone: () => void; preview?: boolean; ready?: boolean; prepareExit?: PrepareSplashExit }) {
  const appearance = useAppearanceStore(state => state.presentation)
  const hydrated = useAppearanceStore(state => state.hydrated)
  if (!hydrated) return <div className="splash splash--pending" data-ready="false" aria-hidden />
  if (appearance.splash.type === 'paper') return <PaperSplash {...props} appearance={appearance} hydrated={hydrated} />
  return <DefaultThemeSplash {...props} appearance={appearance} hydrated={hydrated} />
}
