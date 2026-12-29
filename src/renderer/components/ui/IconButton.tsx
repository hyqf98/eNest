// 图标按钮：只放图标，功能名称经工具提示与无障碍名称给出；边框与底色只在悬停时出现。
import { forwardRef, type ButtonHTMLAttributes, type ReactElement } from 'react'
import { Tooltip } from './Tooltip'
import './ui.css'

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** 功能名称；同时作为悬停提示和无障碍名称，必填以免出现没有说明的图标。 */
  label: string
  /** 图标元素；尺寸由按钮统一规定，调用方不必自己设。 */
  icon: ReactElement
  /** 危险操作：悬停时用警示色。 */
  tone?: 'default' | 'danger'
  /** 提示出现在哪一侧；默认在上方。 */
  side?: 'top' | 'right' | 'bottom' | 'left'
}

/**
 * 转发 ref 并把其余属性交给内部的 <button>：本组件可以直接作为 Radix 的 asChild 触发器
 * （如 DropdownMenuTrigger），那些组件靠 ref 拿到真实按钮来定位弹层与绑定事件。
 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, tone = 'default', side = 'top', className = '', type = 'button', ...props }, ref
) {
  const busy = props['aria-busy'] === true || props['aria-busy'] === 'true'
  return (
    <Tooltip content={label} side={side}>
      <button {...props} ref={ref} type={type} className={['ui-icon-btn', className].filter(Boolean).join(' ')} aria-label={label} data-tone={tone}>
        {busy ? <span className="enest-runner" aria-hidden="true" />
          : <span className="ui-icon-btn-glyph" aria-hidden="true">{icon}</span>}
      </button>
    </Tooltip>
  )
})
