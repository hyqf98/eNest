/** 设置页结构的浏览器夹具：真实的标签栏、字体行与开发者卡片，量的是样式表算出来的几何与颜色。 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
// 与主窗入口（features/shell/main.tsx）相同的顺序：令牌在最前，否则 --surface 等变量全部解析为空，
// 卡片与标签栏的底色都会算成透明，量出来的不透明度没有意义。
import '@renderer/styles/tokens.css'
import '@renderer/styles/base.css'
import '@renderer/styles/app.css'
import '@renderer/themes/default/settings/settings.css'
import '@renderer/themes/default/settings/appearanceSettings.css'
import '@renderer/styles/appearance.css'
import { SettingsTabs } from '@renderer/themes/default/settings/SettingsTabs'
import { ExpandSearch } from '@renderer/components/ui/ExpandSearch'
import { Select } from '@renderer/components/ui/Select'
import { IconButton } from '@renderer/components/ui/IconButton'
import { DownloadIcon, PaletteIcon, PlusIcon, SettingsIcon } from '@renderer/components/icons'

const tabs = [
  { id: 'general', label: '通用', icon: <SettingsIcon size={14} strokeWidth={1.7} /> },
  { id: 'appearance', label: '外观', icon: <PaletteIcon size={14} strokeWidth={1.7} /> },
  { id: 'dev', label: '开发者' },
]

function Fixture() {
  const [active, setActive] = useState('general')
  // 字体下拉的选项长度贴近真实主题：系统字体栈比选中值长得多，弹层要能完整放下选项。
  const [font, setFont] = useState('system-ui')
  const [query, setQuery] = useState('')
  const fonts = [
    { label: '跟随主题', value: '__theme-default' },
    { label: '微软雅黑', value: 'Microsoft YaHei' },
    { label: '思源黑体', value: 'Source Han Sans' },
    { label: '等宽', value: 'monospace' },
  ]
  return (
    <section className="page page-settings" data-scrollbar="auto-hide">
      <div className="settings-shell">
        <SettingsTabs tabs={tabs} active={active} moreLabel="更多" collapseLabel="收起" onChange={setActive} />
        {/* 复刻开发者分区的结构：一张卡片，卡头右侧是搜索图标与 ＋，下面直接是内容——没有小节标题与分割线。 */}
        <div className="s-card dev-card" id="dev-card">
          <div className="dev-card-head">
            <div>
              <h2>开发者</h2>
              <p className="hint">加载本地插件目录，按插件 package.json 声明拉起开发服务热更新</p>
            </div>
            <div className="dev-card-head-actions">
              <ExpandSearch value={query} onChange={setQuery} width={220} label="搜索插件名称、ID 或路径…" clearLabel="清空搜索" />
              <IconButton id="dev-add" side="left" label="加载插件" icon={<PlusIcon />} />
            </div>
          </div>
          <p className="desc" id="dev-empty">点标题旁的 ＋ 选择本地插件目录</p>
        </div>
        {/* 类名复刻 ThemeSettingsFields 的真实输出：字体行的宽右列由 appearance-field-target-font 自己定义。 */}
        <div className="field appearance-field appearance-field-font appearance-field-target-font" id="font-field">
          <div>
            <div className="label">字体</div>
            <p className="appearance-font-preview">永东国爱微 Microsoft 0123</p>
          </div>
          <div className="settings-combo settings-combo-font" id="font-combo">
            <Select ariaLabel="字体" value={font} onChange={setFont} options={fonts} />
            <IconButton label="导入字体" icon={<DownloadIcon />} />
          </div>
        </div>
      </div>
    </section>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
