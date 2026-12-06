// 根据安装任务的阶段和进度渲染列表；关闭已完成结果或中止任务只回传意图，不更改宿主任务。
import { useEffect, useRef, useState } from 'react'
import type { InstallProgressItem } from '@shared/types/install'
import type { InstallPhase } from '@shared/types/ipc/install'
import { AlertIcon, ArrowDownIcon, CheckIcon, ChevronUpIcon } from '@renderer/components/icons'
import { useI18n } from '@renderer/hooks/useI18n'
import { shellApi } from '@renderer/services/shellApi'
import './install.css'

/** 浮层是独立原生表面，不接词典 store：语言由宿主随状态下发，按当前语言取词。 */
export type InstallText = (zh: string, en: string) => string

const PHASE_TEXT: Record<InstallPhase, [string, string]> = {
  clone: ['拉取代码', 'Cloning'],
  dependencies: ['安装依赖', 'Installing dependencies'],
  build: ['构建', 'Building'],
  install: ['安装', 'Installing']
}

/** 展开的日志自动滚到最新一行；只对用户正在看的那一个任务生效。 */
function useLogFollow<T extends HTMLElement>(active: boolean) {
  const ref = useRef<T>(null)
  const activeRef = useRef(active)
  activeRef.current = active
  useEffect(() => {
    const element = ref.current
    // 不用平滑滚动：日志持续追加时平滑动画永远追不上，反而看不到最新行。
    if (activeRef.current && element) element.scrollTop = element.scrollHeight
  })
  return ref
}

