// 图标展开搜索框：平时只有一个搜索图标，点击后输入框从图标左侧展开；用于空间紧张的工具条与标题行。
import { useEffect, useId, useRef, useState, type CSSProperties, type FocusEvent } from 'react'
import { SearchIcon, XIcon } from '@renderer/components/icons'
import './ui.css'
import './ExpandSearch.css'

export interface ExpandSearchProps {
  value: string
  onChange: (value: string) => void
  /** 无障碍名称与占位文案。 */
  label: string
  /** 清空按钮的无障碍名称。 */
  clearLabel: string
  /** 展开后的输入框宽度（像素）；收起时只占一个图标位。 */
  width?: number
  disabled?: boolean
  className?: string
}

export function ExpandSearch({ value, onChange, label, clearLabel, width = 220, disabled = false, className = '' }: ExpandSearchProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const inputId = useId()

  // 有关键词时保持展开：收起会把还在生效的过滤条件藏起来，列表看着像无故变空。
  const expanded = (open || value.length > 0) && !disabled
  const collapse = () => {
    setOpen(false)
    if (document.activeElement === inputRef.current) inputRef.current?.blur()
  }

  // 由「收起」变为「展开」时把焦点交给输入框；关键词变多导致的展开不抢焦点。
  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  // 焦点离开整个控件且没有关键词时收起。relatedTarget 是焦点去向，用它区分「在控件内部移动」和「真的离开」。
  // React 的 onBlur 对应原生 focusout（会冒泡），所以挂在容器上就能接住子元素的失焦。
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget)) return
    if (!inputRef.current?.value) setOpen(false)
  }

  return (
    <div
      className={['expand-search', className].filter(Boolean).join(' ')}
      data-open={expanded ? 'true' : 'false'}
      style={{ '--expand-search-width': `${width}px` } as CSSProperties}
      onBlur={onBlur}
    >
      {/* 输入区绝对定位在图标左侧：展开时向左长出，图标留在原位。 */}
      <div className="expand-search-field">
        <input
          ref={inputRef}
          id={inputId}
          type="search"
          className="expand-search-input"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          placeholder={label}
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            // Esc 先清空再收起；停在本控件内，不冒泡成「关闭页面」之类更大的动作。
            if (event.key !== 'Escape') return
            event.stopPropagation()
            if (inputRef.current?.value) onChange('')
            else collapse()
          }}
          tabIndex={expanded ? 0 : -1}
        />
        {expanded && value
          ? <button type="button" className="ui-icon-btn expand-search-clear" aria-label={clearLabel} tabIndex={expanded ? 0 : -1}
              onClick={() => { onChange(''); inputRef.current?.focus() }}>
              <span className="ui-icon-btn-glyph"><XIcon /></span>
            </button>
          : null}
      </div>
      <button
        type="button"
        className="ui-icon-btn expand-search-toggle"
        aria-label={label}
        title={label}
        aria-expanded={expanded}
        aria-controls={inputId}
        disabled={disabled}
        // 已展开时再点图标：有关键词就清空，没有就收起。mousedown 上阻止默认，焦点不落到按钮上。
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (!expanded) { setOpen(true); return }
          if (inputRef.current?.value) { onChange(''); inputRef.current?.focus() }
          else collapse()
        }}
      >
        <span className="ui-icon-btn-glyph"><SearchIcon /></span>
      </button>
    </div>
  )
}
