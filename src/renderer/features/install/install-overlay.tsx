// 透明原生安装层订阅任务与停留状态；业务插件在原生视图内也能被独立提示覆盖。
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { InstallSurfaceState } from '@shared/types/install'
import { InstallDropOverlay } from './InstallDropOverlay'
import { InstallProgressList } from './InstallProgressPanel'
import { applyAppearanceToDom } from '@renderer/services/appearanceDom'
import '@renderer/styles/tokens.css'
import './install.css'
import '@renderer/styles/appearance.css'

declare global {
  interface Window {
    enestInstallNative?: boolean
    enestInstall?: { ready: () => void; dismiss: (id: string) => void; onState: (callback: (state: InstallSurfaceState) => void) => () => void }
  }
}
function InstallSurface() {
  const [state, setState] = useState<InstallSurfaceState | null>(null)
  useEffect(() => {
    const off = window.enestInstall?.onState(next => {
      const root = document.documentElement
      root.dataset.theme = next.theme
      root.dataset.anim = next.animation
      for (const [key, value] of Object.entries(next.tokens)) root.style.setProperty(key, value)
      if (next.appearance) applyAppearanceToDom(next.appearance)
      root.className = `native-install${next.dragging ? ' is-dragging' : ''}`
      setState(next)
    })
    window.enestInstall?.ready()
    return off
  }, [])
  return <><InstallDropOverlay visible={state?.dragging ?? false} />
    {!state?.dragging && <InstallProgressList jobs={state?.jobs ?? []} onDismiss={id => window.enestInstall?.dismiss(id)} />}</>
}
createRoot(document.getElementById('root')!).render(<InstallSurface />)
