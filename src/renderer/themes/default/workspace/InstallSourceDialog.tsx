/**
 * 安装入口对话框：按来源类型分段切换，只呈现当前来源需要的控件。
 * 仓库来源只需地址；文件夹与安装包除手动填写路径外，还可由宿主打开系统选择器。
 * 提交后即关闭，进度与日志由宿主安装浮层呈现。
 */
import { useId, useRef, useState, type FormEvent, type ReactElement } from 'react'
import type { HomeInstallSourceKind } from '@shared/types/home'
import { useI18n } from '@renderer/hooks/useI18n'
import { ArrowRightIcon, CodeIcon, FolderIcon, PackagePlusIcon } from '@renderer/components/icons'
import { Input } from '@renderer/components/ui/Input'
import { Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle, DialogTrigger } from '@renderer/components/ui/Dialog'
import { Portal as DialogPortal } from '@radix-ui/react-dialog'

export interface InstallSourceDialogProps {
  /** 触发按钮；由 Radix 以 asChild 接入，使它同时成为关闭后的焦点归还目标。 */
  children: ReactElement
  /** 本地安装入口直接定位安装包，普通入口仍从仓库开始。 */
  initialTab?: SourceTab
  /** 返回错误文案表示来源未被接受；返回 undefined 表示已入队或用户取消了选择器。 */
  onSubmit: (kind: HomeInstallSourceKind, source?: string) => Promise<string | undefined>
}

/** 分段里的三种来源；仓库只接受地址，另外两种可以打开系统选择器。 */
type SourceTab = Exclude<HomeInstallSourceKind, 'auto'>

/** 打开状态由本组件持有：提交成功后立即关闭，把注意力交还给右上角的安装浮层。
 * 焦点陷阱、Esc 与焦点归还由 Radix Dialog 基于触发按钮提供，本组件不自己管理焦点。 */
export function InstallSourceDialog({ children, onSubmit, initialTab }: InstallSourceDialogProps) {
  const { t } = useI18n()
  const errorId = useId()
  const sourceInput = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<SourceTab>(initialTab ?? 'repository')
  // 三种来源各自保留输入，切换时不丢；错误只属于当前来源。
  const [values, setValues] = useState<Record<SourceTab, string>>({ repository: '', folder: '', package: '' })
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState<'submit' | 'browse' | undefined>()
  const value = values[tab]
  const trimmed = value.trim()

  const switchTab = (next: SourceTab): void => {
    if (pending) return
    setTab(next)
    setError(undefined)
  }

  const submit = async (kind: HomeInstallSourceKind, source?: string): Promise<void> => {
    if (pending) return
    setPending(source === undefined ? 'browse' : 'submit')
    setError(undefined)
    try {
      // 选择器被取消时宿主回传 cancelled，这不是错误：对话框保持打开，等用户继续操作。
      const reason = await onSubmit(kind, source)
      if (reason === 'cancelled') return
      if (reason) { setError(reason); return }
      setOpen(false)
    } finally {
      setPending(undefined)
    }
  }

  const handleInput = (event: FormEvent): void => {
    event.preventDefault()
    if (!trimmed) return
    void submit(tab, trimmed)
  }

  const tabs: Array<{ id: SourceTab; icon: ReactElement; label: string }> = [
    { id: 'repository', icon: <CodeIcon size={15} />, label: t('market.installTabRepository') },
    { id: 'folder', icon: <FolderIcon size={15} />, label: t('market.installTabFolder') },
    { id: 'package', icon: <PackagePlusIcon size={15} />, label: t('market.installTabPackage') }
  ]
  const placeholder = tab === 'repository' ? t('market.installPlaceholder') : t('market.installPathPlaceholder')
  const hint = tab === 'repository' ? t('market.installRepositoryHint') : t('market.installLocalHint')
  const canBrowse = tab !== 'repository'

  return <Dialog open={open} onOpenChange={next => {
    if (pending) return
    if (next && initialTab) switchTab(initialTab)
    setOpen(next)
  }}>
    <DialogTrigger asChild>{children}</DialogTrigger>
    {/* 遮罩与面板必须挂到 body：留在触发按钮所在的标题行里会被该行的层叠上下文困住，盖不住页面其余部分。 */}
    <DialogPortal>
      <DialogOverlay className="install-source-overlay" />
      <DialogContent className="install-source-dialog" aria-describedby={undefined}
        onOpenAutoFocus={event => { event.preventDefault(); sourceInput.current?.focus({ preventScroll: true }) }}>
        <DialogTitle>{t('market.installTitle')}</DialogTitle>
        <DialogDescription>{t('market.installDesc')}</DialogDescription>
        <div className="install-source-tabs" role="tablist" aria-label={t('market.installSourceLabel')}>
          {tabs.map(item => <button key={item.id} type="button" role="tab" className="install-source-tab" aria-selected={tab === item.id}
            title={item.label} disabled={Boolean(pending)} onClick={() => switchTab(item.id)}>
            {item.icon}<span>{item.label}</span>
          </button>)}
        </div>
        <form className="install-source-field" onSubmit={handleInput}>
          {/* 图标按钮画在输入框容器内部：容器负责边框与聚焦环，内层 input 去掉自身边框。 */}
          <div className="install-source-row">
            <Input ref={sourceInput} className="install-source-input" value={value} aria-label={placeholder}
              placeholder={placeholder} onChange={event => setValues(current => ({ ...current, [tab]: event.target.value }))}
              aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
              autoComplete="off" spellCheck={false} disabled={Boolean(pending)} />
            {canBrowse && <button type="button" className="market-icon-btn install-source-browse" disabled={Boolean(pending)}
              title={t('market.installBrowse')} aria-label={t('market.installBrowse')} onClick={() => void submit(tab)}>
              <FolderIcon size={15} />
            </button>}
            <button type="submit" className="market-icon-btn install-source-submit" disabled={Boolean(pending) || !trimmed}
              title={t('market.installAction')} aria-label={t('market.installAction')}>
              <ArrowRightIcon size={15} />
            </button>
          </div>
          {error
            ? <p className="install-source-error" id={errorId} role="alert">{error}</p>
            : <p className="install-source-hint">{hint}</p>}
        </form>
      </DialogContent>
    </DialogPortal>
  </Dialog>
}
