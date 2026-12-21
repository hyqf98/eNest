/** 市场目录卡片：图标在左、文字在右；主操作悬停才浮出，已安装的卸载与升级留在角上。 */
import { memo, useRef, useState } from 'react'
import type { PluginPresentation } from './pluginPresentation'
import { useI18n } from '@renderer/hooks/useI18n'
import { ArrowUpIcon, DownloadCloudIcon, ExternalLinkIcon, EyeIcon, ICON_STROKE_WIDTH, Trash2Icon } from '@renderer/components/icons'
import { PluginIcon } from '@renderer/components/PluginIcon'
import { IconButton } from '@renderer/components/ui/IconButton'
import { formatPluginPackageSize } from './pluginPresentation'

export interface PluginCardViewProps {
  plugin: PluginPresentation
  onOpen: (id: string) => void
  onDetail?: (id: string, origin?: HTMLElement | null) => void
  onUninstall?: (id: string) => Promise<void>
  onSetEnabled?: (id: string, enabled: boolean) => Promise<void>
  onUpdate?: (id: string) => void | Promise<void>
}

export const PluginCardView = memo(function PluginCardView({ plugin, onOpen, onDetail, onUninstall, onSetEnabled, onUpdate }: PluginCardViewProps) {
  const cardRef = useRef<HTMLElement>(null)
  const { t, locale } = useI18n()
  const [uninstalling, setUninstalling] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [error, setError] = useState('')
  const disabled = plugin.installed && plugin.enabled === false
  const busy = uninstalling || toggling || updating
  const detailsLabel = `${plugin.name} · ${t('plugin.detail')}`
  const packageSize = formatPluginPackageSize(plugin.packageSize)
  const tags = plugin.tags?.slice(0, 3) ?? []
  /**
   * 已安装且远程有更高版本时，在右上角显示一个升级入口。
   * 升级不占用主操作：主按钮始终是「打开」，用户想先用插件也不受影响。
   */
  const canUpdate = plugin.installed && Boolean(plugin.latestVersion) && plugin.latestVersion !== plugin.version && Boolean(onUpdate)

  const handleDetail = () => {
    if (busy) return
    if (onDetail) onDetail(plugin.id, cardRef.current)
    // 已经安装但宿主没提供详情入口时，打开插件总比什么都不做强。
    else if (!disabled && plugin.installed) onOpen(plugin.id)
  }

  /** 右下角主按钮：安装了才在这里直接打开；未安装（含已停用）进详情，安装由详情页发起。 */
  const handleAction = () => {
    if (busy) return
    if (plugin.installed && !disabled) onOpen(plugin.id)
    else handleDetail()
  }

  const handleUninstall = async () => {
    if (busy || !onUninstall) return
    setUninstalling(true)
    setError('')
    try { await onUninstall(plugin.id) }
    catch (error) { setError(error instanceof Error ? error.message : t('plugin.uninstall')) }
    finally { setUninstalling(false) }
  }

  const handleUpdate = async () => {
    if (busy || !onUpdate) return
    setUpdating(true)
    setError('')
    try { await onUpdate(plugin.id) }
    catch (error) { setError(error instanceof Error ? error.message : t('plugin.update')) }
    finally { setUpdating(false) }
  }

  const handleToggleEnabled = async () => {
    if (busy || !onSetEnabled) return
    setToggling(true)
    setError('')
    try { await onSetEnabled(plugin.id, disabled) }
    catch (error) { setError(t('plugin.enableFailed', { error: error instanceof Error ? error.message : String(error) })) }
    finally { setToggling(false) }
  }

  const actionLabel = plugin.installed
    ? disabled
      ? t('plugin.detail')
      : t('plugin.open')
    : t('plugin.install')
  /** 主操作用图标：已安装是打开，未安装是安装；停用时退回详情。 */
  const actionIcon = plugin.installed
    ? disabled ? <EyeIcon /> : <ExternalLinkIcon />
    : <DownloadCloudIcon />

  return (
    <article
      ref={cardRef}
      className={`card${disabled ? ' is-disabled' : ''}`}
      style={plugin.color ? { ['--card-glow' as string]: plugin.color } : undefined}
      data-plugin-card=""
      data-plugin-id={plugin.id}
      aria-busy={busy}
      /* 安装/卸载时卡片自己给反馈（转圈换成卡片动效），操作类型写在属性上供样式区分。 */
      data-busy={uninstalling ? 'uninstall' : updating ? 'update' : toggling ? 'toggle' : undefined}
      onClick={(event) => {
        // 卡片正文一律进详情：已安装的插件也先看详情，想用它再点右下角主按钮。
        // 内部控件各自处理动作，点按钮不触发这里。
        if ((event.target as HTMLElement).closest('button, a, input, select, textarea')) return
        handleDetail()
      }}
    >
      <div className="card-body">
        <div className="card-head">
          <div className="card-icon-rail">
            <PluginIcon className="card-icon" src={plugin.icon} glyph={plugin.glyph} slot="card" alt={plugin.name} />
          </div>
          <div className="card-copy">
            <h3>
              <button type="button" className="card-detail-trigger" title={detailsLabel} aria-label={detailsLabel}
                disabled={busy || (disabled && !onDetail)} onClick={handleDetail}>{plugin.name}</button>
            </h3>
            <p className="card-description">{plugin.description}</p>
          </div>
          <div className="card-corner">
            {canUpdate ? (
              <button type="button" className="card-corner-btn" disabled={busy}
                title={t('plugin.updateAvailable', { version: plugin.latestVersion ?? '' })}
                aria-label={`${plugin.name} · ${t('plugin.updateAvailable', { version: plugin.latestVersion ?? '' })}`}
                onClick={() => void handleUpdate()}><ArrowUpIcon size={13} /></button>
            ) : null}
            {plugin.installed ? (
              <button type="button" className="card-corner-btn is-danger" disabled={busy || !onUninstall}
                title={uninstalling ? t('plugin.uninstalling') : t('plugin.uninstall')}
                aria-label={`${plugin.name} · ${uninstalling ? t('plugin.uninstalling') : t('plugin.uninstall')}`}
                onClick={() => void handleUninstall()}>
                {uninstalling ? <span className="card-uninstall-spinner" aria-hidden /> : <Trash2Icon size={13} />}
              </button>
            ) : null}
          </div>
        </div>
        {error && <p className="card-action-error" role="alert">{error}</p>}
        <div className="card-actions">
          <span className="card-catalog-meta">
            <span title={`v${plugin.version}`}>v{plugin.version}</span>
            <span className="card-size-meta" title={t('plugin.packageSize', { size: packageSize ?? t('plugin.unknownSize') })}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth={ICON_STROKE_WIDTH} strokeLinecap="round" strokeLinejoin="round"
                aria-hidden="true" focusable="false">
                <path d="M12 3 3 7.5v9L12 21l9-4.5v-9L12 3Z" />
                <path d="m3 7.5 9 4.5 9-4.5M12 12v9M7.5 5.25l9 4.5" />
              </svg>
              {packageSize ?? '—'}
            </span>
            {tags.length > 0 && <span className="card-tags">{tags.slice(0, 1).map((tag) => <span key={tag} title={tag}>{tag}</span>)}</span>}
          </span>
          <span className="card-action-slot">
            <IconButton
              className="card-action-icon"
              label={`${plugin.name} · ${actionLabel}`}
              icon={actionIcon}
              disabled={busy || (disabled && !onDetail)}
              onClick={handleAction}
            />
          </span>
        </div>
      </div>
    </article>
  )
})
