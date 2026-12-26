/**
 * 主窗入口按既定顺序加载设计令牌与样式，注册滚动信号和语言持久化桥接，再挂载 React 根。
 */
import React from 'react'
import { createRoot } from 'react-dom/client'
import { SurfaceErrorBoundary } from '@renderer/components/SurfaceErrorBoundary'
import App from './App'
import { configureLocalePersistence } from '@renderer/i18n'
import { isMockShell, shellApi } from '@renderer/services/shellApi'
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

// 只预加载主壳代码。等待主进程完成目录和通道注册，避免未就绪的设置和会话进入主界面。
async function mount(root: HTMLElement) {
  if (!isMockShell && !await shellApi.waitForStartup?.()) return
  createRoot(root).render(
    <React.StrictMode>
      <SurfaceErrorBoundary onFailure={() => shellApi.reportStartupState?.('render-error')}>
        <App />
      </SurfaceErrorBoundary>
    </React.StrictMode>
  )
}

void mount(container).catch(() => shellApi.reportStartupState?.('render-error'))
