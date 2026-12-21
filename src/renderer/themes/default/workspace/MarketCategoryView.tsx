// 市场分组复用同一插件卡片与外部交互回调；空组或已装筛选不改变原生目录事实。
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { PluginPresentation } from './pluginPresentation'
import { useI18n } from '@renderer/hooks/useI18n'
import { Fragment, type ReactNode } from 'react'
import { ChevronRightIcon } from '@renderer/components/icons'

export interface MarketCategoryViewProps<T extends PluginPresentation> {
  category: string
  tint?: string
  plugins: T[]
  renderPlugin: (plugin: T) => ReactNode
  /** 四列流式布局下的展开状态由父级持有：同一时刻只展开一个类别。 */
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
  disabled?: boolean
}

/** 每组默认展示实际网格的两行；折叠项不挂载，避免键盘进入不可见卡片。 */
export function MarketCategoryView<T extends PluginPresentation>({ category, tint, plugins, renderPlugin, expanded: controlled, onExpandedChange, disabled }: MarketCategoryViewProps<T>) {
  const { t, locale } = useI18n()
  const english = locale === 'en-US'
  const id = useId()
  const gridRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const restoreFocusRef = useRef(false)
  const [columns, setColumns] = useState(1)
  const [localExpanded, setLocalExpanded] = useState(false)
  const columnsLayout = Boolean(tint)
  const expanded = controlled ?? localExpanded
  const setExpanded = (next: boolean) => {
    if (onExpandedChange) onExpandedChange(next)
    else setLocalExpanded(next)
  }
  const limit = columnsLayout ? (expanded ? plugins.length : 4) : columns * 2
  const remaining = Math.max(0, plugins.length - limit)
  const visiblePlugins = expanded ? plugins : plugins.slice(0, limit)
  const toggleLabel = expanded ? t('market.collapseCategory') : t('market.morePlugins', { n: remaining })

  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const measure = () => {
      if (grid.clientWidth === 0) return
      // 读取 CSS 的实际轨道数量，跟随窗口缩放和后续断点调整。
      const tracks = columnsLayout ? '1' : getComputedStyle(grid).gridTemplateColumns
      const nextColumns = tracks === 'none' ? 1 : Math.max(1, tracks.trim().split(/\s+/).length)
      const cards = Array.from(grid.children)
      const focusedIndex = cards.findIndex((card) => card.contains(document.activeElement))
      if (!expanded && focusedIndex >= nextColumns * 2) restoreFocusRef.current = true
      setColumns((current) => current === nextColumns ? current : nextColumns)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [columnsLayout, expanded])

  useLayoutEffect(() => {
    if (!restoreFocusRef.current) return
    toggleRef.current?.focus({ preventScroll: true })
    restoreFocusRef.current = false
  }, [columns])

  return (
    <section className="market-category" data-expanded={columnsLayout && expanded ? 'true' : undefined}
      style={tint ? { ['--category-tint' as string]: tint } : undefined} aria-labelledby={`${id}-title`}>
      <div className="market-category-inner">
        <header className="market-category-head">
          <div className="market-category-title">
            <h2 id={`${id}-title`}>{tint && <span className="market-category-dot" aria-hidden="true" />}{category}</h2>
            <span className="market-category-count">{t('market.pluginsCount', { n: plugins.length })}</span>
          </div>
          {(remaining > 0 || expanded) && (
            <button ref={toggleRef} type="button" className="market-category-toggle"
              aria-expanded={expanded} aria-controls={`${id}-grid`} aria-label={`${category} · ${toggleLabel}`} disabled={disabled}
              onClick={() => setExpanded(!expanded)}>
              <span className="market-category-toggle-more">{columnsLayout ? (expanded ? (english ? 'Less' : '收起') : (english ? 'More' : '更多')) : toggleLabel}</span>
              {remaining > 0 && <span className="market-category-toggle-count">{toggleLabel}</span>}
              <ChevronRightIcon size={14} />
            </button>
          )}
        </header>
        <div id={`${id}-grid`} className={`grid market-grid${columnsLayout ? ' is-column' : ''}`} ref={gridRef}>
          {visiblePlugins.map((plugin) => (
            <Fragment key={plugin.id}>{renderPlugin(plugin)}</Fragment>
          ))}
        </div>
      </div>
    </section>
  )
}
