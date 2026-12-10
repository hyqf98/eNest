// 透明原生安装层订阅任务与停留状态；业务插件在原生视图内也能被独立提示覆盖。
import { useCallback, useEffect, useState } from 'react'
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
      /** 关闭面板：只隐藏原生视图，任务与安装历史留在主进程。 */
      hide: () => void
      /** 清除已结束的安装历史；进行中的任务不受影响。 */
      clear: () => void
      onState: (callback: (state: InstallSurfaceState) => void) => () => void
    }
  }
}
function InstallSurface() {
  const [state, setState] = useState<InstallSurfaceState | null>(null)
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
      onCancel={id => window.enestInstall?.cancel(id)} onClear={() => window.enestInstall?.clear()} onHide={() => window.enestInstall?.hide()} />}</>
}
createRoot(document.getElementById('root')!).render(<InstallSurface />)
