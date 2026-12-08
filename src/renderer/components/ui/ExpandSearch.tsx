// 图标展开搜索框：平时只有一个搜索图标，点击后输入框从图标左侧展开；用于空间紧张的工具条与标题行。
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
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

/**
 * 收起只由两种操作触发：再点一次图标，或按下 Esc。
 * 不用失焦收起：用户点开列表里的条目、切到别的区域看结果时，输入框不应该突然缩回去，
 * 否则正在生效的过滤条件会被藏起来，列表看着像无故变空。
 */
export function ExpandSearch({ value, onChange, label, clearLabel, width = 220, disabled = false, className = '' }: ExpandSearchProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const inputId = useId()

  /**
   * 展开只看 open，value 不参与判断。外部带进来的关键词不会让控件自动展开
   * （那是调用方的事），也不会因为清空而收起。
   * 收起只有两条路：再点一次图标，或按 Esc。
   */
  const expanded = open && !disabled
  const collapse = () => {
    setOpen(false)
    if (document.activeElement === inputRef.current) inputRef.current?.blur()
  }

  // 由「收起」变为「展开」时把焦点交给输入框；关键词变多导致的展开不抢焦点。
  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  // Esc 收起：输入框里的 Esc 自己处理并阻止冒泡，这里接的是焦点落在图标按钮或空白处的情况。
  useEffect(() => {
    if (!expanded) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (!containerRef.current?.contains(document.activeElement)) return
      event.stopPropagation()
      collapse()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [expanded])

  return (
    <div
      ref={containerRef}
      className={['expand-search', className].filter(Boolean).join(' ')}
      data-open={expanded ? 'true' : 'false'}
      style={{ '--expand-search-width': `${width}px` } as CSSProperties}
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
            // Esc 收起并清空，与点图标一致；停在本控件内，不冒泡成「关闭页面」之类更大的动作。
            if (event.key !== 'Escape') return
            event.stopPropagation()
            onChange('')
            collapse()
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
        aria-label={expanded ? clearLabel : label}
        title={expanded ? clearLabel : label}
        aria-expanded={expanded}
        aria-controls={inputId}
        disabled={disabled}
        // 点图标就是唯一的开关：收起时点开，展开时收起并清空关键词。
        // mousedown 上阻止默认，焦点不落到按钮上，收起后不会留下一个聚焦的图标。
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (!expanded) { setOpen(true); return }
          onChange('')
          collapse()
        }}
      >
        <span className="ui-icon-btn-glyph"><SearchIcon /></span>
      </button>
    </div>
  )
}
