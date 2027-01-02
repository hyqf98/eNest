// 插件管理以本机安装目录为准。占用和任务按插件标识拼入，不用磁盘统计结果筛选插件。
import { useId, useMemo, useState } from 'react'
import { useI18n } from '@renderer/hooks/useI18n'
import { Button } from '@renderer/components/ui/Button'
import { Checkbox } from '@renderer/components/ui/Checkbox'
import { ExpandSearch } from '@renderer/components/ui/ExpandSearch'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Segmented } from '@renderer/components/ui/Segmented'
import { ArrowUpIcon, ChevronRightIcon, DatabaseIcon, DownloadCloudIcon, DownloadIcon, PlugIcon, RotateCwIcon, Trash2Icon, XIcon } from '@renderer/components/icons'
import { isMockShell, shellApi } from '@renderer/services/shellApi'
import { formatBytes } from '@shared/format/bytes'
import type { PluginDataUsageItem } from '@shared/types/appData'
import type { PluginSummary } from '@shared/types/plugin/market'
import { SettingsEmpty } from './SettingsFields'
import { SettingsPluginRow } from './SettingsPluginRow'
import { dataBytes, hasUpgrade, usePluginManagement } from './usePluginManagement'
import './pluginData.css'

type Management = ReturnType<typeof usePluginManagement>
type Filter = 'installed' | 'updates'

/** 磁盘统计里的「其他」包含安装包，展示时单列，清理数据可释放的大小才与各分类相符。 */
function UsageBreakdown({ items, orphanBytes = 0, showCounts }: {
  items: PluginDataUsageItem[]; orphanBytes?: number; showCounts?: boolean
}) {
  const { t, locale } = useI18n()
  const sum = (read: (item: PluginDataUsageItem) => number) => items.reduce((total, item) => total + read(item), 0)
  const parts = [
    { key: 'package', label: 'categoryPackage', bytes: sum(item => item.packageBytes) },
    { key: 'data', label: 'categoryData', bytes: sum(item => item.data.bytes), count: sum(item => item.data.count) },
    { key: 'images', label: 'categoryImages', bytes: sum(item => item.images.bytes), count: sum(item => item.images.count) },
    { key: 'files', label: 'categoryFiles', bytes: sum(item => item.files.bytes), count: sum(item => item.files.count) },
    { key: 'other', label: 'categoryOther', bytes: sum(item => item.other.bytes - item.packageBytes) },
  ]
  if (orphanBytes) parts.push({ key: 'orphan', label: 'orphans', bytes: orphanBytes })
  return <div className="plugin-data-breakdown">
    <div className="plugin-data-bar" aria-hidden="true">
      {parts.map(part => part.bytes > 0 && <span key={part.key} className={`plugin-data-bar-seg is-${part.key}`} style={{ flexGrow: part.bytes }} />)}
    </div>
    <div className="plugin-data-legend">
      {parts.map(part => <span key={part.key} className="plugin-data-cell" data-empty={!part.bytes || undefined}>
        <i className={`plugin-data-swatch is-${part.key}`} aria-hidden="true" />
        {t(`settings.pluginData.${part.label}`)} <b>{formatBytes(part.bytes, locale)}</b>
        {showCounts && Boolean(part.count) && <small>({part.count})</small>}
      </span>)}
    </div>
  </div>
}

function StorageSummary({ manager }: { manager: Management }) {
  const { t, locale } = useI18n()
  const { storage, operation, pending, orphanBytes, exportData, clearData } = manager
  const { usage, loading, error } = storage
  if (isMockShell) return <p className="desc">{t('settings.pluginData.browserPreview')}</p>
  if (error) return <div className="plugin-data-error" role="alert">
    <span>{error}</span>
    <Button size="sm" variant="ghost" disabled={loading} onClick={storage.invalidate}>{t('settings.pluginData.retry')}</Button>
  </div>
  if (!usage) return <div className="pk-loading-state" role="status">{t('settings.pluginData.loading')}</div>
  const total = usage.plugins.reduce((sum, item) => sum + item.total, orphanBytes)
  const disabled = loading || Boolean(operation) || pending
  return <div className="plugin-data-summary" aria-busy={loading}>
    <div className="plugin-data-toolbar">
      <span className="plugin-data-total"><DatabaseIcon size={15} />{t('settings.pluginData.total')} <strong>{formatBytes(total, locale)}</strong></span>
      <span className="desc">{usage.unreadable.length ? t('settings.pluginData.readFailed')
        : t('settings.pluginData.scannedAt', { time: new Date(usage.scannedAt).toLocaleTimeString(locale) })}</span>
      <div className="plugin-data-actions">
        <IconButton label={t('settings.pluginData.exportAll')} icon={<DownloadIcon />}
          disabled={disabled || !usage.plugins.some(item => dataBytes(item) > 0)}
          aria-busy={operation?.type === 'export' && !operation.pluginId} onClick={() => void exportData()} />
        <IconButton label={t('settings.pluginData.clearAll')} icon={<Trash2Icon />} tone="danger"
          disabled={disabled || !usage.plugins.length} aria-busy={operation?.type === 'clear' && !operation.pluginId} onClick={() => void clearData()} />
      </div>
    </div>
    <UsageBreakdown items={usage.plugins} orphanBytes={orphanBytes} />
  </div>
}

