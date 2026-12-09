/**
 * 插件扩展卡片区：渲染 `contributes.homeCards` 声明的快捷入口。
 *
 * 这些卡片是插件的声明式入口（不是小组件预览），点击后由宿主按卡片 ID 找到声明里的
 * 启动 code，所以主题只提交 `pluginId + cardId`，不接触任何可执行字段。
 *
 * 只在「浏览全部 + 无搜索词」时出现：搜索态下列目录被结果列表替代，
 * 这里再插一排卡片会把结果挤出首屏。
 */
import { memo } from 'react'
import type { HomeCatalogItem } from '@shared/types/home'

export interface HomeCardEntry {
  pluginId: string
  pluginName: string
  card: NonNullable<HomeCatalogItem['homeCards']>[number]
}

interface Props {
  entries: HomeCardEntry[]
  english: boolean
  onOpen: (pluginId: string, cardId: string) => void
}

export const HomeCardsSection = memo(function HomeCardsSection({ entries, english, onOpen }: Props) {
  if (!entries.length) return null
  return (
    <section className="home-cards" aria-label={english ? 'Plugin extensions' : '插件扩展'}>
      <div className="home-cards-heading">
        <h2>{english ? 'Plugin extensions' : '插件扩展'}</h2>
        <span>{english ? 'Entry points declared by installed plugins' : '已安装插件声明的快捷入口'}</span>
      </div>
      <div className="home-cards-grid">
        {entries.map(({ pluginId, pluginName, card }) => (
          <button
            key={`${pluginId}:${card.id}`}
            type="button"
            className="home-card"
            // 颜色由插件声明，但只接受六位十六进制（宿主已校验）；用它做左侧色条。
            style={card.color ? { ['--home-card-tint' as string]: card.color } : undefined}
            title={card.explain || card.title}
            onClick={() => onOpen(pluginId, card.id)}
          >
            <span className="home-card-glyph" aria-hidden="true">{card.glyph || Array.from(card.title)[0] || '·'}</span>
            <span className="home-card-copy">
              <span className="home-card-title">{card.title}</span>
              <span className="home-card-meta">{card.explain || pluginName}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  )
})
