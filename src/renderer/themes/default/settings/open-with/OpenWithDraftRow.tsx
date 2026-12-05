// 新增关联时保留未提交的类型与目标组合；无对应提供方时不向宿主发送无效映射。
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { OpenWithKey, OpenWithRow } from '@shared/types/openWith'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/Input'
import { Select } from '@renderer/components/ui/Select'
import { XIcon } from '@renderer/components/icons'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAnchoredPopover } from '@renderer/components/useAnchoredPopover'
import { copy, formatType, joinParts, normalizeTypeValue, pluginGlyph, shapeErrorOf, type OpenWithKind, type SaveOutcome } from './openWithModel'
import { ProviderList } from './OpenWithRows'

/**
 * 草稿行（紧凑单行布局）：
 * 类型 = 可输入 Combobox（下拉选已声明类型，或手动输入自定义后缀/协议，ext 模式支持
 * 空格/逗号分隔批量录入多个后缀）→ 默认插件下拉（候选=声明该类型且已启用的插件）→ 保存。
 * 关联集合（多选插件）保留在类型命中后的第二行，仅在多插件可选时展示。
 */
export function DraftRow({ rows, routedKeys, busy, onCancel, onSave }: {
  rows: OpenWithRow[]
  routedKeys: Set<string>
  busy: boolean
  onCancel: () => void
  onSave: (key: OpenWithKey, pluginId: string) => Promise<SaveOutcome>
}) {
  const { t } = useI18n()
  const availableRows = useMemo(() => rows.filter(row => !routedKeys.has(row.key)), [routedKeys, rows])
  const [kind, setKind] = useState<OpenWithKind>(() => availableRows[0]?.kind ?? 'ext')
  /** 输入框文本：选择已声明类型时为其 value；自定义时为用户原始输入（ext 可含分隔符） */
  const [value, setValue] = useState(() => availableRows[0]?.value ?? '')
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [defaultId, setDefaultId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const rowRef = useRef<HTMLLIElement>(null)
  const inputWrapRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLSpanElement>(null)
  // 建议浮层渲染到 body：草稿行在滚动列表的最底部，就地绝对定位会被列表容器裁掉
  const popover = useAnchoredPopover(open, inputWrapRef, panelRef, undefined, 288)

  // 解析即去重：保存键、校验与「保存 N 项」文案都基于它，重复输入不能算成多项
  const normalizedParts = useMemo(
    () => Array.from(new Set(normalizeTypeValue(kind, value).split(/[\s,]+/).filter(Boolean))),
    [kind, value]
  )
  /** ext 支持批量：全部形状合法才算命中；scheme 只取单值 */
  const parts = kind === 'ext' ? normalizedParts : normalizedParts.slice(0, 1)
  const shapeError = useMemo(() => {
    for (const part of parts) {
      const error = shapeErrorOf(kind, part, t)
      if (error) return error
    }
    return null
  }, [kind, parts, t])
  const batch = kind === 'ext' && parts.length > 1
  /** 每个后缀对应的声明行；没有插件声明的后缀为 undefined */
  const partRows = useMemo(
    () => parts.map(part => rows.find(row => row.kind === kind && row.value === part)),
    [kind, parts, rows]
  )
  const batchMissing = useMemo(() => {
    if (!batch) return []
    return parts.filter((_part, index) => !partRows[index])
  }, [batch, parts, partRows])
  /**
   * 批量时候选 = 各后缀「已启用声明者」的交集：保存时每个后缀都写同一个默认插件，
   * 所以它必须声明了全部后缀（主进程 route 会逐条校验，否则会出现存一半）。
   * 单后缀时沿用原声明行。
   */
  const matched = useMemo<OpenWithRow | undefined>(() => {
    if (!parts.length) return undefined
    const first = partRows[0]
    if (!first) return undefined
    if (!batch) return first
    if (partRows.some(row => !row)) return undefined
    const common = first.providers.filter(provider => provider.enabled
      && partRows.every(row => row!.providers.some(item => item.pluginId === provider.pluginId && item.enabled)))
    if (!common.length) return undefined
    return { ...first, key: 'ext:' as OpenWithKey, value: '', providers: common, routedPluginId: undefined }
  }, [batch, parts, partRows])
  const hasCommonProvider = !!matched
  const batchKeys = useMemo(() => {
    if (!batch || !hasCommonProvider) return []
    return parts.map(part => `ext:${part}` as OpenWithKey)
  }, [batch, hasCommonProvider, parts])
  const routedBatchKeys = useMemo(
    () => batchKeys.filter(key => routedKeys.has(key)),
    [batchKeys, routedKeys]
  )

  // 新草稿行在列表底部：滚到可见处，避免长列表里看不到
  useEffect(() => {
    rowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [])

  // 候选集合变化后重置：默认全选已启用的声明者，默认项沿用已有路由或第一个
  useEffect(() => {
    const ids = matched ? matched.providers.filter(provider => provider.enabled).map(p => p.pluginId) : []
    setSelected(ids)
    setDefaultId(
      matched?.routedPluginId && ids.includes(matched.routedPluginId) ? matched.routedPluginId : ids[0] ?? null
    )
    setSubmitError(null)
  }, [matched])

  const validationError = ((): string | null => {
    if (!parts.length) return null
    if (shapeError) return shapeError
    if (batchMissing.length) return t(copy + 'batchMissing', { exts: batchMissing.map(part => `.${part}`).join(' ') })
    if (batch) {
      if (partRows.some(row => !row)) return t(copy + 'noDeclaration')
      if (partRows.some(row => !row!.providers.some(provider => provider.enabled))) return t(copy + 'allDisabled')
      if (!hasCommonProvider) return t(copy + 'batchNoCommon')
      if (routedBatchKeys.length) return t(copy + 'someRouted')
      return null
    }
    if (!matched) return t(copy + 'noDeclaration')
    if (!matched.providers.some(provider => provider.enabled)) return t(copy + 'allDisabled')
    if (routedKeys.has(matched.key)) return t(copy + 'alreadyRouted')
    return null
  })()
  const canSave = !!matched && !validationError && !!defaultId && !saving && !busy
  const message = submitError ?? validationError

  /** 下拉建议：已声明未映射的类型，按当前输入前缀过滤 */
  const suggestions = useMemo(() => {
    const prefix = normalizedParts[0] ?? ''
    return availableRows
      .filter(row => row.kind === kind && (!prefix || row.value.startsWith(prefix)))
      .slice(0, 8)
  }, [availableRows, kind, normalizedParts])

  const chooseSuggestion = (row: OpenWithRow): void => {
    setKind(row.kind)
    setValue(row.value)
    setOpen(false)
    setSubmitError(null)
  }

  /** 失焦时把输入归一成「md, png」形式（仅形状全部合法时，避免吞掉用户正在改的错误输入） */
  const normalizeOnBlur = (): void => {
    setOpen(false)
    if (kind !== 'ext' || !parts.length || shapeError) return
    const next = joinParts(parts)
    if (next !== value) setValue(next)
  }

  const save = async (): Promise<void> => {
    if (!canSave || !matched || !defaultId) return
    const targets = batchKeys.length ? batchKeys : [matched.key]
    setSaving(true)
    setSubmitError(null)
    try {
      for (const key of targets) {
        const outcome = await onSave(key, defaultId)
        if (!outcome.ok) {
          setSubmitError(outcome.error ?? t(copy + 'saveFailed'))
          return
        }
      }
    } finally {
      setSaving(false)
    }
  }

  const defaultOptions = useMemo(
    () => (matched?.providers ?? []).filter(provider => provider.enabled)
      .map(provider => ({ value: provider.pluginId, label: provider.pluginName })),
    [matched]
  )
  const defaultChoice = defaultId && defaultOptions.some(option => option.value === defaultId) ? defaultId : ''

  return (
    <li className="open-with-row is-draft" ref={rowRef}>
      <div className="open-with-row-body" role="group" aria-label={t(copy + 'addNew')}>
        <div className="open-with-draft-line">
          <span className="open-with-draft-kind" title={kind === 'ext' ? t(copy + 'fileType') : t(copy + 'schemeType')}>
            {kind === 'ext' ? <span className="open-with-type-affix" aria-hidden="true">.</span> : null}
            <button
              type="button"
              className="open-with-kind-toggle"
              disabled={!!suggestions.length}
              title={suggestions.length ? t(copy + 'followDeclared') : t(copy + 'kindToggle')}
              onClick={() => { setKind(kind === 'ext' ? 'scheme' : 'ext'); setValue(''); setSubmitError(null) }}
            >
              {kind === 'ext' ? t(copy + 'fileKind') : t(copy + 'schemeKind')}
            </button>
          </span>
          <span className="open-with-type-field" ref={inputWrapRef}>
            <Input
              className="open-with-type-input"
              value={value}
              placeholder={kind === 'ext' ? t(copy + 'extPlaceholder') : t(copy + 'schemePlaceholder')}
              aria-label={kind === 'ext' ? t(copy + 'extAria') : t(copy + 'schemeAria')}
              aria-invalid={!!message}
              role="combobox"
              aria-expanded={open}
              aria-autocomplete="list"
              aria-controls="open-with-suggestions"
              onChange={event => {
                setValue(event.target.value)
                setOpen(true)
                setSubmitError(null)
              }}
              onFocus={() => setOpen(true)}
              onBlur={normalizeOnBlur}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  const hit = suggestions[0]
                  if (open && hit && hit.value !== normalizedParts[0]) {
                    event.preventDefault()
                    chooseSuggestion(hit)
                  } else if (canSave) {
                    event.preventDefault()
                    void save()
                  }
                } else if (event.key === 'Escape' && open) {
                  event.stopPropagation()
                  setOpen(false)
                }
              }}
            />
            {kind === 'scheme' && <span className="open-with-type-affix" aria-hidden="true">://</span>}
          </span>
          {open && suggestions.length > 0 && createPortal(
            <span
              ref={panelRef}
              className="open-with-suggestions open-with-suggestions-portal"
              id="open-with-suggestions"
              role="listbox"
              aria-label={t(copy + 'pickType')}
              style={popover}
              onMouseDown={event => event.preventDefault()}
            >
              {suggestions.map(row => (
                <button
                  type="button"
                  key={row.key}
                  role="option"
                  aria-selected={row.value === normalizedParts[0]}
                  onMouseDown={event => { event.preventDefault(); chooseSuggestion(row) }}
                >
                  <span className="mono">{formatType(row.kind, row.value)}</span>
                  <span className="open-with-suggestion-note">{t(copy + 'pluginCount', { count: String(row.providers.length) })}</span>
                </button>
              ))}
            </span>,
            document.body
          )}
          <Select
            value={defaultChoice}
            ariaLabel={t(copy + 'defaultPlugin')}
            className="open-with-default-select"
            placeholder={defaultOptions.length ? t(copy + 'pickDefault') : t(copy + 'noPlugins')}
            options={defaultOptions}
            disabled={!defaultOptions.length || saving}
            onChange={next => { setDefaultId(next); setSubmitError(null) }}
          />
          <Button
            size="sm"
            variant="primary"
            className="open-with-save-btn"
            onClick={() => void save()}
            disabled={!canSave}
          >
            {saving ? t(copy + 'savingShort') : batchKeys.length > 1 ? t(copy + 'saveN', { count: String(batchKeys.length) }) : t(copy + 'save')}
          </Button>
          <Button
            variant="ghost"
            className="open-with-icon-btn open-with-remove"
            aria-label={t(copy + 'cancelNew')}
            title={t(copy + 'cancelNew')}
            onClick={onCancel}
          >
            <XIcon size={14} />
          </Button>
        </div>

        {matched && matched.providers.length > 1 && (
          <div className="open-with-draft-extra">
            <span className="open-with-draft-extra-label">{t(copy + 'alsoAssociate')}</span>
            <ProviderList
              providers={matched.providers}
              selected={selected}
              defaultId={defaultId ?? undefined}
              disabled={saving}
              selectable
              onToggle={pluginId => {
                setSubmitError(null)
                setSelected(prev => {
                  const next = prev.includes(pluginId) ? prev.filter(id => id !== pluginId) : [...prev, pluginId]
                  if (!next.length) return prev
                  if (!defaultId || !next.includes(defaultId)) setDefaultId(next[0])
                  return next
                })
              }}
              onSetDefault={pluginId => {
                setSubmitError(null)
                setSelected(prev => (prev.includes(pluginId) ? prev : [...prev, pluginId]))
                setDefaultId(pluginId)
              }}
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
        )}

        {message && <p className="open-with-note is-error" role="alert">{message}</p>}
      </div>
    </li>
  )
}