function ManagedPlugin({ manager, plugin, item, selected, onSelect, selectable }: {
  manager: Management; plugin: PluginSummary; item?: PluginDataUsageItem
  selected: boolean; onSelect: (checked: boolean) => void; selectable: boolean
}) {
  const { t, locale } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const detailId = useId()
  const { jobs, operation, storage, upgrade, uninstall, exportData, clearData } = manager
  const job = jobs.get(plugin.id)
  const update = hasUpgrade(plugin)
  const repair = plugin.broken && plugin.latestVersion === plugin.version
  const busy = Boolean(operation || job)
  const current = operation?.pluginId === plugin.id ? operation : null
  const dataBusy = busy || storage.loading || Boolean(storage.error)
  const name = plugin.name || plugin.id
  const removeLabel = t(plugin.dev ? 'devConsole.remove' : 'plugin.uninstall')
  const leading = selectable && (update
    ? <Checkbox checked={selected} disabled={busy} aria-label={t('settings.pluginData.select', { name })} onCheckedChange={value => onSelect(value === true)} />
    : <span aria-hidden="true" />)
  const detail = <span title={plugin.id}>
    {plugin.version && `v${plugin.version}`}
    {update && <strong className="plugin-target-version"> → v{plugin.latestVersion}</strong>}
    <span className="plugin-row-id"> · {plugin.id}</span>
  </span>
  const badges = <>
    {plugin.dev && <span className="plugin-data-badge">{t('settings.pluginData.development')}</span>}
    {plugin.broken && <span className="plugin-data-badge">{t('settings.pluginData.damaged')}</span>}
    {plugin.enabled === false && <span className="plugin-data-badge">{t('plugin.disabled')}</span>}
  </>
  return <SettingsPluginRow as="li" plugin={plugin} running={item?.running} leading={leading} detail={detail} badges={badges}>
    <div className="plugin-row-actions">
      {job ? <Button className="plugin-row-progress" size="sm" title={job.step} disabled={!shellApi.openInstallPanel}
        onClick={() => shellApi.openInstallPanel?.()}>
        {job.status === 'queued' ? t('settings.pluginData.queued') : `${job.progress}%`}
      </Button> : (update || repair) && <Button className="plugin-row-upgrade" size="sm" disabled={busy || !shellApi.installMarketPlugin}
        aria-busy={current?.type === 'update'} onClick={() => void upgrade([plugin])}>
        {update && <ArrowUpIcon size={13} />}{t(repair ? 'settings.pluginData.repair' : 'settings.pluginData.upgrade')}
      </Button>}
      {item && <Button className="plugin-row-usage" size="sm" aria-expanded={expanded} aria-controls={expanded ? detailId : undefined}
        aria-label={t('settings.pluginData.details', { name, size: formatBytes(item.total, locale) })} onClick={() => setExpanded(!expanded)}>
        {formatBytes(item.total, locale)} <ChevronRightIcon size={13} />
      </Button>}
      {!plugin.broken && <Button size="sm" className="plugin-row-remove" aria-label={`${removeLabel} ${name}`}
        disabled={busy || (!plugin.dev && !shellApi.uninstallPlugin)} aria-busy={current?.type === 'uninstall'}
        onClick={() => void uninstall(plugin)}>{removeLabel}</Button>}
    </div>
    {expanded && item && <div className="plugin-data-row-details" id={detailId}>
      <UsageBreakdown items={[item]} showCounts />
      <div className="plugin-data-toolbar">
        <span className="desc">{t('settings.pluginData.dataOnly', { size: formatBytes(dataBytes(item), locale) })}
          {item.running && ` · ${t('settings.pluginData.clearRunning')}`}</span>
        <div className="plugin-data-actions">
          <Button size="sm" variant="ghost" disabled={dataBusy || !dataBytes(item)} aria-busy={current?.type === 'export'} onClick={() => void exportData(item)}>
            <DownloadIcon size={13} />{t('settings.pluginData.exportOne')}
          </Button>
          <Button className="plugin-data-clear" size="sm" disabled={dataBusy} aria-busy={current?.type === 'clear'} onClick={() => void clearData(item)}>
            {t('settings.pluginData.clearOne')}
          </Button>
        </div>
      </div>
    </div>}
  </SettingsPluginRow>
}

