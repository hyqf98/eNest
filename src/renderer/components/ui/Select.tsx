// 把调用方的候选项转换为统一的选择控件，控制值由页面传入，弹层行为由 Radix 接管。
import { useRef, type ReactNode } from 'react'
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
  /**
   * 触发器的最小宽度（像素），写成内联样式。弹层与触发器等宽，所以这个值同时决定弹层能有多窄。
   * 不传时使用样式表里 `.ui-select-trigger` 的 min-width，页面可以在样式表里按使用点覆盖。
   */
  minWidth?: number
  /**
   * 触发器不窄于最长的那个选项，由内容自己撑开，不写死像素。
   * 用于选项都很短、长度接近的下拉（如代理类型）：切换选项时触发器不再忽宽忽窄，
   * 弹层也不会因为触发器太窄而被最小宽度撑到旁边的控件下面。
   * 选项长短差异大的下拉不要开——会把触发器撑到最长的那一项。
   */
  fitOptions?: boolean
}

/**
 * 统一下拉选择：视觉沿用 `.ui-select-*` 体系（app.css / select.css），
 * 键盘导航、type-ahead、焦点管理由 Radix Select 提供（焦点停留在触发器，与旧实现一致）。
 * 弹层为 popper 定位，宽度与触发器相等（select.css 中消费 --radix-select-trigger-width），
 * 因此属性行里弹层不会比控件本身宽；需要更宽时调高 minWidth，触发器与弹层一同变宽。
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
  fitOptions = false,
}: SelectProps<T>) {
  const current = options.find((option) => option.value === value)
  // fitOptions 下每个选项都渲染成一个不可见的占位，格子宽取其中最宽者。
  // 不在脚本里挑「最长的一项」：字符数不等于渲染宽度（四个汉字远宽于 HTTP），交给浏览器量才准。
  const ghosts = fitOptions ? [...new Set([...options.map((option) => option.label), current?.label ?? placeholder ?? value])] : []
  const triggerRef = useRef<HTMLButtonElement>(null)
  /** 这次展开是不是鼠标点开的。关闭时据此决定要不要把焦点还给触发器。 */
  const openedByPointer = useRef(false)
  return (
    <SelectPrimitive.Root value={value} onValueChange={(next) => onChange(next as T)} disabled={disabled}>
      <SelectPrimitive.Trigger
        ref={triggerRef}
        className={`ui-select-trigger${fitOptions ? ' ui-select-fit' : ''}${className ? ` ${className}` : ''}`}
        aria-label={ariaLabel}
        style={minWidth ? { minWidth } : undefined}
        onPointerDown={() => { openedByPointer.current = true }}
        onKeyDown={event => {
          // 只有这些键会展开下拉；用它们打开才算键盘操作，其余按键不改变上次的方式。
          if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown' || event.key === 'ArrowUp') openedByPointer.current = false
        }}
      >
        {/* 同一个网格单元格里放「当前文字」和不可见的「最长选项」：格子宽取两者较宽者，
            触发器于是始终放得下最长选项，而当前文字照常显示。 */}
        {fitOptions ? (
          <span className="ui-select-fit-cell">
            <span className={`ui-select-value${current ? '' : ' is-placeholder'}`}>
              {current?.icon && <span className="ui-select-icon" aria-hidden="true">{current.icon}</span>}
              {current?.label ?? placeholder ?? value}
            </span>
            <span className="ui-select-fit-ghost" aria-hidden="true">
              {/* 所有选项叠在同一个位置：格子宽取最宽者。 */}
              {ghosts.map((label) => <span key={label}>{label}</span>)}
            </span>
          </span>
        ) : (
          <span className={`ui-select-value${current ? '' : ' is-placeholder'}`}>
            {current?.icon && <span className="ui-select-icon" aria-hidden="true">{current.icon}</span>}
            {current?.label ?? placeholder ?? value}
          </span>
        )}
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
          // 鼠标点开的不让 Radix 把焦点程序化还给触发器：浏览器会按「键盘操作」
          // 判成 :focus-visible，在圆角触发器外画一圈 3px 环，看着像残留的矩形高亮。
          // 键盘打开的仍交还焦点，可见焦点环照常保留，键盘用户不会丢位置。
          onCloseAutoFocus={event => {
            if (openedByPointer.current) event.preventDefault()
            else triggerRef.current?.focus()
          }}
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
