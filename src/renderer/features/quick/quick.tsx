// Quick 独立文档的挂载点，使用自己的样式和外观同步，不等待主窗口工作区启动。
import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { QuickLauncherApp } from './QuickLauncherApp'
import { useAppearanceSync } from '@renderer/hooks/useAppearanceSync'
import { useI18n } from '@renderer/hooks/useI18n'
import { configureLocalePersistence } from '@renderer/i18n'
import { initMotion } from '@renderer/gsap/marketMotion'
import '@renderer/styles/tokens.css'
import '@renderer/styles/base.css'
import '@renderer/styles/windowFrame.css'
import '@renderer/styles/shellWidgets.css'
import '@renderer/styles/controlMotion.css'
import '@renderer/styles/standardControlMotion.css'
import '@renderer/styles/highControlMotion.css'
import '@renderer/styles/controlGlow.css'
import '@renderer/styles/reducedMotion.css'
import '@renderer/styles/appearance.css'
import '@renderer/styles/appleVisualRefresh.css'

configureLocalePersistence({
  read: async () => window.enestQuickHost?.getLocale()
})

function QuickEntry() {
  useAppearanceSync()
  const { hydrate } = useI18n()
  useEffect(() => { initMotion(); void hydrate().catch(() => undefined) }, [hydrate])
  return <QuickLauncherApp />
}

const container = document.getElementById('root')
if (!container) throw new Error('#root not found')
createRoot(container).render(<StrictMode><QuickEntry /></StrictMode>)