export function PluginManagementSection() {
  const { t, locale } = useI18n()
  const manager = usePluginManagement()
  const { installed, jobs, storage, checking, operation, marketMessage, actionError, orphans, orphanBytes } = manager
  const [filter, setFilter] = useState<Filter>('installed')
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<Map<string, string>>(() => new Map())
  const byId = useMemo(() => new Map(storage.usage?.plugins.map(item => [item.pluginId, item])), [storage.usage])
  const sorted = useMemo(() => [...installed].sort((a, b) => Number(hasUpgrade(b)) - Number(hasUpgrade(a))
    || (byId.get(b.id)?.total ?? 0) - (byId.get(a.id)?.total ?? 0) || a.name.localeCompare(b.name, locale)), [installed, byId, locale])
  const needle = query.trim().toLowerCase()
  const matches = needle ? sorted.filter(plugin => [plugin.name, plugin.id, plugin.author].some(text => text?.toLowerCase().includes(needle))) : sorted
  const updates = matches.filter(hasUpgrade)
  const rows = filter === 'installed' ? matches : updates
  // 允许分次搜索并勾选。市场换版后旧勾选不会转移到新的升级目标。
  const isSelected = (plugin: PluginSummary) => hasUpgrade(plugin) && !jobs.has(plugin.id) && chosen.get(plugin.id) === plugin.latestVersion
  const selected = sorted.filter(isSelected)
  const targets = selected.length ? selected : updates.filter(plugin => !jobs.has(plugin.id))
  const batchLabel = selected.length ? 'upgradeSelected' : needle ? 'upgradeMatches' : 'upgradeAll'
  const choose = (plugin: PluginSummary, checked: boolean) => setChosen(previous => {
    const next = new Map(previous)
    if (checked && plugin.latestVersion) next.set(plugin.id, plugin.latestVersion)
    else next.delete(plugin.id)
    return next
  })
  return <section className="s-card plugin-data-section" aria-labelledby="plugin-data-title">
    <div className="plugin-data-toolbar plugin-data-header">
      <h2 id="plugin-data-title">{t('settings.pluginData.title')}</h2>
      <div className="plugin-data-actions">
        {jobs.size > 0 && <IconButton label={t('market.installManager')} icon={<DownloadCloudIcon />} onClick={() => shellApi.openInstallPanel?.()} />}
        <Button variant="ghost" size="sm" disabled={checking || Boolean(operation)} aria-busy={checking} onClick={() => void manager.checkUpdates()}>
          {checking ? <span className="enest-runner" aria-hidden="true" /> : <RotateCwIcon size={14} />}{t('settings.pluginData.check')}
        </Button>
        {selected.length > 0 && <IconButton label={t('settings.pluginData.clearSelection')} icon={<XIcon />}
          disabled={Boolean(operation)} onClick={() => setChosen(new Map())} />}
        <Button variant="primary" size="sm" disabled={Boolean(operation) || !targets.length || !shellApi.installMarketPlugin}
          aria-busy={operation?.type === 'update' && !operation.pluginId} onClick={() => void manager.upgrade(targets)}>
          <ArrowUpIcon size={14} />{t(`settings.pluginData.${batchLabel}`)}{targets.length > 0 && <span>{targets.length}</span>}
        </Button>
      </div>
    </div>
    {marketMessage && <p className="desc" role="status">{marketMessage}</p>}
    {actionError && <p className="plugin-data-error" role="alert">{actionError}</p>}
    <StorageSummary manager={manager} />
    <div className="plugin-data-toolbar plugin-data-filter">
      <Segmented<Filter> value={filter} onChange={setFilter} ariaLabel={t('settings.pluginData.filter')} options={[
        { value: 'installed', label: t('settings.pluginData.installed', { count: matches.length }) },
        { value: 'updates', label: t('settings.pluginData.updates', { count: updates.length }) }
      ]} />
      <ExpandSearch value={query} onChange={setQuery}
        label={t('market.searchPlaceholder')} clearLabel={t('common.clearSearch')} />
    </div>
    {rows.length ? <ul className="dev-plugin-list plugin-data-list" data-scrollbar="auto-hide" data-selectable={updates.length > 0 || undefined}>
      {rows.map(plugin => <ManagedPlugin key={plugin.id} manager={manager} plugin={plugin} item={byId.get(plugin.id)}
        selectable={updates.length > 0} selected={isSelected(plugin)} onSelect={checked => choose(plugin, checked)} />)}
    </ul> : <SettingsEmpty icon={<PlugIcon />} title={needle ? t('market.emptySearch')
      : filter === 'updates' ? t('settings.pluginData.noUpdates') : t('settings.pluginData.noPlugins')} />}
    {orphans.length > 0 && <div className="plugin-data-orphans">
      <div className="plugin-data-orphans-head">
        <div>
          <h3>{t('settings.pluginData.orphans')} <span className="plugin-data-badge">{formatBytes(orphanBytes, locale)}</span></h3>
          <p className="desc">{t('settings.pluginData.orphansHint')}</p>
        </div>
        <IconButton label={t('settings.pluginData.clearOrphans')} icon={<Trash2Icon />} tone="danger"
          disabled={Boolean(operation) || storage.loading || Boolean(storage.error) || manager.pending} aria-busy={operation?.type === 'orphans'} onClick={() => void manager.clearOrphans()} />
      </div>
      <ul className="plugin-data-orphan-list" data-scrollbar="auto-hide">
        {orphans.map(orphan => <li key={orphan.relativePath}><code>{orphan.relativePath}</code><span>{formatBytes(orphan.bytes, locale)}</span></li>)}
      </ul>
    </div>}
  </section>
}
