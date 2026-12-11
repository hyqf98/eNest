// 按插件及入口管理快捷键；冲突、录制和注册结果交给统一快捷键链路。
// 每条绑定压成一行：组合键、启动位置、状态、开关、图标操作。
// 点组合键就在原位录制（与小窗口的「自定义组合键」一致），不再展开一张表单。
import { useEffect, useRef, useState } from 'react'
import type { PluginShortcutBinding, PluginShortcutInput, PluginShortcutState, PluginShortcutsSnapshot } from '@shared/types/shortcuts'
import { shellApi } from '@renderer/services/shellApi'
import { notify } from '@renderer/features/notification/notifyService'
import { useShellStore } from '@renderer/stores/shellStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { ShortcutRecorder } from './ShortcutRecorder'
import { PluginIcon } from '@renderer/components/PluginIcon'
import { formatAccelerator } from './shortcutCapture'
import { useShortcutProbe } from './useShortcutProbe'
import { ShortcutProbeFeedback, useDescribeShortcutProbe } from './ShortcutProbeFeedback'
import { Switch } from '@renderer/components/ui/Switch'
import { Segmented } from '@renderer/components/ui/Segmented'
import { ExpandSearch } from '@renderer/components/ui/ExpandSearch'
import { IconButton } from '@renderer/components/ui/IconButton'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@renderer/components/ui/DropdownMenu'
import { PencilIcon, PlusIcon, Trash2Icon, XIcon, CheckIcon } from '@renderer/components/icons'

/**
 * `forced` is a host-granted authorization and never travels back from the page.
 * `origin`/`code` are manifest-owned too: the page may toggle or rebind, but it must not
 * be able to claim or drop ownership, so both are stripped before saving.
 */
function toInput(binding: PluginShortcutBinding): PluginShortcutInput {
  const { forced: _granted, origin: _origin, code: _code, ...input } = binding
  return input
}

function toggleEnabled(binding: PluginShortcutBinding, enabled: boolean): PluginShortcutInput {
  return { ...toInput(binding), enabled }
}

