// 登记列表区分提供方、实际映射与可禁用入口；同一插件可有多个独立声明。
import { useMemo } from 'react'
import type { OpenWithEntryRow, OpenWithListResult, OpenWithRow } from '@shared/types/openWith'
import { Button } from '@renderer/components/ui/Button'
import { Checkbox } from '@renderer/components/ui/Checkbox'
import { Switch } from '@renderer/components/ui/Switch'
import { PluginIcon } from '@renderer/components/PluginIcon'
import { XIcon } from '@renderer/components/icons'
import { useI18n } from '@renderer/hooks/useI18n'
import { copy, formatType, pluginGlyph, statusLabel, statusTone, type OpenWithProvider } from './openWithModel'

/**
 * 关联插件列表：声明了该类型的插件全部列出（同一类型可关联多个）。
 * selectable 时显示勾选框（草稿行用于挑出要保留的关联）；否则只展示并可切换默认。
 * 默认项标「默认」且不可取消勾选，避免出现没有默认的关联集合。
 */
export function ProviderList({ providers, defaultId, selected, disabled, selectable = false, onToggle, onSetDefault, labels }: {
  providers: OpenWithProvider[]
  defaultId?: string
  selected?: string[]
  disabled: boolean
  selectable?: boolean
  onToggle?: (pluginId: string) => void
  onSetDefault: (pluginId: string) => void
  labels: { setDefault: string; isDefault: string; off: string; toggleFirst: string; associate: string; list: string }
}) {
  return (
    <ul className="open-with-providers" aria-label={labels.list}>
      {providers.map(provider => {
        const isDefault = provider.pluginId === defaultId
        const checked = !selectable || (selected ?? []).includes(provider.pluginId)
        return (
          <li
            key={provider.pluginId}
            className={`open-with-provider${isDefault ? ' is-default' : ''}${provider.enabled ? '' : ' is-off'}`}
          >
            {selectable && (
              <Checkbox
                checked={checked}
                disabled={disabled || !provider.enabled || isDefault}
                title={isDefault ? labels.toggleFirst : undefined}
                aria-label={`${labels.associate} ${provider.pluginName}`}
                onCheckedChange={() => onToggle?.(provider.pluginId)}
              />
            )}
            <PluginIcon
              slot="tab"
              size={18}
              src={provider.icon}
              glyph={pluginGlyph(provider)}
              style={provider.color ? { background: provider.color } : undefined}
            />
            <span className="open-with-provider-name" title={provider.pluginName}>{provider.pluginName}</span>
            {isDefault ? (
              <span className="open-with-primary">{labels.isDefault}</span>
            ) : !provider.enabled ? (
              <span className="open-with-provider-note">{labels.off}</span>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                className="open-with-default-btn"
                disabled={disabled}
                aria-label={`${labels.setDefault} ${provider.pluginName}`}
                onClick={() => onSetDefault(provider.pluginId)}
              >
                {labels.setDefault}
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** 已保存的映射行：展示全部声明插件 + 行内系统默认状态/操作 */
export function MappedRow({ row, list, busy, selected, onToggle, onSetDefault, onRemove, onInspect }: {
  row: OpenWithRow
  list: OpenWithListResult
  busy: boolean
  selected: string[]
  onToggle: (pluginId: string) => void
  onSetDefault: (pluginId: string) => void
  onRemove: () => void
  onInspect: () => void
}) {
  const { t } = useI18n()
  const current = row.providers.find(provider => provider.routed)
  const enabledCount = row.providers.filter(provider => provider.enabled).length
  const label = formatType(row.kind, row.value)
  const inspected = list.inspectedKey === row.key
  const desc = [
    current ? t(copy + 'currentOpens', { name: current.pluginName }) : t(copy + 'noDefaultYet'),
    t(copy + 'pluginsCanHandle', { count: String(enabledCount) }),
  ].join(' · ')

  return (
    <li className="open-with-row">
      <div className="open-with-row-body open-with-row-body--oneline" role="group" aria-label={`${label} ${t(copy + 'title')}`}>
        <div className="open-with-type-cell">
          <div className="open-with-type-line">
            <span className="open-with-type">{label}</span>
            {/* 系统状态检测仅安装版可用：开发环境下胶囊置灰，只标「系统状态」，不显示环境说明 */}
            <button type="button" className={`open-with-chip open-with-chip--${statusTone(row)}`} onClick={onInspect}
              title={list.packaged ? t(copy + 'inspect') : t(copy + 'systemStatus')} disabled={!list.packaged}>
              {!list.packaged ? t(copy + 'systemStatus') : inspected ? statusLabel(row, t) : t(copy + 'inspect')}
            </button>
          </div>
          <p className="open-with-row-desc">{desc}</p>
        </div>
        <div className="open-with-provider-cell">
          <ProviderList
            providers={row.providers}
            defaultId={current?.pluginId}
            selected={selected}
            disabled={busy}
            selectable
            onToggle={onToggle}
            onSetDefault={onSetDefault}
            labels={{
              setDefault: t(copy + 'setDefault'),
              isDefault: t(copy + 'isDefault'),
              off: t(copy + 'disabledPlugin'),
              toggleFirst: t(copy + 'toggleFirst'),
              associate: t(copy + 'associate'),
              list: t(copy + 'plugin'),
            }}
          />
        </div>
        <Button
          variant="ghost"
          className="open-with-icon-btn open-with-remove"
          aria-label={`${t(copy + 'removeFor')} ${label}`}
          title={t(copy + 'remove')}
          disabled={busy}
          onClick={onRemove}
        >
          <XIcon size={14} />
        </Button>
      </div>
    </li>
  )
}

/**
 * 可注册的打开方式：按清单声明项逐条开关。关闭后该声明项声明的类型不再由这个插件
 * 处理（设置页候选、保存校验、双击打开三处同步生效）；重新启用即恢复。
 * 插件整体被停用时条目置灰。运行时登记没有声明项粒度，不在此列出。
 */
export function EntrySwitchList({ entries, busyKey, onToggle }: {
  entries: OpenWithEntryRow[]
  busyKey: string | null
  onToggle: (entry: OpenWithEntryRow, enabled: boolean) => void
}) {
  const { t } = useI18n()
  const groups = useMemo(() => {
    const map = new Map<string, { plugin: OpenWithEntryRow; items: OpenWithEntryRow[] }>()
    for (const entry of entries) {
      const group = map.get(entry.pluginId)
      if (group) group.items.push(entry)
      else map.set(entry.pluginId, { plugin: entry, items: [entry] })
    }
    return Array.from(map.values())
  }, [entries])

  return (
    <div className="open-with-entries">
      <p className="open-with-entries-title">{t(copy + 'entriesTitle')}</p>
      <p className="open-with-entries-desc">{t(copy + 'entriesDesc')}</p>
      <ul className="open-with-entry-list">
        {groups.map(({ plugin, items }) => items.map(entry => {
          const id = `${entry.pluginId}/${entry.entryId}`
          const title = entry.label || entry.targets.map(target => target.endsWith('://') ? target : `.${target}`).join(', ')
          const detail = entry.targets.length ? entry.targets.map(target => target.endsWith('://') ? target : `.${target}`).join(', ') : ''
          return (
            <li key={id} className={`open-with-entry${entry.pluginEnabled ? '' : ' is-off'}`}>
              <PluginIcon
                slot="tab"
                size={18}
                src={entry.icon}
                glyph={entry.glyph ?? Array.from(entry.pluginName)[0] ?? '?'}
                style={entry.color ? { background: entry.color } : undefined}
              />
              <span className="open-with-entry-text">
                <span className="open-with-entry-label">
                  {title}
                  {entry.label && <span className="open-with-entry-plugin">{plugin.pluginName}</span>}
                </span>
                {entry.label && detail && <span className="open-with-entry-targets">{detail}</span>}
              </span>
              <Switch
                checked={entry.enabled}
                disabled={!entry.pluginEnabled || busyKey === id}
                aria-label={`${t(copy + 'entryToggle')} ${plugin.pluginName} ${title}`}
                onCheckedChange={next => onToggle(entry, next)}
              />
            </li>
          )
        }))}
      </ul>
    </div>
  )
}
