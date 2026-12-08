// 新增关联时保留未提交的类型与目标组合；无对应提供方时不向宿主发送无效映射。
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { OpenWithKey, OpenWithRow } from '@shared/types/openWith'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Input } from '@renderer/components/ui/Input'
import { Select } from '@renderer/components/ui/Select'
import { CheckIcon, XIcon } from '@renderer/components/icons'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAnchoredPopover } from '@renderer/components/useAnchoredPopover'
import { copy, formatType, joinParts, normalizeTypeValue, pluginGlyph, shapeErrorOf, COMMON_FILE_TYPES, type OpenWithKind, type SaveOutcome } from './openWithModel'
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
  /** 输入框文本：选择已声明类型时为其 value；自定义时为用户原始输入（ext 可含分隔符） */
  const [value, setValue] = useState(() => availableRows[0]?.value ?? '')
  /**
   * 类型类别：有已声明行时跟随它；否则看用户输入——带 `://` 或含协议特征按协议处理，
   * 其余按文件扩展名。不再提供「文件 / 协议」切换按钮，类型由输入内容自己决定。
   */
  const [kind, setKind] = useState<OpenWithKind>(() => availableRows[0]?.kind ?? 'ext')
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

  /**
   * 下拉建议 = 已声明未映射的类型 + 常见文件类型（去重），按当前输入前缀过滤。
   * 常见类型即使没有插件声明也列出来，用户能看到可填的值；选中后由校验提示缺插件。
   */
  const suggestions = useMemo(() => {
    const prefix = normalizedParts[0] ?? ''
    const declared = availableRows.filter(row => row.kind === kind)
    const declaredValues = new Set(declared.map(row => row.value))
    const common = kind === 'ext'
      ? COMMON_FILE_TYPES.filter(value => !declaredValues.has(value)).map(value => ({ value, declared: false }))
      : []
    const declaredHits = declared
      .filter(row => !prefix || row.value.startsWith(prefix))
      .map(row => ({ value: row.value, row, declared: true }))
    const commonHits = common
      .filter(item => !prefix || item.value.startsWith(prefix))
      .map(item => ({ value: item.value, row: undefined, declared: false }))
    // 已声明的排在前面：它们能直接保存，常见类型只是提示可以填什么
    return [...declaredHits, ...commonHits].slice(0, 8)
  }, [availableRows, kind, normalizedParts])

  const chooseSuggestion = (item: { value: string }): void => {
    setValue(item.value)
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

  /**
   * 输入内容决定类别：写了 `://`、或者值本身是已声明的协议名，按协议处理；
   * 其余按文件扩展名。切换只发生在用户真的改变输入时，不会因为建议列表而跳。
   */
  const syncKindFromInput = (raw: string): void => {
    if (raw.includes('://')) { setKind('scheme'); return }
    const normalized = normalizeTypeValue('scheme', raw)
    if (availableRows.some(row => row.kind === 'scheme' && row.value === normalized)) { setKind('scheme'); return }
    setKind('ext')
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
                const next = event.target.value
                setValue(next)
                syncKindFromInput(next)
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
              {suggestions.map(item => (
                <button
                  type="button"
                  key={item.value}
                  role="option"
                  aria-selected={item.value === normalizedParts[0]}
                  onMouseDown={event => { event.preventDefault(); chooseSuggestion(item) }}
                >
                  <span className="mono">{formatType(kind, item.value)}</span>
                  <span className="open-with-suggestion-note">
                    {item.row
                      ? t(copy + 'pluginCount', { count: String(item.row.providers.length) })
                      : t(copy + 'noDeclarationShort')}
                  </span>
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
          <IconButton
            className="open-with-save-btn"
            tone="default"
            label={saving ? t(copy + 'savingShort') : batchKeys.length > 1 ? t(copy + 'saveN', { count: String(batchKeys.length) }) : t(copy + 'save')}
            icon={<CheckIcon size={15} />}
            disabled={!canSave}
            aria-busy={saving}
            onClick={() => void save()}
          />
          <IconButton
            className="open-with-remove"
            label={t(copy + 'cancelNew')}
            icon={<XIcon size={14} />}
            onClick={onCancel}
          />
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
