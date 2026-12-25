// 托盘卡片面板的挂载点：独立文档，外观由主进程推来的快照投影，不等待主窗口工作区启动。
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { initMotion } from '@renderer/gsap/marketMotion'
import { installScrollActivity } from '@renderer/services/scrollActivity'
import { TrayPanelApp } from './TrayPanelApp'
import '@renderer/styles/tokens.css'
import '@renderer/styles/base.css'
import '@renderer/styles/appearance.css'
import '@renderer/styles/reducedMotion.css'
import '@renderer/themes/default/tray/trayPanel.css'

const container = document.getElementById('root')
if (!container) throw new Error('#root not found')
// 缺少原生桥接时直接失败：面板不使用假数据兜底。
if (!window.enestTrayPanel) throw new Error('tray panel bridge unavailable')
initMotion()
installScrollActivity()
createRoot(container).render(<StrictMode><TrayPanelApp bridge={window.enestTrayPanel} /></StrictMode>)
