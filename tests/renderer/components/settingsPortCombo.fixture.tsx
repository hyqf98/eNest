/** 设置页里三种「前缀/标签 + 数字端口」合并控件的并排夹具：代理、MCP 端口、Everything 端口。 */
import { createRoot } from 'react-dom/client'
// 与主窗入口相同的顺序：令牌在最前，否则 --surface 等变量全部解析为空。
import '@renderer/styles/tokens.css'
import '@renderer/styles/base.css'
import '@renderer/styles/app.css'
import '@renderer/styles/appearance.css'
import '@renderer/themes/default/settings/settings.css'
import '@renderer/themes/default/settings/settingsCombo.css'
import '@renderer/themes/default/settings/developerConsole.css'
import '@renderer/themes/default/file-search/fileSearch.css'
import { Field } from '@renderer/themes/default/settings/SettingsFields'
import { Input } from '@renderer/components/ui/Input'
import { IconButton } from '@renderer/components/ui/IconButton'
import { CheckIcon, UnplugIcon } from '@renderer/components/icons'

function Fixture() {
  return (
    <div className="page-settings"><div className="settings-shell"><div className="s-card">
      <Field className="field-wide" label="Everything HTTP（可选）">
        <div className="settings-combo settings-combo-port" id="everything">
          <span className="settings-combo-prefix">127.0.0.1</span>
          <span className="settings-combo-sep" aria-hidden="true">:</span>
          <Input className="file-search-port settings-combo-narrow" type="number" value="80" />
          <IconButton label="应用" icon={<CheckIcon />} />
          <IconButton label="停用" icon={<UnplugIcon />} />
        </div>
      </Field>
      <Field className="field-wide" label="MCP 端口">
        <div className="settings-combo" id="mcp">
          <span className="mcp-endpoint-label">地址</span>
          <code className="settings-combo-text">127.0.0.1</code>
          <span className="mcp-endpoint-label">端口</span>
          <Input className="mcp-port-input settings-combo-narrow" value="8080" />
        </div>
      </Field>
    </div></div></div>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
