/** 开发者卡片的浏览器夹具：复刻 DevConsoleSection 的卡头（标题 + 说明 + 搜索图标 + ＋）与下方直接跟随的插件列表。 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
// 与主窗入口（features/shell/main.tsx）相同的顺序：令牌在最前，否则 --surface 等变量全部解析为空。
import '@renderer/styles/tokens.css'
import '@renderer/styles/base.css'
import '@renderer/styles/app.css'
import '@renderer/themes/default/settings/settings.css'
import '@renderer/themes/default/settings/developerConsole.css'
import '@renderer/styles/appearance.css'
import { ExpandSearch } from '@renderer/components/ui/ExpandSearch'
import { IconButton } from '@renderer/components/ui/IconButton'
import { PluginIcon } from '@renderer/components/PluginIcon'
import { ExternalLinkIcon, PlusIcon, StopIcon, Trash2Icon } from '@renderer/components/icons'

const plugins = [
  { id: 'com.example.screen-assistant', name: '屏幕助手', path: 'D:/dev/eNest_plugin/plugins/screen-assistant' },
  { id: 'com.example.pic-bed', name: '图床管理', path: 'D:/dev/eNest_plugin/plugins/pic-bed' },
  { id: 'com.example.memes', name: '表情包', path: 'D:/dev/eNest_plugin/plugins/memes' },
]

/** 类名与结构复刻 DevConsoleSection：卡头，下面直接是插件列表（没有小节标题与分割线）。 */
export function DevCard({ query, onQuery }: { query: string; onQuery: (value: string) => void }) {
  const needle = query.trim().toLowerCase()
  return (
    <div className="s-card dev-card" id="dev-card">
      <div className="dev-card-head" id="dev-head">
        <div>
          <h2 id="dev-title">开发者</h2>
          <p className="hint">加载本地插件目录，按插件 package.json 声明拉起开发服务热更新</p>
        </div>
        <div className="dev-card-head-actions" id="dev-actions">
          <ExpandSearch value={query} onChange={onQuery} width={220} label="搜索插件名称、ID 或路径…" clearLabel="清空搜索" />
          <IconButton side="left" label="加载插件" icon={<PlusIcon />} />
        </div>
      </div>
      <div className="dev-plugin-list" id="dev-list" data-scrollbar="auto-hide">
        {plugins.filter(plugin => !needle || [plugin.name, plugin.id, plugin.path].some(part => part.toLowerCase().includes(needle))).map(plugin => (
          <div className="dev-plugin-item" key={plugin.id} id={`item-${plugin.id.split('.').at(-1)}`}>
            <PluginIcon glyph={Array.from(plugin.name)[0]} size={40} />
            <span className="dev-plugin-meta">
              <span className="dev-plugin-name">{plugin.name}<span className="tag">开发服务 · Vite</span></span>
              <code className="dev-plugin-path">{plugin.path} · http://localhost:5173</code>
            </span>
            <div className="dev-plugin-actions">
              <IconButton label="查看" icon={<ExternalLinkIcon />} />
              <IconButton label="停止调试" icon={<StopIcon />} />
              <IconButton tone="danger" label="移出" icon={<Trash2Icon />} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Fixture() {
  const [query, setQuery] = useState('')
  return (
    <section className="page page-settings" data-scrollbar="auto-hide">
      <div className="settings-shell">
        <DevCard query={query} onQuery={setQuery} />
      </div>
    </section>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
