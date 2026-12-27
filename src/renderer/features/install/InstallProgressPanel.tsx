// 根据安装任务的阶段和进度渲染列表；关闭面板或清除历史只回传意图，不更改宿主任务。
import { useEffect, useRef, useState } from 'react'
import type { InstallProgressItem } from '@shared/types/install'
import type { InstallPhase } from '@shared/types/ipc/install'
import { DownloadIcon, XIcon } from '@renderer/components/icons'
import { useI18nStore } from '@renderer/i18n/locale'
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
  // 日志默认全部收起，包括已结束的任务：卡片保持紧凑，想看过程再点开。
  const showLog = log.length > 0 && expanded
  const logRef = useLogFollow<HTMLPreElement>(showLog)
  const phase = job.phase ? text(...PHASE_TEXT[job.phase]) : text('正在安装插件', 'Installing')
  const dismissLabel = text(`从历史中移除 ${job.name}`, `Remove ${job.name} from history`)
  // 阶段名只在宿主没有给出更具体的步骤时兜底：步骤文字本身就是阶段描述，两者并列会读成「拉取代码拉取仓库」。
  const step = terminal
    ? job.status === 'done' ? text('安装完成，可以开始使用', 'Installed and ready to use')
      : job.error || text('安装失败，请查看日志', 'Installation failed. Check the log.')
    : job.status === 'queued' ? text('等待前面的任务完成', 'Waiting for earlier tasks')
      : job.step || phase
  return <article key={job.id} className={`install-card is-${job.status}`}>
    <div className="install-card-head">
      {/* 有图标就显示图标，没有就留出同样大小的空位，卡片左侧始终对齐。 */}
      <span className="install-card-icon" aria-hidden="true">
        {job.icon ? <img src={job.icon} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false} /> : null}
      </span>
      <span className="install-card-body">
        <span className="install-card-name" title={job.name}>{job.name}</span>
        <span className="install-card-step" role={job.status === 'failed' ? 'alert' : 'status'}>{step}</span>
      </span>
      <span className="install-card-tools">
        {terminal
          ? <button className="install-dismiss" type="button" aria-label={dismissLabel} title={dismissLabel} onClick={() => onDismiss(job.id)}>×</button>
          : <><span className="install-card-pct">{job.status === 'queued' ? text('等待中', 'Queued') : `${progress}%`}</span>
            {/* 只有宿主声明可中止的任务才显示取消：拖入的安装包一旦开始解压无法中止，给了按钮只会误导。 */}
            {job.cancellable && onCancel && <button className="install-cancel" type="button" onClick={() => onCancel(job.id)}>{text('取消', 'Cancel')}</button>}</>}
      </span>
    </div>
    {!terminal && <div className="install-bar" role="progressbar" aria-label={text(`${job.name} 下载与安装进度`, `${job.name} download and install progress`)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
      <div className="install-bar-fill" style={{ transform: `scaleX(${progress / 100})` }} />
    </div>}
    {log.length > 0 && <div className="install-card-logwrap">
      <button className="install-card-toggle" type="button" aria-expanded={showLog} onClick={() => setExpanded(value => !value)}>
        {showLog ? text('收起日志', 'Hide log') : text('查看日志', 'Show log')}
      </button>
      {showLog && <pre className="install-card-log" ref={logRef} aria-label={text('下载与安装日志', 'Download and install log')}>{log.join('\n')}</pre>}
    </div>}
  </article>
}

/**
 * 下载与安装管理面板：进行中的任务显示进度与日志，已结束的任务作为历史保留。
 * 关闭只隐藏视图，任务与历史由宿主继续持有。
 */
