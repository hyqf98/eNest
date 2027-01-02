/** 详情呈现元数据、截图、说明和管理操作；启动和安装交给当前表面注入的动作。
 *  头部只放一个主按钮，升级/启用/卸载下沉到底部「管理」条；说明文档默认只露第一节。 */
import { useState, type ReactNode, type RefObject } from 'react'
import type { PluginPresentation } from './pluginPresentation'
import { useI18n } from '@renderer/hooks/useI18n'
import { MarkdownView } from '@renderer/components/MarkdownView'
import { PluginScreenshotGallery } from './PluginScreenshotGallery'
import { PluginIcon } from '@renderer/components/PluginIcon'
import { ArrowUpIcon, ChevronLeftIcon, DownloadCloudIcon, ExternalLinkIcon, EyeIcon } from '@renderer/components/icons'
import { formatPluginPackageSize } from './pluginPresentation'

export interface PluginDetailViewProps {
  plugin: PluginPresentation
  rootRef: RefObject<HTMLDivElement>
  requestClose: () => void
  status: 'loading' | 'ok' | 'empty' | 'error'
  readme: string
  busy: boolean
  launching?: boolean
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
  launching = false, uninstalling = false, installing = false, toggling = false,
  actionLabel, actionError, handlePrimary, handleUpdate, handleToggleEnabled,
  handleUninstall, launchControls, disableReadmeLinks = false }: PluginDetailViewProps) {
  const { t, locale } = useI18n()
  const english = locale === 'en-US'
  const [readmeExpanded, setReadmeExpanded] = useState(false)
  const enabled = !disabled
  // 宿主只在本地清单损坏时提供同版本修复入口，正常安装只收到更高版本。
  const updateVersion = plugin.installed ? plugin.latestVersion : undefined
  const repair = Boolean(updateVersion && updateVersion === plugin.version)
  const packageSize = formatPluginPackageSize(plugin.packageSize)
  // 图标和截图地址按插件固定，安装或换版时让图片重新加载，保留弹窗和当前焦点。
  const mediaKey = [plugin.id, plugin.version, plugin.installed].join('|')
  // 说明默认只露第一节（到下一个二级标题为止）；没有标题时退回前 240 字。
  const readmeLead = readmeExpanded ? readme : readmeFirstSection(readme)
  const canExpand = !readmeExpanded && readmeLead.length < readme.length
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
          <button type="button" className="detail-back" onClick={requestClose} disabled={uninstalling}>
            <ChevronLeftIcon size={18} />
            <span>{english ? 'Back' : '返回'}</span>
          </button>
          <div className="detail-icon-wrap" data-detail-icon data-detail-icon-muted={disabled || undefined} style={plugin.color ? { ['--detail-glow' as string]: plugin.color } : undefined}>
            <PluginIcon key={mediaKey} className={launching ? 'detail-icon enest-launching' : 'detail-icon'} src={plugin.icon} glyph={plugin.glyph} alt={plugin.name} />
          </div>
          <div className="detail-meta" data-detail-meta>
            <h2 id="plugin-detail-title">{plugin.name}</h2>
            <div className="detail-sub">
              {plugin.author && <span>{plugin.author}</span>}
              {plugin.author && <span className="detail-sub-dot" aria-hidden="true">·</span>}
              <span>v{plugin.version}</span>
              {packageSize && <><span className="detail-sub-dot" aria-hidden="true">·</span><span>{packageSize}</span></>}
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
            {/* 头部只有一个主按钮：安装或打开。其余操作在底部「管理」条，按文字链接的分量出现。 */}
            <button type="button" className="detail-primary" disabled={busy || disabled} aria-busy={launching || installing} onClick={() => void handlePrimary()}>
              {plugin.installed ? (disabled ? <EyeIcon size={16} /> : <ExternalLinkIcon size={16} />) : <DownloadCloudIcon size={16} />}
              <span className="detail-primary-label">
                <span aria-hidden={launching || undefined}>{actionLabel}</span>
                {plugin.installed && <span aria-hidden={!launching || undefined}>{english ? 'Starting…' : '启动中…'}</span>}
              </span>
            </button>
          </div>
        </header>

        <div className="detail-body" data-detail-body data-scroll-edge>
          {actionError && <p className="detail-action-error" role="alert">{actionError}</p>}
          {plugin.description && <p className="detail-lead">{plugin.description}</p>}
          <PluginScreenshotGallery key={mediaKey} name={plugin.name} screenshots={plugin.screenshots} />

          {status === 'ok' && readmeLead && <section className="detail-readme" aria-label={english ? 'About this plugin' : '这是什么'}>
            <h3 className="detail-section-title">{english ? 'What it is' : '这是什么'}</h3>
            <MarkdownView source={readmeLead} baseUrl={plugin.readmeUrl} imageMap={plugin.readmeImages} omitImages={plugin.screenshots} disableLinks={disableReadmeLinks} />
            {canExpand && <button type="button" className="detail-expand" onClick={() => setReadmeExpanded(true)}>
              {english ? 'Read more' : '展开全文'}<span aria-hidden="true">›</span>
            </button>}
          </section>}

          <section className="detail-info" aria-label={english ? 'Information' : '信息'}>
            <h3 className="detail-section-title">{english ? 'Information' : '信息'}</h3>
            <dl className="detail-info-list">
              <div><dt>{t('plugin.version')}</dt><dd>v{plugin.version}</dd></div>
              <div><dt>{english ? 'Size' : '大小'}</dt><dd>{packageSize ?? t('plugin.unknownSize')}</dd></div>
              {plugin.author && <div><dt>{t('plugin.author')}</dt><dd>{plugin.author}</dd></div>}
              <div><dt>{english ? 'Category' : '分类'}</dt><dd>{plugin.category}</dd></div>
              {plugin.installs && <div><dt>{english ? 'Installs' : '安装次数'}</dt><dd>{plugin.installs}</dd></div>}
            </dl>
          </section>

          {plugin.installed && <section className="detail-manage" aria-label={english ? 'Manage' : '管理'}>
            <h3 className="detail-section-title">{english ? 'Manage' : '管理'}</h3>
            <div className="detail-manage-row">
              <button type="button" className="detail-manage-toggle" role="switch" aria-checked={enabled}
                aria-label={enabled ? t('plugin.disable') : t('plugin.enable')} aria-busy={toggling}
                disabled={busy} onClick={() => void handleToggleEnabled()}>
                <span className="detail-toggle-track" aria-hidden="true"><span /></span>
                <span>{enabled ? t('plugin.installed') : t('plugin.disabled')}</span>
              </button>
              {updateVersion && <button type="button" className="detail-manage-link is-update" disabled={busy} onClick={() => void handleUpdate()}>
                {repair ? <DownloadCloudIcon size={14} /> : <ArrowUpIcon size={14} />}
                <span>{installing ? t('plugin.updating') : repair ? (english ? 'Repair installation' : '修复安装') : t('plugin.updateAvailable', { version: updateVersion })}</span>
              </button>}
              <button type="button" className="detail-manage-link is-danger" disabled={busy} onClick={() => void handleUninstall()}>
                {uninstalling ? t('plugin.uninstalling') : t('plugin.uninstall')}
              </button>
            </div>
          </section>}
          {launchControls}

          {status === 'loading' && (
            <div className="pk-loading-state" role="status">{english ? 'Loading documentation…' : '正在加载说明文档…'}</div>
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
        </div>
      </div>
    </div>
  )
}

/** 取 README 第一节：到下一个二级标题为止；没有标题时退回前 240 字，并在句末截断。 */
function readmeFirstSection(readme: string): string {
  const lines = readme.split('\n')
  const firstHeading = lines.findIndex(line => /^#{1,2}\s/.test(line))
  const start = firstHeading >= 0 && /^#\s/.test(lines[firstHeading]) ? firstHeading : 0
  const next = lines.findIndex((line, index) => index > start && /^##\s/.test(line))
  if (next > start) return lines.slice(start, next).join('\n').trim()
  if (readme.length <= 240) return readme
  const cut = readme.slice(0, 240)
  const stop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('. '), cut.lastIndexOf('\n'))
  return `${cut.slice(0, stop > 80 ? stop + 1 : 240).trim()}…`
}
