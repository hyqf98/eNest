// 将原生独立表面与内嵌经典标签适配到同一受限接口；不把主壳 store 引入原生导航文档。
import type { OrbRailState } from '@shared/types/ipc/orbRail'
import { DEFAULT_ANIMATION_LEVEL } from '@shared/theme/animationLevel'
import type { ThemeChromeApi, ThemeChromePart, ThemeChromeSnapshot } from '@shared/types/themeChrome'

interface LocalChromeActions {
  isCurrent?: () => boolean
  home?: () => void | Promise<void>
  settings?: () => void | Promise<void>
  activate?: (tabId: string) => void | Promise<void>
  close?: (tabId: string) => void | Promise<void>
  /** 宿主已收回名称浮层的拓宽（光标看门狗判定离开）：overlay 应同步收起浮层。 */
  captionClose?: () => void
}

/** Keep store/toast behavior in the inline shell, without importing its graph into native chrome. */
export function createDefaultChromeApi(surface: ThemeChromePart, local: LocalChromeActions = {}): ThemeChromeApi {
  if (window.enestChrome) return window.enestChrome
  const shell = window.enestBuiltinChrome ?? window.enestShell
  const assertCurrent = (): void => {
    if (local.isCurrent?.() === false) throw new Error('Chrome adapter retired')
  }
  let state: OrbRailState = {
    view: 'home', tabStyle: surface === 'rail' ? 'orb' : 'classic', activeTabId: null,
    animationLevel: DEFAULT_ANIMATION_LEVEL, theme: { mode: 'light', tokens: {} }, profile: null, tabs: []
  }
  let eventRevision = 0
  let readRevision = 0
  const snapshot = (): ThemeChromeSnapshot => ({
    version: 1, surface, view: state.view, tabStyle: state.tabStyle, activeTabId: state.activeTabId,
    animationLevel: state.animationLevel, theme: state.theme, profile: state.profile, tabs: state.tabs,
    contribEntries: (state.contribEntries ?? []).map(({ id, pluginId, title, glyph, color }) => ({ id, pluginId, title, glyph, color }))
  })
  const getSnapshot = async (): Promise<ThemeChromeSnapshot> => {
    const events = eventRevision, read = ++readRevision
    const next = await shell?.getOrbState?.()
    assertCurrent()
    // A late initial read must not replace a newer push (including its contribution targets).
    if (next && events === eventRevision && read === readRevision) state = next
    return snapshot()
  }
  return {
    getSnapshot,
    onSnapshot(listener) {
      return shell?.onOrbEvent?.(payload => {
        if (local.isCurrent?.() === false) return
        // 宿主看门狗判定光标离开轨道后发这个事件：overlay 收起浮层即可，
        // 视图宽度已由主进程还原，不需要额外往返。
        if (payload.type === 'orb-caption-close') { local.captionClose?.(); return }
        if (payload.type !== 'orb-state') return
        eventRevision++
        state = payload.state
        listener(snapshot())
      }) ?? (() => {})
    },
    async dispatch(action) {
      assertCurrent()
      switch (action.type) {
        case 'home':
          if (local.home) await local.home()
          else await shell?.goHome?.()
          return
        case 'settings':
          if (local.settings) await local.settings()
          else await shell?.setShellView?.('settings')
          return
        case 'activate':
          if (local.activate) await local.activate(action.tabId)
          else await shell?.activatePlugin?.(action.tabId)
          return
        case 'close':
          if (local.close) await local.close(action.tabId)
          else await shell?.closePlugin?.(action.tabId)
          return
        case 'expand':
          await shell?.setOrbRailExpanded?.(action.expanded)
          return
        case 'dock': {
          if (action.dock !== 'left' && action.dock !== 'right') throw new Error('Invalid orb dock side')
          await shell?.setOrbDock?.(action.dock)
          return
        }
        case 'caption': {
          if (typeof action.open !== 'boolean') throw new Error('Invalid orb caption state')
          await shell?.setOrbRailCaption?.(action.open)
          return
        }
        case 'contribution': {
          if (!shell?.activateRailContribution) throw new Error('Native rail contribution bridge unavailable')
          await shell.activateRailContribution(action.id)
          return
        }
        case 'reorder':
        case 'detach': {
          await getSnapshot()
          const tab = state.tabs.find(row => row.id === action.tabId)
          if (!tab) throw new Error('Unknown chrome tab')
          if (action.type === 'reorder' && (!Number.isSafeInteger(action.index) || action.index < 0 || action.index >= state.tabs.length)) {
            throw new Error('Invalid chrome tab index')
          }
          const windows = window.enestWindows
          if (!windows) throw new Error('Native window bridge unavailable')
          const result = await windows.command(action.type === 'detach'
            ? { action: 'detach', pluginId: tab.pluginId }
            : { action: 'dock', pluginId: tab.pluginId, target: 'shell', index: action.index })
          if (!result.ok) throw new Error(result.error ?? 'Native window command failed')
        }
      }
    },
    async ready() { /* Trusted builtin surfaces retain their existing host readiness gate. */ }
  }
}
