// 透明原生安装层订阅任务与停留状态；业务插件在原生视图内也能被独立提示覆盖。
import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { InstallSurfaceState } from '@shared/types/install'
import { InstallDropOverlay } from './InstallDropOverlay'
import { InstallProgressList, type InstallText } from './InstallProgressPanel'
import { applyAppearanceToDom } from '@renderer/services/appearanceDom'
import '@renderer/styles/tokens.css'
import '@renderer/styles/loading.css'
import './install.css'
import '@renderer/styles/appearance.css'

declare global {
  interface Window {
    enestInstallNative?: boolean
    enestInstall?: {
      ready: (presentationId?: number) => void
      measure: (presentationId: number, height: number) => void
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
const container = document.getElementById('root')!
const VISIBLE_JOB_LIMIT = 4
document.documentElement.classList.add('native-install')

function InstallSurface() {
  const [state, setState] = useState<InstallSurfaceState | null>(null)
  useEffect(() => {
    const off = window.enestInstall?.onState(next => {
      const root = document.documentElement
      root.lang = next.locale
      if (next.appearance) applyAppearanceToDom(next.appearance)
      else {
        root.dataset.theme = next.theme
        root.dataset.anim = next.animation
        for (const [key, value] of Object.entries(next.tokens)) root.style.setProperty(key, value)
      }
      root.classList.toggle('is-dragging', next.dragging)
      root.classList.toggle('is-closing', next.presentation.closing)
      container.inert = next.presentation.closing
      setState(next)
    })
    window.enestInstall?.ready()
    return off
  }, [])
  const presentationId = state?.presentation.id
  const closing = state?.presentation.closing
  const dragging = state?.dragging
  const visibleJobIds = JSON.stringify(state?.jobs.slice(0, VISIBLE_JOB_LIMIT).map(job => job.id))
  useLayoutEffect(() => {
    if (presentationId === undefined || dragging || closing) return
    const panel = container.querySelector<HTMLElement>('.install-panel')
    const heading = panel?.querySelector<HTMLElement>('.install-panel-heading')
    const jobs = panel?.querySelector<HTMLElement>('.install-panel-jobs')
    if (!panel || !heading || !jobs) return
    let previousHeight = 0
    const measure = () => {
      const firstOverflow = jobs.children.item(VISIBLE_JOB_LIMIT) as HTMLElement | null
      const bodyHeight = firstOverflow?.offsetTop ?? jobs.scrollHeight + 1
      const frameHeight = panel.offsetTop * 2 + panel.offsetHeight - jobs.clientHeight
      const height = frameHeight + bodyHeight
      if (height === previousHeight) return
      previousHeight = height
      window.enestInstall?.measure(presentationId, height)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(heading)
    for (const child of Array.from(jobs.children).slice(0, VISIBLE_JOB_LIMIT)) observer.observe(child)
    measure()
    return () => observer.disconnect()
  }, [presentationId, dragging, closing, visibleJobIds])
  useLayoutEffect(() => {
    if (presentationId === undefined) return
    let pending = true
    const acknowledge = () => {
      if (!pending) return
      pending = false
      window.enestInstall?.ready(presentationId)
    }
    if (closing) {
      const exit = container.querySelector('.install-panel')?.getAnimations().find(animation =>
        animation instanceof CSSTransition && animation.transitionProperty === 'opacity')
      if (exit) void exit.finished.then(acknowledge, acknowledge)
      else acknowledge()
      return () => { pending = false }
    }
    // Windows 复用透明视图时先提交当前配色和内容，避免露出旧帧；隐藏视图可能暂停帧回调。
    const fallback = setTimeout(acknowledge, 60)
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(acknowledge) })
    return () => { pending = false; clearTimeout(fallback); cancelAnimationFrame(frame) }
  }, [presentationId, closing])
  // 浮层是独立文档，不接词典 store：语言由宿主随状态下发。
  const english = state?.locale === 'en-US'
  const text: InstallText = useCallback((zh: string, en: string) => english ? en : zh, [english])
  if (!state) return null
  return <><InstallDropOverlay visible={state.dragging} />
    {!state.dragging && <InstallProgressList jobs={state.jobs} text={text} onDismiss={id => window.enestInstall?.dismiss(id)}
      onCancel={id => window.enestInstall?.cancel(id)} onClear={() => window.enestInstall?.clear()} onHide={() => window.enestInstall?.hide()} />}</>
}
createRoot(container).render(<InstallSurface />)
