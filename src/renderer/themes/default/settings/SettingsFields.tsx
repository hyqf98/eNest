// 设置项共用标签、提示与卡片容器，但字段的业务校验和归属留给各分区。

/** 空列表直接复用分区背景，按钮放在状态播报区域外。 */
export function SettingsEmpty({ icon, title, hint, action }: {
  icon: React.ReactNode
  title: string
  hint?: string
  action?: React.ReactNode
}) {
  return (
    <div className="settings-empty">
      {icon}
      <div role="status">{title}{hint && <p>{hint}</p>}</div>
      {action}
    </div>
  )
}

export function Field({
  label,
  desc,
  className,
  children,
}: {
  label: string
  desc?: string
  /** 附加类名：需要更宽右列的行（并排多个控件）用它区分。 */
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={['field', className].filter(Boolean).join(' ')}>
      <div>
        <div className="label">{label}</div>
        {desc ? <p className="desc">{desc}</p> : null}
      </div>
      {children}
    </div>
  )
}

export function Card({ title, hint, actions, children, className }: { title: string; hint?: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={`s-card${className ? ` ${className}` : ''}`}>
      <div className="s-card-head">
        <h2>{title}</h2>
        {actions}
      </div>
      {hint ? <p className="hint">{hint}</p> : null}
      {children}
    </div>
  )
}
