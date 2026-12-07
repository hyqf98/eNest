// 把调用方的候选项转换为统一的选择控件，控制值由页面传入，弹层行为由 Radix 接管。
import type { ReactNode } from 'react'
import * as SelectPrimitive from '@radix-ui/react-select'
// 弹层定位规则（.ui-select-pop.ui-select-portal 的宽度与 right:auto）必须由本组件
// 自己引入，不能依赖 ColorPickerField 顺带加载：插件设置页没有 color 字段时那份
// CSS 从不加载，弹层会退回 formWidgets.css 的 position:absolute + left/right:0，
// 在 Radix 的零宽 popper 容器里塌成一条窄条。
import '@renderer/components/select.css'

export interface SelectOption<T extends string> {
  value: T
  label: string
  disabled?: boolean
  /** 选项前的图标元素（如插件图标）；只在提供时渲染，缺省行为与以前一致。 */
  icon?: ReactNode
}

interface SelectProps<T extends string> {
  value: T
  options: SelectOption<T>[]
  onChange: (value: T) => void
  disabled?: boolean
  ariaLabel?: string
  /** 触发器内右侧的浅色提示文案 */
  hint?: string
  /** 值为空字符串时显示的占位文案 */
  placeholder?: string
  className?: string
  minWidth?: number
}

/**
 * 统一下拉选择：视觉沿用 `.ui-select-*` 体系（app.css / select.css），
 * 键盘导航、type-ahead、焦点管理由 Radix Select 提供（焦点停留在触发器，与旧实现一致）。
 * 弹层为 popper 定位，宽度不小于触发器（select.css 中消费 --radix-select-trigger-width）。
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  disabled = false,
  ariaLabel,
  hint,
  placeholder,
  className,
  minWidth,
}: SelectProps<T>) {
  const current = options.find((option) => option.value === value)
  return (
    <SelectPrimitive.Root value={value} onValueChange={(next) => onChange(next as T)} disabled={disabled}>
      <SelectPrimitive.Trigger
        className={`ui-select-trigger${className ? ` ${className}` : ''}`}
        aria-label={ariaLabel}
        style={minWidth ? { minWidth } : undefined}
      >
        <span className={`ui-select-value${current ? '' : ' is-placeholder'}`}>
          {current?.icon && <span className="ui-select-icon" aria-hidden="true">{current.icon}</span>}
          {current?.label ?? placeholder ?? value}
        </span>
        {hint && <span className="ui-select-hint">{hint}</span>}
        <SelectPrimitive.Icon className="ui-select-caret">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          className="ui-select-pop ui-select-portal"
          sideOffset={6}
          collisionPadding={12}
        >
          <SelectPrimitive.Viewport>
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                className="ui-select-option"
              >
                {option.icon && <span className="ui-select-icon" aria-hidden="true">{option.icon}</span>}
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                <span className="ui-select-check" aria-hidden="true">{option.value === value ? '✓' : ''}</span>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
