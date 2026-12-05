// 将预览插件清单按分类呈现，卡片操作仍由调用方提供。
import type { PluginSummary } from '@shared/types/plugin/market'
import { PluginCard } from './PluginCard'
import { MarketCategoryView } from '@renderer/themes/default/workspace/MarketCategoryView'

interface Props {
  category: string
  plugins: PluginSummary[]
  onOpen: (id: string) => void
  onDetail: (id: string, origin?: HTMLElement | null) => void
}

export function MarketCategorySection({ category, plugins, onOpen, onDetail }: Props) {
  return <MarketCategoryView category={category} plugins={plugins} renderPlugin={plugin =>
    <PluginCard plugin={plugin} onOpen={onOpen} onDetail={onDetail} />} />
}
