/** PluginIcon 失败重试的浏览器夹具：四个图标分别对应「先失败后恢复」「一直失败」「始终正常」「切换地址」。 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
// 与主窗入口（features/shell/main.tsx）相同的顺序：令牌在最前，否则 --surface 等变量全部解析为空。
import '@renderer/styles/tokens.css'
import '@renderer/styles/base.css'
import '@renderer/styles/app.css'
import { PluginIcon } from '@renderer/components/PluginIcon'

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#0ea5e9"/></svg>'

function Fixture() {
  const [switched, setSwitched] = useState(false)
  return (
    <>
      <div id="recovers"><PluginIcon src="/icons/flaky.svg" glyph="A" slot="card" /></div>
      <div id="gives-up"><PluginIcon src="/icons/always-missing.svg" glyph="B" slot="card" /></div>
      <div id="healthy"><PluginIcon src="/icons/ok.svg" glyph="C" slot="card" /></div>
      <div id="switches"><PluginIcon key={switched ? 'next' : 'first'} src={switched ? '/icons/next.svg' : '/icons/first-missing.svg'} glyph="D" slot="card" /></div>
      <button id="toggle" onClick={() => setSwitched(true)}>switch</button>
      <output id="svg-data">{SVG}</output>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
