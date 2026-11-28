/**
 * DefaultAppsSection — 设置里的「默认打开方式」管理
 *
 * 呈现：一张映射列表，每行是「类型（.ext / scheme://）→ 关联插件」。
 *  - 关联插件就是声明了该类型的插件（manifest.contributes.openWith），同一类型可关联多个；
 *  - 标「默认」的那个负责实际打开，落库为设置段 openWith 的路由（routeOpenWith）；
 *  - 行尾 × 移除整条映射；标题右侧 + 新增草稿行，齿轮图标进系统默认应用设置。
 *  - 每行点开「系统默认」可对该类型做检测/一键申请（getOpenWithList(key) 单类型探测）。
 *
 * 新增：草稿行里选插件已声明的类型（或自定义输入扩展名 / 协议名）→ 勾选要关联的插件 →
 * 指定默认 → 保存。没有插件声明的类型无法保存，避免产生悬空路由。
 * 文件类型支持一次填多个（空格或逗号分隔），回显统一为逗号分隔；候选插件取各后缀声明者的交集。
 * 卡片底部「可注册的打开方式」按清单声明项逐条开关；关闭的声明项不再作为任何类型的候选。
 * 模块隔离：只经 shellApi 的 open-with 通道，不触碰主进程内部状态。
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
