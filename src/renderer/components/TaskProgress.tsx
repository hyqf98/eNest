// 使用任务实际进度定位跑步小人。总量未知时保留进度条语义，不填入推算的百分比。
import type { CSSProperties } from 'react'

interface TaskProgressProps {
  label: string
  progress?: number
}

export function TaskProgress({ label, progress }: TaskProgressProps) {
  const value = progress !== undefined && Number.isFinite(progress)
    ? Math.min(100, Math.max(0, progress)) : undefined
  return <div className="enest-progress" role="progressbar" aria-label={label}
    aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}
    data-indeterminate={value === undefined || undefined}
    style={value === undefined ? undefined : { '--enest-progress': value + '%' } as CSSProperties} />
}