export function InstallProgressList({ jobs, text, onDismiss, onCancel, onClear, onHide }: {
  jobs: InstallProgressItem[]; text: InstallText; onDismiss: (id: string) => void; onCancel?: (id: string) => void
  onClear?: () => void; onHide?: () => void
}) {
  const active = jobs.filter(job => job.status === 'active' || job.status === 'queued').length
  const ended = jobs.filter(job => job.status === 'done' || job.status === 'failed').length
  const heading = text('下载与安装管理', 'Downloads & installs')
  const clearLabel = text('清除已结束的记录', 'Clear finished downloads and installs')
  const closeLabel = text('关闭下载与安装管理', 'Close downloads & installs')
  return <section className="install-panel" aria-label={heading}>
    <header className="install-panel-heading">
      <DownloadIcon className="install-panel-symbol" size={16} />
      <strong title={heading}>{heading}</strong>
      <span className="install-panel-count">{active ? text(`${active} 个任务`, `${active} task${active > 1 ? 's' : ''}`) : text(`${ended} 条记录`, `${ended} record${ended === 1 ? '' : 's'}`)}</span>
      {/* 标题行操作全部图标化：文字按钮在小面板里抢宽度，功能名交给悬停提示。 */}
      {ended > 0 && onClear && (
        <button type="button" className="install-icon-btn" aria-label={clearLabel} title={clearLabel} onClick={onClear}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 11v6" /><path d="M14 11v6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          </svg>
        </button>
      )}
      {onHide && (
        <button type="button" className="install-icon-btn" aria-label={closeLabel} title={closeLabel} onClick={onHide}>
          <XIcon size={14} />
        </button>
      )}
    </header>
    <div className="install-panel-jobs">
      {jobs.length === 0
        ? <p className="install-empty">{text('暂无下载或安装记录。', 'No downloads or installs yet.')}</p>
        : jobs.map(job => <InstallCard key={job.id} job={job} text={text} onDismiss={onDismiss}
          onCancel={id => onCancel?.(id)} />)}
    </div>
  </section>
}

/** Browser preview fallback; Electron uses a host-owned surface above plugin Views. */
export function InstallProgressPanel() {
  const locale = useI18nStore(state => state.locale)
  const [jobs, setJobs] = useState<InstallProgressItem[]>([])
  const dismiss = (id: string) => setJobs(previous => previous.filter(job => job.id !== id))
  const clear = () => setJobs(previous => previous.filter(job => job.status === 'active' || job.status === 'queued'))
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
          const existing = previous.find(item => item.id === payload.jobId)
          const job: InstallProgressItem = { id: payload.jobId, name: payload.name, status: 'active', progress: payload.progress, step: payload.step,
            ...(payload.phase ? { phase: payload.phase } : {}), ...(payload.cancellable ? { cancellable: true } : {}),
            // 图标只随队列快照下发；整条覆盖时保留已有的，否则进行中卡片的图标会消失。
            ...(existing?.icon ? { icon: existing.icon } : {}),
            ...(payload.log ? { log: payload.log } : {}) }
          return existing ? previous.map(item => item.id === job.id ? job : item) : [...previous, job]
        })
      } else if (payload.type === 'install-result') {
        revision++
        // 与宿主浮层同一口径：已结束任务作为历史保留，只按条数上限丢弃最早的记录。
        setJobs(previous => {
          const icon = payload.icon ?? previous.find(item => item.id === payload.jobId)?.icon
          return [{ id: payload.jobId, name: payload.name, status: payload.ok ? 'done' as const : 'failed' as const,
            progress: payload.ok ? 100 : previous.find(item => item.id === payload.jobId)?.progress ?? 0,
            ...(payload.error ? { error: payload.error } : {}),
            ...(payload.pluginId ? { pluginId: payload.pluginId } : {}),
            ...(icon ? { icon } : {}),
            ...(payload.log ? { log: payload.log } : {}) },
          ...previous.filter(item => item.id !== payload.jobId)].slice(0, 20)
        })
      }
    })
    void shellApi.getInstallQueue?.().then(queue => {
      if (alive && revision === 0 && queue) setJobs([...queue.active, ...queue.waiting])
    }).catch(() => {})
    return () => { alive = false; off() }
  }, [])
  // 预览回退运行在主壳文档里，语言取自主壳词典；原生浮层则有宿主下发的语言。
  const text: InstallText = (zh, en) => locale === 'en-US' ? en : zh
  // 预览没有原生浮层可开关，只在有任务时顺带渲染，避免空面板常驻在页面右上角。
  return window.enestInstallNative || !jobs.length ? null : <InstallProgressList jobs={jobs} text={text} onDismiss={dismiss} onClear={clear} />
}
