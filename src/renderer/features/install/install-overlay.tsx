// 透明原生安装层订阅任务与停留状态；业务插件在原生视图内也能被独立提示覆盖。
import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { InstallSurfaceState } from '@shared/types/install'
import { InstallDropOverlay } from './InstallDropOverlay'
import { InstallProgressList, type InstallText } from './InstallProgressPanel'
import { applyAppearanceToDom } from '@renderer/services/appearanceDom'
import '@renderer/styles/tokens.css'
import './install.css'
import '@renderer/styles/appearance.css'

declare global {
  interface Window {
    enestInstallNative?: boolean
    enestInstall?: {
      ready: () => void
      dismiss: (id: string) => void
      cancel: (id: string) => void
      /** 浮层在展开与收起之间切换原生视图的尺寸；收起后只剩一个圆钮。 */
      collapse: (collapsed: boolean) => void
      onState: (callback: (state: InstallSurfaceState) => void) => () => void
    }
  }
}
function InstallSurface() {
  const [state, setState] = useState<InstallSurfaceState | null>(null)
  // 收起只在当前这批任务期间保持：任务全部结束后复位，下次安装仍以完整面板出现。
  const [collapsed, setCollapsed] = useState(false)
  const hasJobs = Boolean(state?.jobs.length)
  const prevHasJobs = useRef(hasJobs)
  useEffect(() => {
    // 从「有任务」变成「没有任务」：这批安装已结束，收起状态随之作废。
    if (prevHasJobs.current && !hasJobs) setCollapsed(false)
    prevHasJobs.current = hasJobs
  }, [hasJobs])
  useEffect(() => { window.enestInstall?.collapse(collapsed) }, [collapsed])
  useEffect(() => {
    const off = window.enestInstall?.onState(next => {
      const root = document.documentElement
      root.dataset.theme = next.theme
      root.dataset.anim = next.animation
      root.lang = next.locale
      for (const [key, value] of Object.entries(next.tokens)) root.style.setProperty(key, value)
      // 外观参数（字体缩放、控件圆角等）与主题变量一并应用，浮层字号才跟随用户设置。
      if (next.appearance) applyAppearanceToDom(next.appearance)
      root.className = `native-install${next.dragging ? ' is-dragging' : ''}`
      setState(next)
    })
    window.enestInstall?.ready()
    return off
  }, [])
  // 浮层是独立文档，不接词典 store：语言由宿主随状态下发。
  const english = state?.locale === 'en-US'
  const text: InstallText = useCallback((zh: string, en: string) => english ? en : zh, [english])
  return <><InstallDropOverlay visible={state?.dragging ?? false} />
    {!state?.dragging && <InstallProgressList jobs={state?.jobs ?? []} text={text} onDismiss={id => window.enestInstall?.dismiss(id)}
      onCancel={id => window.enestInstall?.cancel(id)} collapsed={collapsed} onToggle={() => setCollapsed(value => !value)} />}</>
}
createRoot(document.getElementById('root')!).render(<InstallSurface />)
