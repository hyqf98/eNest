/**
 * 「默认打开方式」把扩展名和协议映射到 manifest.contributes.openWith 的插件声明；
 * 同一类型可关联多个插件，默认插件负责实际打开。下方注册开关关闭的声明不参与候选。
 * 新增映射可选已声明类型或输入扩展名、协议；多个扩展名用空格或逗号分隔，候选取各后缀声明者的交集。
 * 无有效声明时不保存，避免悬空路由。系统默认应用的选择、探测和注册均经可信宿主桥接。
 */
import { Button } from '@renderer/components/ui/Button'
import { SettingsIcon } from '@renderer/components/icons'
import { useI18n } from '@renderer/hooks/useI18n'
import { Card } from '@renderer/themes/default/settings/SettingsFields'
import { DraftRow } from './OpenWithDraftRow'
import { EntrySwitchList, MappedRow } from './OpenWithRows'
import { copy, formatType } from './openWithModel'
import { useOpenWithSettings } from './useOpenWithSettings'

function PlusIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  )
}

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
          <Button
            variant="ghost"
            className="open-with-icon-btn"
            aria-label={t(copy + 'addNew')}
            title={t(copy + 'addNew')}
            disabled={loading || !data}
            onClick={addDraft}
          >
            <PlusIcon />
          </Button>
          <Button
            variant="ghost"
            className="open-with-icon-btn"
            aria-label={t(copy + 'systemSettings')}
            title={t(copy + 'systemSettings')}
            onClick={() => void openSystemSettings()}
          >
            <SettingsIcon size={16} />
          </Button>
        </span>
      }>
      {loading ? (
        <p className="desc" role="status">{t('common.loading')}</p>
      ) : !data ? (
        <p className="desc" role="alert">{error ?? t(copy + 'unavailable')}</p>
      ) : isEmpty ? (
        <p className="desc">
          {t(copy + 'emptyList', { count: String(declaredCount) })}
        </p>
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
