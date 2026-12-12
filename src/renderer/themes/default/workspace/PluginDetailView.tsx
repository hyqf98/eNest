/** 详情呈现元数据、读取状态、截图和操作回执；启动和安装交给当前表面注入的动作。 */
import type { ReactNode, RefObject } from 'react'
import type { PluginPresentation } from './pluginPresentation'
import { useI18n } from '@renderer/hooks/useI18n'
import { MarkdownView } from '@renderer/components/MarkdownView'
import { PluginScreenshotGallery } from './PluginScreenshotGallery'
import { PluginIcon } from '@renderer/components/PluginIcon'
import { IconButton } from '@renderer/components/ui/IconButton'
import { ArrowUpIcon, DownloadCloudIcon, ExternalLinkIcon, EyeIcon, Trash2Icon, UnplugIcon, PlugIcon, XIcon } from '@renderer/components/icons'

export interface PluginDetailViewProps {
  plugin: PluginPresentation
  rootRef: RefObject<HTMLDivElement>
  requestClose: () => void
  status: 'loading' | 'ok' | 'empty' | 'error'
  readme: string
  busy: boolean
  disabled: boolean
  uninstalling?: boolean
  installing?: boolean
  toggling?: boolean
  actionLabel: string
  actionError?: string | null
  handlePrimary: () => void | Promise<void>
  handleUpdate: () => void | Promise<void>
  handleToggleEnabled: () => void | Promise<void>
  handleUninstall: () => void | Promise<void>
  launchControls?: ReactNode
  disableReadmeLinks?: boolean
}

export function PluginDetailView({ plugin, rootRef, requestClose, status, readme, busy, disabled,
  uninstalling = false, installing = false, toggling = false,
  actionLabel, actionError, handlePrimary, handleUpdate, handleToggleEnabled,
  handleUninstall, launchControls, disableReadmeLinks = false }: PluginDetailViewProps) {
  const { t } = useI18n()
  const enabled = !disabled
  const updateVersion = plugin.installed && plugin.latestVersion !== plugin.version ? plugin.latestVersion : undefined
  return (
    <div className="detail-overlay" ref={rootRef} role="presentation">
      <div
        className="detail-backdrop"
        data-detail-backdrop
        onClick={requestClose}
        aria-hidden="true"
      />
      <div
        className="detail-modal"
        data-detail-modal
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby="plugin-detail-title"
      >
        <header className="detail-header" data-detail-header>
          <div data-detail-icon data-detail-icon-muted={disabled || undefined}>
            <PluginIcon className="detail-icon" src={plugin.icon} glyph={plugin.glyph} alt={plugin.name} />
          </div>
          <div className="detail-meta" data-detail-meta>
            <h2 id="plugin-detail-title">{plugin.name}</h2>
            <div className="detail-sub">
              {plugin.author && `${plugin.author} · `}v{plugin.version}
              {updateVersion ? ` · ${t('plugin.updateAvailable', { version: updateVersion })}` : ''}
            </div>
            <div className="detail-chips" data-detail-chips>
              <span className="detail-chip">{plugin.category}</span>
              {plugin.installed ? (
                <span className={disabled ? 'detail-chip' : 'detail-chip ok'}>
                  {disabled ? t('plugin.disabled') : t('plugin.installed')}
                </span>
              ) : null}

            </div>
          </div>
          <div className="detail-actions" data-detail-actions>
            {/* 操作全部图标化：功能名走悬停提示和无障碍名称，头部不再被文字按钮撑宽。 */}
            <IconButton
              className="detail-action-icon"
              label={actionLabel}
              icon={plugin.installed ? (disabled ? <EyeIcon /> : <ExternalLinkIcon />) : <DownloadCloudIcon />}
              disabled={busy || disabled}
              onClick={() => void handlePrimary()}
            />
            {plugin.installed && updateVersion && (
              <IconButton
                className="detail-action-icon detail-action-update"
                label={installing ? t('plugin.updating') : t('plugin.update')}
                icon={<ArrowUpIcon />}
                disabled={busy}
                onClick={() => void handleUpdate()}
              />
            )}
            {plugin.installed && (
              <IconButton
                className="detail-action-icon"
                label={toggling ? t('common.loading') : enabled ? t('plugin.disable') : t('plugin.enable')}
                icon={enabled ? <UnplugIcon /> : <PlugIcon />}
                disabled={busy}
                onClick={() => void handleToggleEnabled()}
              />
            )}
            {plugin.installed && (
              <IconButton
                className="detail-action-icon"
                tone="danger"
                label={uninstalling ? t('plugin.uninstalling') : t('plugin.uninstall')}
                icon={<Trash2Icon />}
                disabled={busy}
                onClick={() => void handleUninstall()}
              />
            )}
            <IconButton
              className="detail-action-icon detail-action-close"
              label={t('plugin.close')}
              icon={<XIcon />}
              data-detail-close
              disabled={uninstalling}
              onClick={requestClose}
            />
          </div>
        </header>

        <div className="detail-body" data-detail-body>
          {actionError && <p className="detail-action-error" role="alert">{actionError}</p>}
          <PluginScreenshotGallery key={plugin.id} name={plugin.name} screenshots={plugin.screenshots} />
          {launchControls}

          {status === 'loading' && (
            <div className="detail-state">
              <div className="detail-spinner" aria-hidden="true" />
              <span>正在加载说明文档…</span>
            </div>
          )}
          {status === 'empty' && (
            <div className="detail-state">
              <strong>暂无说明文档</strong>
              <span>该插件尚未提供 README，可直接安装体验。</span>
            </div>
          )}
          {status === 'error' && (
            <div className="detail-state">
              <strong>加载失败</strong>
              <span>说明文档读取出错，请稍后重试。</span>
            </div>
          )}
          {status === 'ok' && <MarkdownView source={readme} baseUrl={plugin.readmeUrl} imageMap={plugin.readmeImages} omitImages={plugin.screenshots} disableLinks={disableReadmeLinks} />}
        </div>
      </div>
    </div>
  )
}
