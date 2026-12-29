// 按插件及入口管理快捷键；冲突、录制和注册结果交给统一快捷键链路。
// 直接执行的功能展示名称，只有打开窗口的快捷键可以选择启动位置。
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
import { KeyboardIcon, PencilIcon, PlusIcon, RotateCwIcon, SearchIcon, Trash2Icon, XIcon, CheckIcon } from '@renderer/components/icons'
import { SettingsEmpty } from './SettingsFields'

/**
 * 页面只回传可编辑的绑定字段；授权、声明归属、入口及采集方式均由宿主管理。
 */
function toInput(binding: PluginShortcutBinding): PluginShortcutInput {
  const { id, pluginId, accelerator, mode, enabled } = binding
  return { id, pluginId, accelerator, mode, enabled }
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

  const states = new Map(snapshot.states.map(state => [state.id, state]))
  const featureName = (state?: PluginShortcutState): string =>
    state?.label?.trim() || (state?.direct ? t('settings.pluginShortcut.directAction') : '')

  const bindingInfo = (mode: PluginShortcutInput['mode'], state?: PluginShortcutState, editing = false): JSX.Element => {
    const label = featureName(state)
    const chooseMode = editing && !state?.direct
    return <div className="shortcut-binding-info">
      <div className="shortcut-binding-target">
        {label && <span className="shortcut-binding-label" title={label}>{label}</span>}
        {chooseMode ? <Segmented className="shortcut-mode shortcut-mode-inline" role="radiogroup" ariaLabel={t('settings.pluginShortcut.editorMode')} value={mode}
          disabled={!!busyId || recording} onChange={value => setDraft(current => current && { ...current, mode: value })}
          options={[{ value: 'quick' as const, label: t('settings.pluginShortcut.editorModeQuick') }, { value: 'shell' as const, label: t('settings.pluginShortcut.editorModeShell') }]} />
          : !state?.direct && <span className="shortcut-binding-mode">{mode === 'quick' ? t('settings.pluginShortcut.modeQuick') : t('settings.pluginShortcut.modeShell')}</span>}
      </div>
      {!chooseMode && <div className="shortcut-binding-state" data-status={state?.status ?? 'checking'}>
        {state ? <span>{statusLabels[state.status]}</span>
          : <span className="pk-loading-state is-compact" role="status">{t('settings.pluginShortcut.statusChecking')}</span>}
        {state?.error && <small title={state.error}>{state.error}</small>}
      </div>}
    </div>
  }

  const inlineEditor = (pluginId: string, state?: PluginShortcutState): JSX.Element | null => {
    if (!draft || draft.pluginId !== pluginId) return null
    return <div className="shortcut-binding-editor" role="form" aria-label={t(draft.id ? 'settings.pluginShortcut.editorEditAria' : 'settings.pluginShortcut.editorNewAria')}>
      <div className="shortcut-binding-line">
        {bindingInfo(draft.mode, state, true)}
        <ShortcutRecorder value={draft.accelerator} onChange={accelerator => { setDraftError(''); setDraft({ ...draft, accelerator }) }}
          disabled={!!busyId} label={t('settings.pluginShortcut.editorKeysAria')} onRecordingChange={setRecording}
          autoStart={autoRecord} compact />
        <Switch checked={draft.enabled} className="switch" aria-label={t('settings.pluginShortcut.editorEnable')}
          disabled={!!busyId || recording} onCheckedChange={enabled => setDraft({ ...draft, enabled: enabled === true })} />
        <span className="shortcut-binding-line-actions">
          <IconButton label={t('settings.pluginShortcut.editorCancel')} icon={<XIcon />} disabled={!!busyId}
            onClick={() => { setDraft(null); setDraftError('') }} />
          <IconButton className="shortcut-save-btn" label={busyId ? t('settings.pluginShortcut.editorSaving') : t('settings.pluginShortcut.editorSave')}
            icon={<CheckIcon />} aria-busy={!!busyId} disabled={!!busyId || recording || !draft.pluginId || !canSaveDraft}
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
  const renderRow = (binding: PluginShortcutBinding): JSX.Element => {
    const plugin = installed.find(item => item.id === binding.pluginId)
    const state = states.get(binding.id)
    const keys = formatAccelerator(binding.accelerator)
    // The amber tag mirrors the Quick card: this chord is being intercepted, not registered normally.
    // Only the host's own status counts; an authorization alone says nothing about what is held.
    const forced = state?.status === 'forced'
    const editing = draft?.id === binding.id
    if (editing) return <li key={binding.id} className="shortcut-binding is-editing">{inlineEditor(binding.pluginId, state)}</li>
    return <li key={binding.id} className={`shortcut-binding${forced ? ' is-forced' : ''}`}>
      <div className="shortcut-binding-line">
        {bindingInfo(binding.mode, state)}
        <button type="button" className="shortcut-keys-btn" disabled={!!busyId || !!draft || !plugin}
          title={t('settings.pluginShortcut.clickToRecord')} aria-label={t('settings.pluginShortcut.editKeysAria', { keys })}
          onClick={() => enterEdit(binding, true)}>
          {/* 组合键本身就是编辑入口：点一下原地开始录制，与小窗口的自定义组合键同一套手势。 */}
          <kbd className="shortcut-keys">{keys}</kbd>
          {forced && <span className="shortcut-badge" title={t('settings.pluginShortcut.forcedTagTitle')}>{t('settings.hotkeyCards.badgeForced')}</span>}
        </button>
        <Switch checked={binding.enabled} className="switch" aria-label={t(binding.enabled ? 'settings.pluginShortcut.toggleOffAria' : 'settings.pluginShortcut.toggleOnAria', { name: featureName(state) || plugin?.name || binding.pluginId, keys })}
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
  /* 命中插件名或标识时展示整组；命中功能或按键时只列相关行。编辑中的行保留到保存或取消。 */
  const needle = query.trim().toLowerCase()
  const matches = (value?: string): boolean => !!value?.toLowerCase().includes(needle)
  const matchesKeys = (accelerator: string): boolean => matches(accelerator) || matches(formatAccelerator(accelerator))
  const groups = [...installed.map(plugin => ({ id: plugin.id, plugin })), ...missing].map(({ id, plugin }) => {
    const all = !needle || matches(plugin?.name) || matches(id)
    const bindings = snapshot.bindings.filter(binding => binding.pluginId === id && (all || draft?.id === binding.id
      || matches(featureName(states.get(binding.id))) || matchesKeys(binding.accelerator)))
    const runtime = (snapshot.runtime ?? []).filter(entry => entry.pluginId === id && (all || matches(entry.label) || matchesKeys(entry.accelerator)))
    return { id, plugin, bindings, runtime, all }
  }).filter(({ id, plugin, bindings, runtime, all }) => bindings.length || runtime.length || (needle && plugin && all) || draft?.pluginId === id)
  // 选择器只提供还没有任何绑定的插件；已有的在分组头部用「＋」追加。
  const candidates = installed.filter(plugin => !snapshot.bindings.some(binding => binding.pluginId === plugin.id))
  const addable = candidates.length > 0 && !busyId && !draft
  // 加号不可用时说明原因：没装插件、全都设过、正在编辑或正在保存，各自有不同的提示。
  const addLabel = installed.length === 0 ? t('settings.pluginShortcut.emptyInstalledTitle')
    : candidates.length === 0 ? t('settings.pluginShortcut.pickerExhausted')
      : t('settings.pluginShortcut.pickerAria')
  return <section className="s-card" aria-label={t('settings.pluginShortcut.cardAria')}>
    {/* 标题行右侧是两个图标：＋ 选插件并新建，搜索从图标左侧展开；不再占一整行工具条。 */}
    <div className="shortcut-section-head"><div><h2>{t('settings.pluginShortcut.title')} <span className="shortcut-count">{snapshot.bindings.length}</span></h2></div>
      <div className="shortcut-head-actions">
        <ExpandSearch value={query} onChange={setQuery} width={228}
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
      <IconButton label={t('settings.pluginShortcut.cancelLocate')} icon={<XIcon />} onClick={() => setFilter(null)} /></div>}
    {error && <p className="shortcut-error shortcut-refresh" role="alert">{error}
      <IconButton label={t('settings.pluginShortcut.refreshState')} icon={<RotateCwIcon />} disabled={!!busyId} onClick={() => void refresh()} /></p>}
    {loading ? <div className="pk-loading-state" role="status">{t('settings.pluginShortcut.loading')}</div> : <>
      {groups.length ? <div className="shortcut-plugin-groups" data-scrollbar="auto-hide">
      {groups.map(({ id, plugin, bindings, runtime }) => {
        return <section key={id} className={`shortcut-plugin-group${filter === id ? ' is-located' : ''}`} data-plugin-id={id}
          aria-label={t('settings.pluginShortcut.groupAria', { name: plugin?.name ?? id })} ref={node => { if (node) groupRefs.current.set(id, node); else groupRefs.current.delete(id) }}>
          <header className="shortcut-plugin-head">
            <PluginIcon src={plugin?.icon} glyph={plugin?.glyph ?? '?'} size={36} />
            <div className="shortcut-plugin"><strong>{plugin?.name ?? id}</strong>
              <span>{!plugin ? t('settings.pluginShortcut.pluginRemoved') : plugin.enabled === false ? t('settings.pluginShortcut.pluginDisabled') : bindings.length ? t('settings.pluginShortcut.bindingsCount', { count: String(bindings.length) }) : runtime.length ? t('settings.pluginShortcut.runtimeCount', { count: String(runtime.length) }) : t('settings.pluginShortcut.noShortcut')}</span></div>
            <div className="shortcut-plugin-actions">
              {plugin && <IconButton className="shortcut-add" label={t('settings.pluginShortcut.addShortcut')} icon={<PlusIcon />}
                disabled={!!busyId || !!draft} onClick={() => newBinding(id)} />}
            </div>
          </header>
          {bindings.length > 0 && <ul className="shortcut-bindings">{bindings.map(renderRow)}</ul>}
          {runtime.length > 0 && <ul className="shortcut-bindings shortcut-bindings-runtime" aria-label={t('settings.pluginShortcut.runtimeAria')}>
            {runtime.map(entry => <li key={entry.accelerator} className="shortcut-binding shortcut-binding-runtime" data-source="runtime">
              <div className="shortcut-binding-line">
                <div className="shortcut-binding-info">
                  <span className="shortcut-binding-label" title={entry.label}>{entry.label || t('settings.pluginShortcut.runtimeUnlabeled')}</span>
                  <div className="shortcut-binding-state" data-status="runtime">
                    <span>{t('settings.pluginShortcut.runtimeSource')}</span>
                    <small title={t('settings.pluginShortcut.runtimeHint')}>{t('settings.pluginShortcut.runtimeHint')}</small>
                  </div>
                </div>
                <kbd className="shortcut-keys">{formatAccelerator(entry.accelerator)}</kbd>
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
      return <SettingsEmpty icon={needle ? <SearchIcon /> : <KeyboardIcon />} title={title} hint={desc} />
    })()}
    </>}
  </section>
}
