/** 水滴屏的挂载点：独立文档，外观与语言随宿主状态一起下发，不依赖主窗口的 shellApi。 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { DropletApp } from './DropletApp'
import { initMotion } from '@renderer/gsap/marketMotion'
import '@renderer/styles/tokens.css'
import '@renderer/styles/base.css'
import '@renderer/styles/appearance.css'
import '@renderer/styles/reducedMotion.css'
import './droplet.css'

const container = document.getElementById('root')
if (!container) throw new Error('#root not found')
// 缺少原生桥接时直接失败：水滴不使用假数据兜底。
if (!window.enestDroplet) throw new Error('droplet bridge unavailable')
initMotion()
createRoot(container).render(<StrictMode><DropletApp bridge={window.enestDroplet} /></StrictMode>)
