/**
 * 安装入口对话框：按来源类型分段切换，只呈现当前来源需要的控件。
 * 仓库来源只需地址；文件夹与安装包除手动填写路径外，还可由宿主打开系统选择器。
 * 提交后即关闭，进度与日志由宿主安装浮层呈现。
 */
import { useId, useRef, useState, type FormEvent, type ReactElement } from 'react'
import type { HomeInstallSourceKind } from '@shared/types/home'
import { useI18n } from '@renderer/hooks/useI18n'
import { ArrowRightIcon, CodeIcon, DownloadIcon, FolderIcon, PackagePlusIcon } from '@renderer/components/icons'
import { Input } from '@renderer/components/ui/Input'
import { IconButton } from '@renderer/components/ui/IconButton'
import { DialogContent, DialogDescription, DialogOverlay, DialogTitle } from '@renderer/components/ui/Dialog'
import { Portal as DialogPortal } from '@radix-ui/react-dialog'
import type { DefaultWorkspaceController } from './WorkspaceController'
import './installSource.css'

type SourceTab = Exclude<HomeInstallSourceKind, 'auto'>

// 两页共享顶栏触发器。用户打开后才加载来源表单及样式，关闭时由对话框恢复焦点。
export default function InstallSourceDialog({ initialTab, controller, onClose }: {
  initialTab: SourceTab
  controller: Pick<DefaultWorkspaceController, 'installSource' | 'openInstallPanel'>
  onClose: () => void
}) {
  const { t } = useI18n()
  const errorId = useId()
  const sourceInput = useRef<HTMLInputElement>(null)
  const [tab, setTab] = useState<SourceTab>(initialTab)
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
      const reason = await controller.installSource(kind, source)
      if (reason === 'cancelled') return
      if (reason) { setError(reason); return }
      onClose()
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

  return <DialogPortal>
    <DialogOverlay className="install-source-overlay" />
    <DialogContent className="install-source-dialog"
      onEscapeKeyDown={event => { if (pending) event.preventDefault() }}
      onInteractOutside={event => { if (pending) event.preventDefault() }}
      onOpenAutoFocus={event => { event.preventDefault(); sourceInput.current?.focus({ preventScroll: true }) }}>
      <div className="install-source-head">
        <DialogTitle>{t('market.installTitle')}</DialogTitle>
        <IconButton label={t('market.installManager')} icon={<DownloadIcon />} disabled={Boolean(pending)}
          onClick={() => { onClose(); controller.openInstallPanel() }} />
      </div>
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
          {canBrowse && <IconButton label={t('market.installBrowse')} icon={<FolderIcon />} disabled={Boolean(pending)}
            aria-busy={pending === 'browse'} onClick={() => void submit(tab)} />}
          <IconButton type="submit" className="install-source-submit" label={t('market.installAction')} icon={<ArrowRightIcon />}
            aria-busy={pending === 'submit'} disabled={Boolean(pending) || !trimmed} />
        </div>
        {error
          ? <p className="install-source-error" id={errorId} role="alert">{error}</p>
          : <p className="install-source-hint">{hint}</p>}
      </form>
    </DialogContent>
  </DialogPortal>
}
