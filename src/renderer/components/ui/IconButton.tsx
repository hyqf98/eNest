// 图标按钮：只放图标，功能名称经工具提示与无障碍名称给出；边框与底色只在悬停时出现。
import type { ReactElement } from 'react'
import { Tooltip } from './Tooltip'
import './ui.css'

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** 功能名称；同时作为悬停提示和无障碍名称，必填以免出现没有说明的图标。 */
  label: string
  /** 图标元素；尺寸由按钮统一规定，调用方不必自己设。 */
  icon: ReactElement
  /** 危险操作：悬停时用警示色。 */
  tone?: 'default' | 'danger'
  /** 提示出现在哪一侧；默认在上方。 */
  side?: 'top' | 'right' | 'bottom' | 'left'
}

export function IconButton({ label, icon, tone = 'default', side = 'top', className = '', type = 'button', ...props }: IconButtonProps) {
  return (
    <Tooltip content={label} side={side}>
      <button {...props} type={type} className={['ui-icon-btn', className].filter(Boolean).join(' ')} aria-label={label} data-tone={tone}>
        <span className="ui-icon-btn-glyph" aria-hidden="true">{icon}</span>
      </button>
    </Tooltip>
  )
}