export function PluginShortcutSettings() {
  const { t } = useI18n()
  const describeShortcutProbe = useDescribeShortcutProbe()
  const plugins = useShellStore(state => state.plugins)
  const filter = useShellStore(state => state.shortcutPluginFilter)
  const setFilter = useShellStore(state => state.setShortcutPluginFilter)
  const [snapshot, setSnapshot] = useState<PluginShortcutsSnapshot>({ bindings: [], states: [], runtime: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<PluginShortcutInput | null>(null)
  const [draftError, setDraftError] = useState('')
  const [recording, setRecording] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  /** 进入原位编辑时是否立刻开始录制：点组合键为真，点键盘图标为假。 */
  const [autoRecord, setAutoRecord] = useState(false)
  const [query, setQuery] = useState('')
  const busy = useRef(false)
  const request = useRef(0)
  const groupRefs = useRef(new Map<string, HTMLElement>())
  const installed = plugins.filter(plugin => plugin.installed)
  const draftProbe = useShortcutProbe(draft?.accelerator ?? '', recording, 'plugin', draft?.id)
  const canSaveDraft = !!draft?.accelerator && !!draftProbe.probe && !draftProbe.checking
    && (draftProbe.probe.status === 'free' || (!draft.enabled && draftProbe.probe.status !== 'invalid'))

  const statusLabels: Record<PluginShortcutState['status'], string> = {
    registered: t('settings.pluginShortcut.statusRegistered'), disabled: t('settings.pluginShortcut.statusDisabled'),
    'plugin-disabled': t('settings.pluginShortcut.statusPluginDisabled'), 'plugin-missing': t('settings.pluginShortcut.statusPluginMissing'),
    conflict: t('settings.pluginShortcut.statusConflict'), suspended: t('settings.pluginShortcut.statusSuspended'),
    'pending-system': t('settings.pluginShortcut.statusPendingSystem'), forced: t('settings.pluginShortcut.statusForced')
  }

  const refresh = async (): Promise<void> => {
    const revision = ++request.current
    try {
      const next = await shellApi.getPluginShortcuts()
      if (revision === request.current) { setSnapshot(next); setError('') }
    } catch (cause) { if (revision === request.current) setError((cause as Error).message) }
    finally { if (revision === request.current) setLoading(false) }
  }
  useEffect(() => {
    void refresh()
    void useShellStore.getState().refreshPlugins().catch(cause => setError((cause as Error).message))
    const off = shellApi.onEvent(payload => {
      if (payload.type === 'plugin-shortcuts-changed') { request.current++; setSnapshot(payload.snapshot); setLoading(false) }
    })
    return () => { request.current++; off() }
  }, [])

  const save = async (input: PluginShortcutInput, closeEditor = false): Promise<void> => {
    if (busy.current) return
    busy.current = true
    setBusyId(input.id ?? 'new')
    setDraftError('')
    setError('')
    try {
      const result = await shellApi.savePluginShortcut(input)
      if (result.snapshot) setSnapshot(result.snapshot)
      if (!result.ok) {
        const message = result.error || (result.probe && result.probe.status !== 'free' ? describeShortcutProbe(result.probe) : t('settings.pluginShortcut.saveFailed'))
        if (closeEditor) { setDraftError(message); draftProbe.recheck() }
        else if (result.probe && input.enabled) { setDraft({ ...input, overrideToken: undefined }); setDraftError(message) }
        else setError(message)
        return
      }
      if (closeEditor) setDraft(null)
      if (!result.snapshot) await refresh()
      const state = result.snapshot?.states.find(item => item.id === result.binding?.id)
      notify.success(state?.status === 'forced' ? t('settings.pluginShortcut.savedForced')
        : state?.status === 'registered' ? t('settings.pluginShortcut.savedActive') : t('settings.pluginShortcut.savedInactive'))
    } catch (cause) {
      if (closeEditor) setDraftError((cause as Error).message); else setError((cause as Error).message)
    } finally { busy.current = false; setBusyId(null) }
  }
  const remove = async (id: string): Promise<void> => {
    if (busy.current) return
    busy.current = true; setBusyId(id); setError('')
    try {
      const result = await shellApi.removePluginShortcut(id)
      if (!result.ok) throw new Error(result.error || t('settings.pluginShortcut.removeFailed'))
      if (result.snapshot) setSnapshot(result.snapshot); else await refresh()
      if (draft?.id === id) setDraft(null)
      notify.success(t('settings.pluginShortcut.removed'))
    } catch (cause) { setError((cause as Error).message) }
    finally { busy.current = false; setBusyId(null) }
  }
  // A detail-page shortcut link locates its plugin without hiding the other installed plugins.
  // 定位要能看见目标，所以清掉搜索词（否则目标可能被过滤掉，滚动也找不到）。
  useEffect(() => {
    if (filter) setQuery('')
  }, [filter])
  useEffect(() => {
    if (!loading && filter) groupRefs.current.get(filter)?.scrollIntoView({ block: 'nearest' })
  }, [filter, loading, plugins])
  useEffect(() => {
    if (draft && (!installed.some(plugin => plugin.id === draft.pluginId)
      || (draft.id && !snapshot.bindings.some(binding => binding.id === draft.id)))) {
      setDraft(null)
      setDraftError('')
    }
  }, [plugins, snapshot, draft])

  const newBinding = (pluginId: string): void => {
    setDraftError('')
    setAutoRecord(true)
    setDraft({ pluginId, accelerator: '', mode: 'quick', enabled: true })
  }
  /**
   * 原位编辑：点组合键直接开始录制（与小窗口的自定义组合键同一手势），
   * 点键盘图标只进入编辑态、不改键，方便只调启动位置或开关。
   */
  const enterEdit = (binding: PluginShortcutBinding, record: boolean): void => {
    if (busyId || draft) return
    setDraftError('')
    setAutoRecord(record)
    setDraft({ ...toInput(binding) })
  }
  const saveDraft = (): void => { if (!recording && canSaveDraft && draft) void save(draft, true) }

  /** 一行内的编辑态：录制框 + 启动位置 + 开关 + 保存/取消图标；冲突提示跟在下一行。 */
  const inlineEditor = (pluginId: string): JSX.Element | null => {
    if (!draft || draft.pluginId !== pluginId) return null
    return <div className="shortcut-binding-editor">
      <div className="shortcut-binding-line">
        <ShortcutRecorder value={draft.accelerator} onChange={accelerator => { setDraftError(''); setDraft({ ...draft, accelerator }) }}
          disabled={!!busyId} label={t('settings.pluginShortcut.editorKeysAria')} onRecordingChange={setRecording}
          autoStart={autoRecord} compact />
        <Segmented className="shortcut-mode shortcut-mode-inline" role="radiogroup" ariaLabel={t('settings.pluginShortcut.editorMode')} value={draft.mode}
          disabled={!!busyId || recording} onChange={mode => setDraft({ ...draft, mode })}
          options={[{ value: 'quick' as const, label: t('settings.pluginShortcut.editorModeQuick') }, { value: 'shell' as const, label: t('settings.pluginShortcut.editorModeShell') }]} />
        <Switch checked={draft.enabled} className="switch" aria-label={t('settings.pluginShortcut.editorEnable')}
          disabled={!!busyId || recording} onCheckedChange={enabled => setDraft({ ...draft, enabled: enabled === true })} />
        <span className="shortcut-binding-line-actions">
          <IconButton label={t('settings.pluginShortcut.editorCancel')} icon={<XIcon />} disabled={!!busyId}
            onClick={() => { setDraft(null); setDraftError('') }} />
          <IconButton className="shortcut-save-btn" label={busyId ? t('settings.pluginShortcut.editorSaving') : t('settings.pluginShortcut.editorSave')}
            icon={<CheckIcon />} disabled={!!busyId || recording || !draft.pluginId || !canSaveDraft}
            onClick={saveDraft} />
        </span>
      </div>
      <ShortcutProbeFeedback {...draftProbe} inactive={!draft.enabled} disabled={!!busyId || recording}
        forceExplain={t('settings.pluginShortcut.forceExplain')}
        onRetry={draftProbe.recheck} onConfirm={overrideToken => void save({ ...draft, overrideToken }, true)}
        onForce={() => void save({ ...draft, force: true }, true)} />
      {draftError && <p className="shortcut-error" role="alert">{draftError}</p>}
    </div>
  }
  const states = new Map(snapshot.states.map(state => [state.id, state]))
  const renderRow = (binding: PluginShortcutBinding): JSX.Element => {
    const plugin = installed.find(item => item.id === binding.pluginId)
    const state = states.get(binding.id)
    const keys = formatAccelerator(binding.accelerator)
    // The amber tag mirrors the Quick card: this chord is being intercepted, not registered normally.
    // Only the host's own status counts; an authorization alone says nothing about what is held.
    const forced = state?.status === 'forced'
    const editing = draft?.id === binding.id
    if (editing) return <li key={binding.id} className="shortcut-binding is-editing">{inlineEditor(binding.pluginId)}</li>
    return <li key={binding.id} className={`shortcut-binding${forced ? ' is-forced' : ''}`}>
      {/* 一行排完：组合键、启动位置、状态、开关、编辑/删除。 */}
      <div className="shortcut-binding-line">
        <button type="button" className="shortcut-keys-btn" disabled={!!busyId || !plugin}
          title={t('settings.pluginShortcut.clickToRecord')} aria-label={t('settings.pluginShortcut.editKeysAria', { keys })}
          onClick={() => enterEdit(binding, true)}>
          {/* 组合键本身就是编辑入口：点一下原地开始录制，与小窗口的自定义组合键同一套手势。 */}
          <kbd className="shortcut-keys">{keys}</kbd>
          {forced && <span className="shortcut-badge" title={t('settings.pluginShortcut.forcedTagTitle')}>{t('settings.hotkeyCards.badgeForced')}</span>}
        </button>
        <span className="shortcut-binding-mode">{binding.mode === 'quick' ? t('settings.pluginShortcut.modeQuick') : t('settings.pluginShortcut.modeShell')}</span>
        <div className="shortcut-binding-state" data-status={state?.status ?? 'conflict'}>
          <span>{state ? statusLabels[state.status] : t('settings.pluginShortcut.statusChecking')}</span>{state?.error && <small title={state.error}>{state.error}</small>}
        </div>
        <Switch checked={binding.enabled} className="switch" aria-label={t(binding.enabled ? 'settings.pluginShortcut.toggleOffAria' : 'settings.pluginShortcut.toggleOnAria', { name: plugin?.name ?? binding.pluginId, keys })}
          disabled={!!busyId || !!draft} onCheckedChange={() => void save(toggleEnabled(binding, !binding.enabled))} />
        <span className="shortcut-binding-line-actions">
          <IconButton label={t('settings.pluginShortcut.edit')} icon={<PencilIcon />} disabled={!!busyId || !!draft || !plugin} onClick={() => enterEdit(binding, false)} />
          {/* 声明来源由插件拥有：关掉即可，删掉也会在下次扫描被重新播种。 */}
          {binding.origin !== 'manifest' && <IconButton tone="danger" label={t('settings.pluginShortcut.remove')} icon={<Trash2Icon />}
            disabled={!!busyId || !!draft} onClick={() => void remove(binding.id)} />}
        </span>
      </div>
    </li>
  }
  const missingIds = [...new Set(snapshot.bindings.filter(binding => !installed.some(plugin => plugin.id === binding.pluginId)).map(binding => binding.pluginId))]
  const missing = missingIds.map(id => ({ id, plugin: undefined as (typeof installed)[number] | undefined }))
  /*
   * 列表只列出已有绑定的插件；其余插件收进顶部「新增」选择器，不再把几十个
   * 没设快捷键的插件逐个平铺。搜索仍按插件名、插件 ID 和已设组合键三路匹配：
   * 改过的键位也常是找人的入口，组合键用原始 accelerator 匹配，避免按显示格式搜不到。
   */
  const needle = query.trim().toLowerCase()
  const hasBindings = (id: string): boolean => snapshot.bindings.some(binding => binding.pluginId === id)
  const runtimeOf = (id: string) => (snapshot.runtime ?? []).filter(entry => entry.pluginId === id)
  const matches = ({ id, plugin }: { id: string; plugin?: (typeof installed)[number] }): boolean => {
    if (!needle) return true
    if ((plugin?.name ?? '').toLowerCase().includes(needle) || id.toLowerCase().includes(needle)) return true
    if (snapshot.bindings.some(binding => binding.pluginId === id && binding.accelerator.toLowerCase().includes(needle))) return true
    return runtimeOf(id).some(entry => entry.accelerator.toLowerCase().includes(needle) || (entry.label ?? '').toLowerCase().includes(needle))
  }
  // 有搜索词时把"搜得到但还没绑定"的插件也列出来，否则搜一个没设快捷键的插件会得到空结果。
  const listed = ({ id, plugin }: { id: string; plugin?: (typeof installed)[number] }): boolean =>
    hasBindings(id) || runtimeOf(id).length > 0 || (needle && Boolean(plugin)) || draft?.pluginId === id
  const groups = [...installed.map(plugin => ({ id: plugin.id, plugin })), ...missing].filter(group => matches(group) && listed(group))
  // 选择器只提供还没有任何绑定的插件；已有的在分组头部用「＋」追加。
  const candidates = installed.filter(plugin => !hasBindings(plugin.id))
  const addable = candidates.length > 0 && !busyId && !draft
  // 加号不可用时说明原因：没装插件、全都设过、正在编辑或正在保存，各自有不同的提示。
  const addLabel = installed.length === 0 ? t('settings.pluginShortcut.emptyInstalledTitle')
    : candidates.length === 0 ? t('settings.pluginShortcut.pickerExhausted')
      : t('settings.pluginShortcut.pickerAria')
  return <section className="s-card" aria-label={t('settings.pluginShortcut.cardAria')}>
    {/* 标题行右侧是两个图标：＋ 选插件并新建，搜索从图标左侧展开；不再占一整行工具条。 */}
    <div className="shortcut-section-head"><div><h2>{t('settings.pluginShortcut.title')} <span className="shortcut-count">{snapshot.bindings.length}</span></h2></div>
      <div className="shortcut-head-actions">
        <ExpandSearch value={query} onChange={setQuery} width={200}
          label={t('settings.pluginShortcut.searchPlaceholder')} clearLabel={t('common.clearSearch')} />
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <IconButton className="shortcut-add-trigger" side="left" label={addLabel}
              disabled={!addable}
              icon={<PlusIcon />} />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="shortcut-add-menu" align="end" aria-label={t('settings.pluginShortcut.pickerAria')}>
            {candidates.map(plugin => <DropdownMenuItem key={plugin.id} onSelect={() => newBinding(plugin.id)}>
              <PluginIcon src={plugin.icon} glyph={plugin.glyph ?? '?'} size={16} />
              <span className="ui-menu-label">{plugin.name}</span>
            </DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
    {filter && <div className="shortcut-location">{t('settings.pluginShortcut.located', { name: plugins.find(plugin => plugin.id === filter)?.name ?? filter })}
      <button type="button" className="btn btn-ghost" onClick={() => setFilter(null)}>{t('settings.pluginShortcut.cancelLocate')}</button></div>}
    {error && <p className="shortcut-error" role="alert">{error} <button type="button" className="btn btn-ghost" disabled={!!busyId} onClick={() => void refresh()}>{t('settings.pluginShortcut.refreshState')}</button></p>}
    {loading ? <p className="shortcut-empty" role="status">{t('settings.pluginShortcut.loading')}</p> : <>
      {groups.length ? <div className="shortcut-plugin-groups" data-scrollbar="auto-hide">
      {groups.map(({ id, plugin }) => {
        const bindings = snapshot.bindings.filter(binding => binding.pluginId === id)
        const runtime = runtimeOf(id)
        return <section key={id} className={`shortcut-plugin-group${filter === id ? ' is-located' : ''}`} data-plugin-id={id}
          aria-label={t('settings.pluginShortcut.groupAria', { name: plugin?.name ?? id })} ref={node => { if (node) groupRefs.current.set(id, node); else groupRefs.current.delete(id) }}>
          <header className="shortcut-plugin-head">
            <PluginIcon src={plugin?.icon} glyph={plugin?.glyph ?? '?'} size={36} />
            <div className="shortcut-plugin"><strong>{plugin?.name ?? id}</strong>
              <span>{!plugin ? t('settings.pluginShortcut.pluginRemoved') : plugin.enabled === false ? t('settings.pluginShortcut.pluginDisabled') : bindings.length ? t('settings.pluginShortcut.bindingsCount', { count: String(bindings.length) }) : runtime.length ? t('settings.pluginShortcut.runtimeCount', { count: String(runtime.length) }) : t('settings.pluginShortcut.noShortcut')}</span></div>
            <div className="shortcut-plugin-actions">
              {plugin && <button type="button" className="btn btn-ghost shortcut-add" disabled={!!busyId || !!draft}
                onClick={() => newBinding(id)}><span aria-hidden="true">＋</span> {t('settings.pluginShortcut.addShortcut')}</button>}
            </div>
          </header>
          {bindings.length > 0 && <ul className="shortcut-bindings">{bindings.map(renderRow)}</ul>}
          {runtime.length > 0 && <ul className="shortcut-bindings shortcut-bindings-runtime" aria-label={t('settings.pluginShortcut.runtimeAria')}>
            {runtime.map(entry => <li key={entry.accelerator} className="shortcut-binding shortcut-binding-runtime" data-source="runtime">
              <div className="shortcut-binding-line">
                <kbd className="shortcut-keys">{formatAccelerator(entry.accelerator)}</kbd>
                <span className="shortcut-binding-mode">{t('settings.pluginShortcut.runtimeSource')}</span>
                <div className="shortcut-binding-state" data-status="runtime">
                  <span>{entry.label ?? t('settings.pluginShortcut.runtimeUnlabeled')}</span>
                  <small>{t('settings.pluginShortcut.runtimeHint')}</small>
                </div>
              </div>
            </li>)}
          </ul>}
          {/* 新增绑定也在分组末尾原位录制，不再是独立的一张表单。 */}
          {draft?.pluginId === id && !draft.id && <div className="shortcut-binding is-editing">{inlineEditor(id)}</div>}
        </section>
      })}
    </div> : (() => {
      // 三种空态各有准确说法：没装插件 / 搜索无命中 / 装了但还没绑定。
      const [title, desc] = !installed.length
        ? [t('settings.pluginShortcut.emptyInstalledTitle'), t('settings.pluginShortcut.emptyInstalledDesc')]
        : needle
          ? [t('settings.pluginShortcut.emptySearchTitle'), t('settings.pluginShortcut.emptySearchDesc')]
          : [t('settings.pluginShortcut.emptyTitle'), t('settings.pluginShortcut.emptyDesc')]
      return <div className="shortcut-empty"><strong>{title}</strong><p>{desc}</p></div>
    })()}
    </>}
  </section>
}
