// 主题卡片预览经过限定的外观资料；只有确认态来自已应用主题，不把预览当成切换完成。
import type { CSSProperties } from 'react'
import type { AppearanceColorMode, ThemeIdentity, ThemePackV2, ThemeVariant } from '@shared/types/appearance'
import { themeProfileKey } from '@shared/theme/appearance'
import { themePackDescription, themePackName } from '@shared/theme/themeLabels'
import { useI18n } from '@renderer/hooks/useI18n'
import { Button } from '@renderer/components/ui/Button'
import './appearanceSettings.css'

type PreviewAppearance = Pick<ThemeVariant, 'tokens' | 'layout' | 'components' | 'fonts'>

interface ThemeSelectionCardsProps {
  packs: ThemePackV2[]
  selected: ThemeIdentity | null
  mode: AppearanceColorMode
  applied?: PreviewAppearance
  pendingKey?: string | null
  disabled?: boolean
  onSelect: (identity: ThemeIdentity) => void
}

const bounded = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(maximum, value))

/** 当前主题展示已经保存的配色、圆角和标签样式，其余主题用声明值。 */
function ThemePreview({ tokens, layout, components, fonts }: PreviewAppearance) {
  const columns = Math.round(bounded(layout.columns, 1, 6))
  const style = {
    '--preview-bg': tokens['--bg'] ?? 'var(--bg)',
    '--preview-surface': tokens['--surface'] ?? 'var(--surface)',
    '--preview-accent': tokens['--accent'] ?? 'var(--accent)',
    '--preview-text': tokens['--text'] ?? 'var(--text)',
    '--preview-muted': tokens['--surface-3'] ?? 'var(--surface-3)',
    '--preview-columns': columns,
    '--preview-gap': `${bounded(layout.gap / 5, 2, 5)}px`,
    '--preview-sidebar': `${bounded(layout.sidebarWidth / layout.contentWidth * 100, 12, 30)}%`,
    '--preview-control-radius': `${bounded(components.controlRadius / 2, 0, 8)}px`,
    '--preview-card-radius': `${bounded(components.cardRadius / 2, 0, 12)}px`,
    '--preview-border-width': `${bounded(components.borderWidth, 0, 2)}px`,
    '--preview-padding': `${bounded(6 * layout.density, 4, 8)}px`,
    '--preview-font': fonts.heading,
  } as CSSProperties

  return (
    <span className="appearance-preview" data-tab-style={layout.tabStyle ?? 'classic'} style={style} aria-hidden="true">
      <span className="appearance-preview-nav"><i /><i /><i /></span>
      <span className="appearance-preview-search"><i /></span>
      <span className="appearance-preview-feature"><strong>eNest</strong><i /></span>
      <span className="appearance-preview-grid">{Array.from({ length: columns * 2 }, (_, index) => <i key={index}><b /><span /></i>)}</span>
      <span className="appearance-preview-aside"><i /><i /><i /></span>
    </span>
  )
}

/** Host-rendered switcher: every installed theme pack, built in or installed by a plugin. */
export function ThemeSelectionCards({ packs, selected, mode, applied, pendingKey, disabled, onSelect }: ThemeSelectionCardsProps) {
  const { t, locale } = useI18n()
  const selectedKey = selected ? themeProfileKey(selected) : null
  return (
    <div className="appearance-themes" role="group" aria-label={t('settings.themeCards.groupAria')}>
      {packs.map(pack => {
        const key = themeProfileKey(pack)
        const active = key === selectedKey
        const pending = pendingKey === key
        const name = themePackName(pack, locale)
        const description = themePackDescription(pack, locale)
        return (
          <Button
            key={key}
            className={`appearance-theme-card${active ? ' is-active' : ''}`}
            data-theme-source={pack.source}
            data-theme-id={pack.id}
            aria-pressed={active}
            aria-busy={pending}
            aria-label={active ? t('settings.themeCards.selectedAria', { name }) : name}
            disabled={disabled}
            onClick={() => onSelect({ source: pack.source, id: pack.id })}
          >
            <span className="appearance-theme-preview">
              <ThemePreview {...(active && applied ? applied : pack.variants[mode])} />
            </span>
            <span className="appearance-theme-label">
              <strong title={name}>{name}</strong>
              {pending ? <span className="is-pending pk-loading-state is-compact" role="status">{t('settings.themeCards.switching')}</span>
                : <span>{active ? t('settings.themeCards.active') : pack.source === 'enest.builtin' ? t('settings.themeCards.sourceBuiltin') : t('settings.themeCards.sourcePlugin')}</span>}
            </span>
            {description && <span className="appearance-theme-description" title={description}>{description}</span>}
          </Button>
        )
      })}
    </div>
  )
}
