/**
 * 「默认打开方式」把扩展名和协议映射到 manifest.contributes.openWith 的插件声明；
 * 同一类型可关联多个插件，默认插件负责实际打开。下方注册开关关闭的声明不参与候选。
 * 新增映射可选已声明类型或输入扩展名、协议；多个扩展名用空格或逗号分隔，候选取各后缀声明者的交集。
 * 无有效声明时不保存，避免悬空路由。系统默认应用的选择、探测和注册均经可信宿主桥接。
 */
import { IconButton } from '@renderer/components/ui/IconButton'
import { FolderOpenIcon, PlusIcon, SettingsIcon } from '@renderer/components/icons'
import { useI18n } from '@renderer/hooks/useI18n'
import { Card, SettingsEmpty } from '@renderer/themes/default/settings/SettingsFields'
import { DraftRow } from './OpenWithDraftRow'
import { EntrySwitchList, MappedRow } from './OpenWithRows'
import { copy, formatType } from './openWithModel'
import { useOpenWithSettings } from './useOpenWithSettings'

export function DefaultAppsSection() {
  const { t } = useI18n()
  const { data, loading, error, busyKey, drafts, mappedRows, routedKeys, refresh, selectedFor, toggleProvider,
    setDefault, removeMapping, openSystemSettings, addDraft, closeDraft, saveDraft, toggleEntry } = useOpenWithSettings(t)
  const declaredCount = data?.rows.length ?? 0
  const isEmpty = !mappedRows.length && !drafts.length

  return (
    <Card className="open-with-section" title={t(copy + 'title')}
      actions={
        <span className="open-with-head-actions">
          <IconButton side="bottom" label={t(copy + 'addNew')} icon={<PlusIcon />} disabled={loading || !data} onClick={addDraft} />
          <IconButton side="bottom" label={t(copy + 'systemSettings')} icon={<SettingsIcon />} onClick={() => void openSystemSettings()} />
        </span>
      }>
      {loading ? (
        <div className="pk-loading-state" role="status">{t('common.loading')}</div>
      ) : !data ? (
        <p className="desc" role="alert">{error ?? t(copy + 'unavailable')}</p>
      ) : isEmpty ? (
        <SettingsEmpty icon={<FolderOpenIcon />} title={t(copy + 'emptyList')}
          hint={t(copy + 'emptyListHint', { count: String(declaredCount) })} />
      ) : (
        <ul className="open-with-list">
          {mappedRows.map(row => (
            <MappedRow
              key={row.key}
              row={row}
              list={data}
              selected={selectedFor(row)}
              busy={busyKey === row.key}
              onToggle={pluginId => toggleProvider(row, pluginId)}
              onSetDefault={pluginId => {
                const provider = row.providers.find(item => item.pluginId === pluginId)
                void setDefault(row, pluginId, provider?.pluginName ?? pluginId)
              }}
              onRemove={() => void removeMapping(row.key, formatType(row.kind, row.value))}
              onInspect={() => void refresh(row.key)}
            />
          ))}
          {drafts.map(id => (
            <DraftRow
              key={id}
              rows={data.rows}
              routedKeys={routedKeys}
              busy={!!busyKey}
              onCancel={() => closeDraft(id)}
              onSave={(key, pluginId) => saveDraft(id, key, pluginId)}
            />
          ))}
        </ul>
      )}
      {data && (data.entries ?? []).length > 0 && (
        <EntrySwitchList entries={data.entries} busyKey={busyKey} onToggle={(entry, enabled) => void toggleEntry(entry, enabled)} />
      )}
      {error && data && <p className="desc open-with-error" role="alert">{error}</p>}
    </Card>
  )
}
