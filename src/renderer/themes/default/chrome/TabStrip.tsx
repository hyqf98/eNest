/**
 * 经典标签栏呈现固定首页和宿主受控插件标签；激活、关闭和跨窗拖放均走宿主操作。
 * 惰性标签显示加载提示，崩溃标签显示标记与重试入口；显隐和透明度由标题栏外层统一处理。
 */
import { useEffect, useMemo, useRef } from 'react'
import gsap from 'gsap'
import { useShellStore } from '@renderer/stores/shellStore'
import { animateTabIn } from '@renderer/themes/default/motion/workspaceMotion'
import { HouseIcon, RotateCwIcon, XIcon } from '@renderer/components/icons'
import { PluginIcon } from '@renderer/components/PluginIcon'
import { PLUGIN_ICON_DISPLAY_TAB } from '@shared/plugin/marketPresentation'
import { bindPluginDragSource, bindPluginDropTarget } from '@renderer/features/plugin-window/pluginWindowDrag'
import { createDefaultChromeApi } from './api'
import { createTabDropPreview } from './tabDropPreview'
import { useTabStripNavigation } from './useTabStripNavigation'
import '@renderer/features/plugin-window/plugin-window-drag.css'
import './classicTabs.css'

export function TabStrip() {
  const view = useShellStore((s) => s.view)
  const tabs = useShellStore((s) => s.tabs)
  const activeTabId = useShellStore((s) => s.activeTabId)
  const goHome = useShellStore((s) => s.goHome)
  const activateTab = useShellStore((s) => s.activateTab)
  const closeTab = useShellStore((s) => s.closeTab)
  const chrome = useMemo(() => createDefaultChromeApi('classic', { home: goHome, activate: activateTab, close: closeTab }), [goHome, activateTab, closeTab])
  const previousIds = useRef(new Set<string>())
  const stripRef = useRef<HTMLDivElement>(null)

  // 首页高亮：仅 market；设置/开发者打开时不高亮首页
  const homeActive = view === 'home'
  const navigation = useTabStripNavigation(homeActive ? null : activeTabId, tabs.length,
    tabId => void chrome.dispatch({ type: 'close', tabId }))

  useEffect(() => {
    const root = stripRef.current
    const scroller = root?.querySelector<HTMLElement>('.tab-strip-scroll')
    if (!root || !scroller) return
    const source = bindPluginDragSource(root, target => {
      if (target.closest('.close')) return null
      const element = target.closest<HTMLElement>('[data-plugin-id]')
      return element?.dataset.pluginId ? { element, pluginId: element.dataset.pluginId } : null
    })
    const target = bindPluginDropTarget(root, {
      kind: 'shell', scroller,
      createPreview: createTabDropPreview
    })
    return () => { source(); target.dispose() }
  }, [])

  // 仅在 tabs 增加时对新 Tab 播放入场动画，避免重渲染/关闭时误触发
  useEffect(() => {
    const ctx = gsap.context(() => {
      for (const tab of tabs.filter(item => !previousIds.current.has(item.id))) {
        const node = Array.from(stripRef.current?.querySelectorAll<HTMLElement>('[data-tab]') ?? [])
          .find((item) => item.dataset.tab === tab.id)
        animateTabIn(node ?? null)
      }
    }, stripRef)
    previousIds.current = new Set(tabs.map(tab => tab.id))
    return () => ctx.revert()
  }, [tabs])

  return (
    <div className="tab-strip" ref={stripRef}>
      <div className="tab-strip-scroll" role="tablist" aria-label="工作区标签" {...navigation}>
        <button className={`home-tab${homeActive ? ' active' : ''}`} type="button" title="首页" role="tab" aria-selected={homeActive} onClick={() => void chrome.dispatch({ type: 'home' })}>
          <HouseIcon size={13} strokeWidth={1.7} />
          首页
        </button>
        {tabs.map((tab) => {
          const active = tab.id === activeTabId && view === 'plugin'
          // 崩溃态附加样式；惰性会话占位与普通 Tab 视觉一致，只靠 title 提示点击加载。
          const stateClass = tab.crashed ? ' crashed' : ''
          const hint = tab.lazy
            ? `${tab.title} — 点击加载（上次会话，未启动）`
            : tab.crashed
              ? `${tab.title} — 已崩溃，点击重试`
              : tab.title
          return (
            <button
              key={tab.id}
              type="button"
              data-tab={tab.id}
              role="tab"
              aria-selected={active}
              data-plugin-id={tab.pluginId}
              onAuxClick={event => { if (event.button === 1) void chrome.dispatch({ type: 'close', tabId: tab.id }) }}
              title={hint}
              className={`tab${active ? ' active' : ''}${stateClass}`}
              onClick={() => void chrome.dispatch({ type: 'activate', tabId: tab.id })}
            >
              {tab.crashed ? (
                <span className="crash-dot" aria-hidden="true" />
              ) : (
                <PluginIcon
                  className="ico"
                  src={tab.icon ?? undefined}
                  glyph={tab.glyph}
                  slot="tab"
                  size={PLUGIN_ICON_DISPLAY_TAB}
                  style={{ background: tab.color }}
                />
              )}
              <span>{tab.title}</span>
              {tab.badge && <span className="tab-badge" aria-label={`角标 ${tab.badge}`}>{tab.badge}</span>}
              {tab.crashed && (
                <span className="retry" aria-hidden="true">
                  <RotateCwIcon size={10} strokeWidth={2.2} />
                </span>
              )}
              <span
                className="close"
                title={`关闭 ${tab.title}`}
                onClick={(e) => {
                  e.stopPropagation()
                  void chrome.dispatch({ type: 'close', tabId: tab.id })
                }}
              >
                <XIcon size={12} />
              </span>
            </button>
          )
        })}
      </div>
      <div className="titlebar-drag-fill" aria-hidden="true" />
    </div>
  )
}
