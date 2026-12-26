// 首页独立渲染入口安装外观和窗口事件；绘制屏障用于 ready/ACK，停用时释放资源。
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { EnestWorkspaceApi } from '@shared/types/home'
import type { HomeFailureStage } from '@shared/types/homeSurface'
import { SurfaceErrorBoundary } from '@renderer/components/SurfaceErrorBoundary'
import type { SearchFiles } from '@shared/types/fileSearch'
import { useI18nStore } from '@renderer/i18n'
import { applyAppearanceToDom, releaseAppearanceResources } from '@renderer/services/appearanceDom'
import { installScrollActivity } from '@renderer/services/scrollActivity'
import { DefaultWorkspace } from '@renderer/themes/default/workspace/DefaultWorkspace'
import { alignScenery, visibleScenery, warmScenery } from '@renderer/themes/default/scenery/sceneryLayer'
import { createDefaultWorkspaceController, type DefaultWorkspaceController, type DefaultWorkspaceState } from '@renderer/themes/default/workspace/WorkspaceController'
import '@renderer/styles/tokens.css'
import '@renderer/styles/base.css'
import './workspaceStyles.css'
import './detail.css'
import './market.css'
import '@renderer/styles/appearance.css'
import '@renderer/styles/appleVisualRefresh.css'

const container = document.getElementById('home-root')
if (!container) throw new Error('#home-root not found')
const root = document.documentElement
root.dataset.surface = 'workspace'
// 首页视图独立文档：同样需要"只在滚动时出现"的滚动条信号。
installScrollActivity()
const bridge = (window as Window & { enestWorkspace?: EnestWorkspaceApi }).enestWorkspace
const health = (window as Window & { enestWorkspaceHealth?: { reportFailure(stage: HomeFailureStage): void } }).enestWorkspaceHealth

if (!bridge) {
  container.textContent = 'Workspace bridge is unavailable. Open eNest to use the default theme.'
} else {
  let view: ReturnType<typeof createRoot> | undefined
  let scene: string | undefined
  let prepared: Promise<void> | undefined
  let committed: DefaultWorkspaceState | undefined
  const commitWaiters = new Set<() => void>()
  const releaseWaiters = () => {
    for (const resolve of commitWaiters) resolve()
    commitWaiters.clear()
  }
  const controller: DefaultWorkspaceController = createDefaultWorkspaceController(bridge, {
    searchFiles: (window as Window & { enestWorkspaceFiles?: { searchFiles: SearchFiles } }).enestWorkspaceFiles?.searchFiles,
    afterCommit: state => {
      // 首轮外观与目录读取会等待宿主注册。此时才挂载，避免先渲染一次空目录。
      if (!view) {
        view = createRoot(container)
        view.render(createElement(SurfaceErrorBoundary, { onFailure: () => health?.reportFailure('render') },
          createElement(DefaultWorkspace, { controller, onCommit })))
      }
      return state === committed ? Promise.resolve() : new Promise<void>(resolve => commitWaiters.add(resolve))
    },
    applyAppearance: snapshot => {
      const effect = visibleScenery(snapshot.appearance.background)
      if (effect !== scene) { scene = effect; prepared = warmScenery(effect) }
      applyAppearanceToDom({ ...snapshot.appearance, resources: snapshot.resources })
      return prepared
    },
    applyConfig: config => {
      root.lang = config.locale
      useI18nStore.setState({ locale: config.locale, hydrated: true })
    },
  })
  const syncVisibility = controller.subscribe(() => {
    const state = controller.getState()
    root.dataset.homeVisible = String(state.visible)
    root.dataset.workspaceRoute = state.route.page
  })
  const syncScale = () => {
    const width = root.clientWidth || window.innerWidth
    const ratio = Math.min(1, Math.max(0, (width - 900) / 700))
    root.style.setProperty('--shell-scale', (0.85 + ratio * 0.25).toFixed(3))
  }
  syncScale()
  window.addEventListener('resize', syncScale)
  const onCommit = (state: DefaultWorkspaceState) => {
    if (state !== controller.getState()) return
    if (state.frameRequest && state.frameRequest !== committed?.frameRequest) {
      const layer = container.querySelector<HTMLElement>('.scenic-effect[data-scenery-base][data-backdrop-motion]')
      if (layer) alignScenery(layer)
    }
    committed = state
    releaseWaiters()
  }
  window.addEventListener('pagehide', () => {
    controller.dispose()
    releaseWaiters()
    syncVisibility()
    window.removeEventListener('resize', syncScale)
    view?.unmount()
    releaseAppearanceResources()
  }, { once: true })
  void controller.start().catch(error => {
    if (health) health.reportFailure(controller.getState().appearance ? 'startup' : 'appearance')
    else controller.reportError(error)
  })
}
