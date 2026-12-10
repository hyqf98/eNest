// 环形进度：下载中用它替代图标，画完一圈就是完成。尺寸与 IconButton 对齐，可直接互换位置。
import { type ButtonHTMLAttributes } from 'react'
import { Tooltip } from './Tooltip'
import './ui.css'

export interface CircleProgressButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** 功能名称；同时作为悬停提示和无障碍名称。 */
  label: string
  /** 0–100；夹到范围里，非数字按 0 处理。 */
  progress: number
  /** 完成后换成这个图标（通常是重启/安装）。 */
  doneIcon?: React.ReactElement
  /** 点击行为；完成后（进度 100）才可点。 */
  onClick?: () => void
  side?: 'top' | 'right' | 'bottom' | 'left'
}

const SIZE = 28, STROKE = 2.5, RADIUS = (SIZE - STROKE) / 2, CIRCUMFERENCE = 2 * Math.PI * RADIUS

/**
 * 环形进度按钮：进度未满时画弧，满后把弧收掉换成完成图标。
 * 弧用 stroke-dasharray 表示，只改 dashoffset，不重排布局；
 * 完成态改用 doneIcon 是为了让「可以点了」比「进度 100%」更明确。
 */
export function CircleProgressButton({ label, progress, doneIcon, onClick, side = 'top', className = '', type = 'button', ...props }: CircleProgressButtonProps) {
  const value = Number.isFinite(progress) ? Math.min(100, Math.max(0, progress)) : 0
  const done = value >= 100
  return <Tooltip content={label} side={side}>
    <button {...props} type={type} className={['ui-icon-btn', 'ui-circle-progress', className].filter(Boolean).join(' ')}
      aria-label={label} aria-busy={!done || undefined} data-done={done || undefined}
      disabled={props.disabled ?? !done} onClick={done ? onClick : undefined}>
      {done && doneIcon
        ? <span className="ui-icon-btn-glyph" aria-hidden="true">{doneIcon}</span>
        : <svg className="ui-circle-progress-ring" viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
            <circle className="ui-circle-progress-track" cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} />
            <circle className="ui-circle-progress-value" cx={SIZE / 2} cy={SIZE / 2} r={RADIUS}
              strokeDasharray={CIRCUMFERENCE} strokeDashoffset={CIRCUMFERENCE * (1 - value / 100)} />
          </svg>}
    </button>
  </Tooltip>
}