function InstallCard({ job, text, onDismiss, onCancel }: {
  job: InstallProgressItem; text: InstallText; onDismiss: (id: string) => void; onCancel: (id: string) => void
}) {
  const terminal = job.status === 'done' || job.status === 'failed'
  const progress = Math.max(0, Math.min(100, job.progress))
  const log = job.log ?? []
  const [expanded, setExpanded] = useState(false)
  // 日志只在用户展开或任务结束时显示；进行中默认收起，保持面板紧凑。
  const showLog = log.length > 0 && (expanded || terminal)
  const logRef = useLogFollow<HTMLPreElement>(showLog)
  const phase = job.phase ? text(...PHASE_TEXT[job.phase]) : text('正在安装插件', 'Installing')
  // 阶段名只在宿主没有给出更具体的步骤时兜底：步骤文字本身就是阶段描述，两者并列会读成「拉取代码拉取仓库」。
  const step = terminal
    ? job.status === 'done' ? text('安装完成，可以开始使用', 'Installed and ready to use')
      : job.error || text('安装失败，请查看日志', 'Installation failed. Check the log.')
    : job.status === 'queued' ? text('等待前面的任务完成', 'Waiting for earlier tasks')
      : job.step || phase
  return <article key={job.id} className={`install-card is-${job.status}`}>
    <div className="install-card-head"><span className="install-card-name" title={job.name}>{job.name}</span>
      <span className="install-card-tools">
        {terminal
          ? <button className="install-dismiss" type="button" aria-label={text(`关闭 ${job.name} 的安装结果`, `Dismiss result for ${job.name}`)} onClick={() => onDismiss(job.id)}>×</button>
          : <><span className="install-card-pct">{job.status === 'queued' ? text('等待中', 'Queued') : `${progress}%`}</span>
            {/* 只有宿主声明可中止的任务才显示取消：拖入的安装包一旦开始解压无法中止，给了按钮只会误导。 */}
            {job.cancellable && onCancel && <button className="install-cancel" type="button" onClick={() => onCancel(job.id)}>{text('取消', 'Cancel')}</button>}</>}
      </span>
    </div>
    <p className="install-card-step" role={job.status === 'failed' ? 'alert' : 'status'}>{step}</p>
    {!terminal && <div className="install-bar" role="progressbar" aria-label={text(`${job.name} 安装进度`, `${job.name} installation progress`)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
      <div className="install-bar-fill" style={{ transform: `scaleX(${progress / 100})` }} />
    </div>}
    {log.length > 0 && <div className="install-card-logwrap">
      <button className="install-card-toggle" type="button" aria-expanded={showLog} onClick={() => setExpanded(value => !value)}>
        {showLog ? text('收起日志', 'Hide log') : text('查看日志', 'Show log')}
      </button>
      {showLog && <pre className="install-card-log" ref={logRef} aria-label={text('安装日志', 'Installation log')}>{log.join('\n')}</pre>}
    </div>}
  </article>
}

/** 任务整体状态：进行中优先，其次失败，最后全部完成。收起后的圆钮按它决定动效。 */
function overallStatus(jobs: InstallProgressItem[]): 'active' | 'failed' | 'done' {
  if (jobs.some(job => job.status === 'active' || job.status === 'queued')) return 'active'
  if (jobs.some(job => job.status === 'failed')) return 'failed'
  return 'done'
}

/**
 * 安装浮层：展开时是完整面板，收起时只剩一个圆钮。
 * 收起是用户的查看偏好：进行中圆钮持续播放下载动效，点它重新展开。
 */
export function InstallProgressList({ jobs, text, onDismiss, onCancel, collapsed = false, onToggle }: {
  jobs: InstallProgressItem[]; text: InstallText; onDismiss: (id: string) => void; onCancel?: (id: string) => void
  collapsed?: boolean; onToggle?: () => void
}) {
  if (!jobs.length) return null
  const status = overallStatus(jobs)
  if (collapsed) {
    const label = status === 'active' ? text('正在安装，点击展开', 'Installing. Click to expand')
      : status === 'failed' ? text('有安装失败，点击查看', 'Some installs failed. Click to view')
        : text('安装完成，点击查看', 'Installed. Click to view')
    return <button type="button" className={`install-fab is-${status}`} aria-label={label} title={label}
      aria-expanded={false} onClick={onToggle}>
      <span className="install-fab-icon" aria-hidden="true">
        {status === 'active' ? <ArrowDownIcon size={14} strokeWidth={2} />
          : status === 'failed' ? <AlertIcon size={14} strokeWidth={2} /> : <CheckIcon size={14} strokeWidth={2} />}
      </span>
      {jobs.length > 1 && <span className="install-fab-count">{jobs.length}</span>}
    </button>
  }
  const active = jobs.filter(job => job.status === 'active' || job.status === 'queued').length
  const collapseLabel = text('收起', 'Collapse')
  return <section className="install-panel" aria-label={text('插件安装进度', 'Plugin installation')}>
    <header className="install-panel-heading"><span className="install-panel-symbol" aria-hidden="true">↧</span>
      <strong>{active ? text('正在安装插件', 'Installing plugins') : text('安装结果', 'Installation results')}</strong>
      <span className="install-panel-count">{active ? text(`${active} 个任务`, `${active} task${active > 1 ? 's' : ''}`) : text(`${jobs.length} 个插件`, `${jobs.length} plugin${jobs.length > 1 ? 's' : ''}`)}</span>
      {onToggle && <button type="button" className="install-collapse" aria-label={collapseLabel} title={collapseLabel}
        aria-expanded={true} onClick={onToggle}><ChevronUpIcon size={14} /></button>}
    </header>
    <div className="install-panel-jobs">
      {jobs.map(job => <InstallCard key={job.id} job={job} text={text} onDismiss={onDismiss}
        onCancel={id => onCancel?.(id)} />)}
    </div>
  </section>
}

/** Browser preview fallback; Electron uses a host-owned surface above plugin Views. */
export function InstallProgressPanel() {
  const { locale } = useI18n()
  const [jobs, setJobs] = useState<InstallProgressItem[]>([])
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const dismiss = (id: string) => setJobs(previous => previous.filter(job => job.id !== id))
  useEffect(() => {
    if (window.enestInstallNative) return
    let alive = true
    let revision = 0
    const off = shellApi.onEvent(payload => {
      if (payload.type === 'install-queue') {
        revision++
        setJobs(previous => [...payload.active, ...payload.waiting].map(job => ({ ...previous.find(item => item.id === job.id), ...job }))
          .concat(previous.filter(job => job.status === 'done' || job.status === 'failed')))
      } else if (payload.type === 'install-progress') {
        revision++
        setJobs(previous => {
          const job: InstallProgressItem = { id: payload.jobId, name: payload.name, status: 'active', progress: payload.progress, step: payload.step,
            ...(payload.phase ? { phase: payload.phase } : {}), ...(payload.cancellable ? { cancellable: true } : {}),
            ...(payload.log ? { log: payload.log } : {}) }
          return previous.some(item => item.id === job.id) ? previous.map(item => item.id === job.id ? job : item) : [...previous, job]
        })
      } else if (payload.type === 'install-result') {
        revision++
        setJobs(previous => [{ id: payload.jobId, name: payload.name, status: payload.ok ? 'done' as const : 'failed' as const,
          progress: payload.ok ? 100 : previous.find(item => item.id === payload.jobId)?.progress ?? 0, error: payload.error, ...(payload.log ? { log: payload.log } : {}) },
        ...previous.filter(item => item.id !== payload.jobId)].slice(0, 16))
        if (payload.ok) timers.current.set(payload.jobId, setTimeout(() => { dismiss(payload.jobId); timers.current.delete(payload.jobId) }, 5000))
      }
    })
    void shellApi.getInstallQueue?.().then(queue => {
      if (alive && revision === 0 && queue) setJobs([...queue.active, ...queue.waiting])
    }).catch(() => {})
    return () => { alive = false; off(); for (const timer of timers.current.values()) clearTimeout(timer); timers.current.clear() }
  }, [])
  // 预览回退运行在主壳文档里，语言取自主壳词典；原生浮层则有宿主下发的语言。
  const text: InstallText = (zh, en) => locale === 'en-US' ? en : zh
  return window.enestInstallNative ? null : <InstallProgressList jobs={jobs} text={text} onDismiss={dismiss} />
}
