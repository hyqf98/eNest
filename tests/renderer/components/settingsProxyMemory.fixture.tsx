/** 代理行与插件内存卡片的浏览器夹具：复刻真实结构的代理合并控件、整体占用块、性能诊断子块。 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
// 与主窗入口（features/shell/main.tsx）相同的顺序：令牌在最前，否则 --surface 等变量全部解析为空。
import '@renderer/styles/tokens.css'
import '@renderer/styles/base.css'
import '@renderer/styles/app.css'
import '@renderer/themes/default/settings/settings.css'
import '@renderer/styles/appearance.css'
import '@renderer/themes/default/settings/pluginMemory.css'
import { Select } from '@renderer/components/ui/Select'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Input } from '@renderer/components/ui/Input'
import { PlugIcon, RotateCwIcon } from '@renderer/components/icons'

type ProxyType = 'system' | 'none' | 'http'

/** 类名与结构复刻 GeneralSettingsSection 的代理行（字段名 field-wide、合并控件、主机/端口/测试）。 */
function ProxyField({ type, onType }: { type: ProxyType; onType: (next: ProxyType) => void }) {
  const [host, setHost] = useState('127.0.0.1')
  const [port, setPort] = useState('7890')
  return (
    <div className="field field-wide" id="proxy-field">
      <div>
        <div className="label">代理</div>
      </div>
      <div className="settings-combo" id="proxy-combo">
        <Select
          value={type}
          onChange={onType}
          ariaLabel="代理类型"
          fitOptions
          options={[
            { value: 'system', label: '全局代理' },
            { value: 'none', label: '直连' },
            { value: 'http', label: 'HTTP' },
          ]}
        />
        {type === 'http' ? (
          <>
            <Input className="proxy-host" value={host} placeholder="127.0.0.1" aria-label="主机" onChange={event => setHost(event.target.value)} />
            <span className="settings-combo-sep" aria-hidden="true">:</span>
            <Input className="proxy-port settings-combo-narrow" value={port} placeholder="7890" aria-label="端口" inputMode="numeric" onChange={event => setPort(event.target.value.replace(/[^\d]/g, ''))} />
          </>
        ) : null}
        <IconButton label="测试连接" icon={<PlugIcon />} disabled={type === 'none'} />
      </div>
    </div>
  )
}

/** 类名与结构复刻 PluginMemorySection 的卡片：性能诊断子块、整体占用块、分项汇总。 */
function MemoryCard() {
  return (
    <section className="s-card plugin-memory-section" id="memory-card">
      <h2>插件内存监控</h2>
      <p className="hint">按插件查看内存占用</p>
      <div className="performance-capture" id="perf-capture">
        <div className="plugin-memory-app-total" id="app-total" role="status">
          <span className="plugin-memory-app-label">整体占用</span>
          <span className="plugin-memory-app-figures">
            <strong className="plugin-memory-app-value">412.5 MiB</strong>
            <span className="plugin-memory-app-system">/ 9.8 GiB<span className="plugin-memory-app-cap"> (16 GiB)</span></span>
          </span>
        </div>
        <div className="performance-capture-heading">
          <h3>性能诊断记录</h3>
          <span className="plugin-memory-badge" role="status">未开始</span>
        </div>
        <p className="desc">每 5 秒采样一次，最长 10 分钟。</p>
        <div className="performance-capture-actions">
          <button className="btn btn-sm btn-primary" type="button">开始采样</button>
          <button className="btn btn-sm" type="button">停止采样</button>
          <button className="btn btn-sm" type="button">导出报告</button>
        </div>
        <p className="plugin-memory-note">报告包含各进程的内存与 CPU 采样。</p>
      </div>
      <div className="plugin-memory-toolbar">
        <span className="desc">尚未采样</span>
        <IconButton label="刷新" icon={<RotateCwIcon />} />
      </div>
      <dl className="plugin-memory-summary">
        <div><dt>插件合计</dt><dd>210.3 MiB</dd></div>
        <div><dt>共享进程</dt><dd>48.1 MiB</dd></div>
        <div><dt>宿主</dt><dd>202.2 MiB</dd></div>
      </dl>
    </section>
  )
}

function Fixture() {
  const [type, setType] = useState<ProxyType>('system')
  return (
    <section className="page page-settings" data-scrollbar="auto-hide">
      <div className="settings-shell">
        <ProxyField type={type} onType={setType} />
        <MemoryCard />
      </div>
    </section>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
