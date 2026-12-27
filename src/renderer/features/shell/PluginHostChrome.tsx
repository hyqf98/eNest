/**
 * 插件宿主栏展示插件名、启动占位及错误恢复；实际正文在主进程的 WebContentsView 中。
 * manifest.ui.chrome 支持 default（48px）、minimal（28px）和 none（全幅）。
 * Orb 模式下插件内容全宽，左侧圆轨用独立原生视图置顶；惰性标签和崩溃状态仍由壳反馈。
 */
import { useShellStore } from '@renderer/stores/shellStore'
import type { PluginChromeMode } from '@shared/types/plugin/presentation'

export function PluginHostChrome() {
  const tabs = useShellStore((s) => s.tabs)
  const activeTabId = useShellStore((s) => s.activeTabId)
  const plugins = useShellStore((s) => s.plugins)
  const pluginReady = useShellStore((s) => s.pluginReady)
  const pluginError = useShellStore((s) => s.pluginError)
  const activateTab = useShellStore((s) => s.activateTab)

  const tab = tabs.find((t) => t.id === activeTabId)
  if (!tab) return null

  const plugin = plugins.find((p) => p.id === tab.pluginId)
  // manifest.ui.chrome：default | minimal | none（缺省 default）
  const chrome: PluginChromeMode = plugin?.ui?.chrome ?? 'default'
  const showBar = chrome !== 'none'
  const barClass = chrome === 'minimal' ? 'plugin-bar plugin-bar-minimal' : 'plugin-bar'

  // 惰性恢复的占位 Tab（未孵化渲染进程）：此处仅占位说明，点击 Tab 条即加载
  if (tab.lazy) {
    return (
      <div className="plugin-view">
        {showBar && (
          <div className={barClass}>
            <div className="left">
              <span className="live-dot" style={{ background: tab.color }} />
              <span className="name">{tab.title}</span>
            </div>
          </div>
        )}
        <div className="plugin-body">
          <div className="isolate-panel">
            <h2>{tab.title}</h2>
            <button
              className="btn btn-primary btn-sm"
              type="button"
              onClick={() => void activateTab(tab.id)}
            >
              立即加载
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="plugin-view">
      {showBar && (
        <div className={barClass}>
          <div className="left">
            <span className={`live-dot${tab.crashed ? ' crashed' : ''}`} style={{ background: tab.color }} />
            <span className="name">{tab.title}</span>
          </div>
        </div>
      )}
      {!pluginReady && !pluginError && (
        <div className="plugin-body plugin-launch-body">
          <div className="plugin-launch-state" role="status" aria-live="polite">
            <span className="plugin-launch-mark" aria-hidden="true">
              <i /><i /><i />
            </span>
            <strong className="plugin-launch-title">{tab.title}</strong>
            <span className="plugin-launch-caption">正在载入插件</span>
          </div>
        </div>
      )}
      {pluginError && (
        <div className="plugin-body">
          <div className="isolate-panel">
            <h2>{tab.crashed ? '插件已崩溃' : '插件出错'}</h2>
            <p>{pluginError}</p>
            {tab.crashed && (
              <button
                className="btn btn-primary btn-sm"
                type="button"
                onClick={() => void activateTab(tab.id)}
              >
                重试启动
              </button>
            )}
          </div>
        </div>
      )}
      {pluginReady && !pluginError && (
        <div className="plugin-host-spacer" data-background={plugin?.ui?.background} aria-hidden="true" />
      )}
    </div>
  )
}
