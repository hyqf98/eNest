/** 首页顶部快捷入口行：分类跳转、已安装插件声明的快捷卡、设置入口，一行排开、尾部渐隐。 */
import { memo } from 'react'
import type { HomeCatalogCard } from '@shared/types/home'
import { useI18n } from '@renderer/hooks/useI18n'
import { PluginIcon } from '@renderer/components/PluginIcon'
import { SettingsIcon } from '@renderer/components/icons'
import { useHorizontalRail } from '@renderer/themes/default/chrome/useHorizontalRail'

/** 插件声明的首页卡片连同归属插件；宿主按 pluginId + cardId 解析启动 code，主题不接触可执行字段。 */
export interface HomeCardEntry {
  pluginId: string
  pluginName: string
  card: HomeCatalogCard
}

interface Props {
  english: boolean
  categories: string[]
  activeCategory: string
  cards: HomeCardEntry[]
  onCategory: (key: string) => void
  onCard: (pluginId: string, cardId: string) => void
  onOpenSettings: () => void
}

const TINTS = ['#ff9f0a', '#0a84ff', '#8e5cf6', '#f45d9a', '#30d158', '#ff453a']

export const HomeQuickEntries = memo(function HomeQuickEntries({ english, categories, activeCategory, cards, onCategory, onCard, onOpenSettings }: Props) {
  const { t } = useI18n()
  const scroll = useHorizontalRail()
  const settings = t('nav.settings')
  const names: Record<string, string> = { 效率: t('market.catProductivity'), 开发: t('market.catDev'), 设计: t('market.catDesign'), 媒体: t('market.catMedia'), 其它: t('market.catOther') }
  return (
    <section className="home-quick-entries" aria-label={english ? 'Quick entries' : '快捷入口'}>
      <span className="home-quick-label">{english ? 'Quick entries' : '快捷入口'}</span>
      <div className="home-quick-scroll" ref={scroll}>
      {categories.filter(key => key !== '全部').map((key, index) => (
        <button key={key} type="button" className={`home-quick-chip${key === activeCategory ? ' is-active' : ''}`}
          aria-pressed={key === activeCategory} onClick={() => onCategory(key)}>
          <span className="home-quick-dot" style={{ ['--quick-tint' as string]: TINTS[index % TINTS.length] }} aria-hidden="true" />
          <span>{names[key] ?? key}</span>
        </button>
      ))}
      {cards.length > 0 && <span className="home-quick-sep" aria-hidden="true" />}
      {cards.map(({ pluginId, pluginName, card }) => (
        <button key={`${pluginId}:${card.id}`} type="button" className="home-quick-chip is-plugin"
          style={card.color ? { ['--quick-tint' as string]: card.color } : undefined}
          title={card.explain || `${pluginName} · ${card.title}`}
          onClick={() => onCard(pluginId, card.id)}>
          <span className="home-quick-plugin-icon"><PluginIcon glyph={card.glyph || Array.from(card.title)[0] || '·'} size={18} /></span>
          <span>{card.title}</span>
        </button>
      ))}
      </div>
      <button type="button" className="home-rail-action" onClick={onOpenSettings}>
        <SettingsIcon size={15} />
        <span>{settings}</span>
      </button>
    </section>
  )
})
