/**
 * 经典标签栏呈现固定首页和宿主受控插件标签；激活、关闭和跨窗拖放均走宿主操作。
 * 惰性标签显示加载提示，崩溃标签显示标记与重试入口；显隐和透明度由标题栏外层统一处理。
 */
import { memo, useEffect, useMemo, useRef } from 'react'
import gsap from 'gsap'
import { useShellStore, type ShellTab } from '@renderer/stores/shellStore'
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
      if (target.closest('.close, [aria-busy="true"]')) return null
      const element = target.closest<HTMLElement>('[data-plugin-id]')
      return element?.dataset.pluginId ? { element, pluginId: element.dataset.pluginId } : null
    })
    const target = bindPluginDropTarget(root, {
      kind: 'shell', scroller,
      createPreview: createTabDropPreview
    })
    return () => { source(); target.dispose() }
  }, [])

  // 批量登记和会话恢复直接呈现整排，避免逐项遍历标签并同时触发布局动画。
  useEffect(() => {
    const added = tabs.filter(item => !previousIds.current.has(item.id))
    previousIds.current = new Set(tabs.map(tab => tab.id))
    if (added.length !== 1) return
    const node = Array.from(stripRef.current?.querySelectorAll<HTMLElement>('[data-tab]') ?? [])
      .find(item => item.dataset.tab === added[0].id)
    const ctx = gsap.context(() => { animateTabIn(node ?? null) }, stripRef)
    return () => ctx.revert()
  }, [tabs])

  return (
    <div className="tab-strip" ref={stripRef}>
      <div className="tab-strip-scroll" role="tablist" aria-label="工作区标签" {...navigation}>
        <button className={`home-tab${homeActive ? ' active' : ''}`} type="button" title="首页" role="tab" aria-selected={homeActive} onClick={() => void chrome.dispatch({ type: 'home' })}>
          <HouseIcon size={13} strokeWidth={1.7} />
          首页
        </button>
        {tabs.map(tab => (
          <TabButton key={tab.id} tab={tab} active={tab.id === activeTabId && view === 'plugin'} chrome={chrome} />
        ))}
      </div>
      <div className="titlebar-drag-fill" aria-hidden="true" />
    </div>
  )
}

/** 相邻两次快照保留未变标签的对象，切换只更新原选中项和新选中项。 */
const TabButton = memo(function TabButton({ tab, active, chrome }: {
  tab: ShellTab
  active: boolean
  chrome: ReturnType<typeof createDefaultChromeApi>
}) {
  // 崩溃态附加样式；惰性会话占位与普通 Tab 视觉一致，只靠 title 提示点击加载。
  const stateClass = tab.crashed ? ' crashed' : ''
  const busy = tab.status === 'queued' || tab.status === 'loading'
  let hint = tab.title
  if (tab.status === 'queued') hint += ' · 排队中，点击优先启动'
  else if (tab.status === 'loading') hint += ' · 启动中'
  else if (tab.lazy) hint += ' · 点击加载'
  else if (tab.crashed) hint += ' · 已崩溃，点击重试'
  return (
    <button
      type="button"
      data-tab={tab.id}
      role="tab"
      aria-selected={active}
      data-plugin-id={tab.pluginId}
      aria-busy={busy}
      onAuxClick={event => { if (event.button === 1) void chrome.dispatch({ type: 'close', tabId: tab.id }) }}
      title={hint}
      className={`tab${active ? ' active' : ''}${stateClass}`}
      onClick={() => void chrome.dispatch({ type: 'activate', tabId: tab.id })}
    >
      {tab.crashed ? (
        <span className="crash-dot" aria-hidden="true" />
      ) : (
        <PluginIcon
          className={busy ? 'ico enest-launching' : 'ico'}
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
})
