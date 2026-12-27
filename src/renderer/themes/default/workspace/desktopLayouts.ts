// 按布局选取首屏、排列方式和对应市场。首次打开市场再加载图库和对应样式。
import { lazy, memo, type ComponentType } from 'react'
import { spaceOrder, type DesktopPlugin, type DesktopProps } from './desktop'
import type { MarketProps } from './PluginMarket'

export interface DesktopLayout {
  id: string
  Desktop: ComponentType<DesktopProps>
  Market: ComponentType<MarketProps>
  order?: (plugins: DesktopPlugin[]) => DesktopPlugin[]
  pageSize?: number
}

function marketWith(loadStyle: () => Promise<unknown>) {
  return memo(lazy(async () => {
    const [market] = await Promise.all([import('./PluginMarket'), loadStyle()])
    return market
  }))
}

const layouts: DesktopLayout[] = [
  {
    id: 'default', Desktop: memo(lazy(() => import('./SpaceDesktop'))), order: spaceOrder, pageSize: 9,
    Market: marketWith(() => import('./spaceMarket.css')),
  },
  {
    id: 'toy', Desktop: memo(lazy(() => import('./ToyDesktop'))), pageSize: 9,
    Market: marketWith(() => import('./toyMarket.css')),
  },
  {
    id: 'cinema', Desktop: memo(lazy(() => import('./CinemaDesktop'))), order: spaceOrder,
    Market: marketWith(() => import('./cinemaMarket.css')),
  },
]

export function desktopLayout(variant?: string) {
  return layouts.find(layout => layout.id === variant) ?? layouts[0]
}
