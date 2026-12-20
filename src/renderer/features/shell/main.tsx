/**
 * 主窗入口按既定顺序加载设计令牌与样式，注册滚动信号和语言持久化桥接，再挂载 React 根。
 */
import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { configureLocalePersistence } from '@renderer/i18n'
import { shellApi } from '@renderer/services/shellApi'
import { installScrollActivity } from '@renderer/services/scrollActivity'
import '@renderer/styles/tokens.css'
import '@renderer/styles/base.css'
import '@renderer/styles/app.css'
import '@renderer/themes/default/workspace/detail.css'
import '@renderer/themes/default/splash.css'
import '@renderer/themes/default/workspace/market.css'
import '@renderer/styles/appearance.css'
import '@renderer/styles/appleVisualRefresh.css'

const container = document.getElementById('root')
if (!container) throw new Error('#root not found')

// 页面滚动条只在滚动时出现；信号由 data-scrollbar="auto-hide" 的容器消费。
installScrollActivity()

configureLocalePersistence({
  read: async () => (await shellApi.getSettings('startup')).general?.locale,
  write: async locale => { await shellApi.setSettings({ general: { locale } }) },
})

createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
