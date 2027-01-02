/**
 * DevConsoleSection — 设置 → 开发者
 * 登记本地源码，单独或批量启动调试；运行状态以宿主的窗口和标签快照为准。
 * DevTools 与重载走键盘快捷键（插件内/壳内 F12、⌘⌥I、⌘R），不再放按钮；
 * 热更新由壳子自动负责：优先拉起开发服务走框架 HMR，否则监听目录变更自动重载。
 * 列表标签显示后台自动识别结果（Vite / Next / Nuxt / webpack / 自定义命令 / 静态 HTML / 构建产物）。
 */
import { memo, useEffect, useState } from 'react'
import { isDebugRunning, useShellStore } from '@renderer/stores/shellStore'
import { notify } from '@renderer/features/notification/notifyService'
import { pluginErrorMessage } from '@shared/plugin/pluginErrorMessage'
import { confirmAction } from '@renderer/features/modal/confirmAction'
import { shellApi } from '@renderer/services/shellApi'
import type { PluginSummary } from '@shared/types/plugin/market'
import type { PluginTabStatus } from '@shared/types/ipc/shellEvents'
import type { MissingDevPlugin } from '@shared/types/ipc/development'
import { useI18n } from '@renderer/hooks/useI18n'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { ExpandSearch } from '@renderer/components/ui/ExpandSearch'
import { CodeIcon, ExternalLinkIcon, PlayIcon, PlusIcon, SearchIcon, StopIcon, Trash2Icon } from '@renderer/components/icons'
import { SettingsEmpty } from './SettingsFields'
import { SettingsPluginRow } from './SettingsPluginRow'
import { RuntimeLogCard } from './RuntimeLogCard'

/** 失效的开发插件读不到显示名，用 id 末段代替（与源码目录名一致）。 */
const shortId = (id: string) => id.slice(id.lastIndexOf('.') + 1) || id

export function DevConsoleSection() {
  const loadDevPlugin = useShellStore((s) => s.loadDevPlugin)
  const startDebugPlugins = useShellStore((s) => s.startDebugPlugins)
  const debugStarts = useShellStore((s) => s.debugStarts)
  const debugBatch = useShellStore((s) => s.debugBatch)
  const debugStatuses = useShellStore((s) => s.debugStatuses)
  const removeDevPlugin = useShellStore((s) => s.removeDevPlugin)
  const plugins = useShellStore((s) => s.plugins)
  const [loading, setLoading] = useState(false)
  const [devQuery, setDevQuery] = useState('')
  // 登记还在但已无法加载的开发插件（目录被移走 / 清单读不出 / id 变了）：置灰展示，只允许移出
  const [missingPlugins, setMissingPlugins] = useState<MissingDevPlugin[]>([])
  const { t } = useI18n()

  // 浏览器预览没有原生桥（listMissingDevPlugins 为可选方法），此时视为没有失效项
  const refreshMissing = async () => {
    try { setMissingPlugins(await shellApi.listMissingDevPlugins?.() ?? []) }
    catch { setMissingPlugins([]) }
  }
  const devPlugins = plugins.filter((p) => p.dev === true)
  // 端口和调试状态变化时不再逐一读取所有登记目录。
  const sources = JSON.stringify(devPlugins.map(plugin => [plugin.id, plugin.sourcePath]))
  useEffect(() => { void refreshMissing() }, [sources])
  // 搜索按名称 / 插件 ID / 本地路径匹配：路径片段常是找开发插件最快的入口。
  const devNeedle = devQuery.trim().toLowerCase()
  const matches = (name: string, id: string, path: string | undefined) => !devNeedle
    || name.toLowerCase().includes(devNeedle) || id.toLowerCase().includes(devNeedle) || (path ?? '').toLowerCase().includes(devNeedle)
  const visibleDevPlugins = devPlugins.filter(p => matches(p.name, p.id, p.sourcePath ?? p.rootPath))
  // 失效项排在正常插件之后：它们是待处理的问题，不该压在正在开发的插件上面
  const visibleMissing = missingPlugins.filter(m => matches(shortId(m.id), m.id, m.path))
  const startable = visibleDevPlugins.filter(p => p.enabled !== false && !debugStarts.has(p.id)
    && !isDebugRunning(debugStatuses.get(p.id)))

  const load = async () => {
    if (loading) return
    setLoading(true)
    try {
      // 不带路径：宿主打开系统目录选择器，选中后加载；取消时宿主返回 null，这里不做任何事。
      await loadDevPlugin('')
    } catch (error) {
      notify.error(pluginErrorMessage(error, '无法加载开发插件，请查看开发日志。'))
    } finally {
      setLoading(false)
    }
  }

  /** 失效的开发插件没有视图、服务或监听可释放，移出只是去掉登记。 */
  const handleRemoveMissing = async (item: MissingDevPlugin) => {
    const name = shortId(item.id)
    if (!await confirmAction({ title: t('devConsole.remove'), message: t('devConsole.removeMissingConfirm', { name }), confirmLabel: t('devConsole.remove') })) return
    try {
      await removeDevPlugin(item.id)
      await refreshMissing()
    } catch (error) {
      notify.error(pluginErrorMessage(error, '移除失效插件失败，请刷新列表后重试。'))
    }
  }

  const missingReason = (item: MissingDevPlugin) => {
    if (item.reason === 'directory-missing') return t('devConsole.missingDirectory')
    if (item.reason === 'id-changed') return t('devConsole.missingIdChanged', { id: shortId(item.actualId ?? '') })
    return t('devConsole.missingManifest')
  }

  return (
    <>
      {/* 「开发者」与「开发中」并在同一张卡片里：加载入口与插件列表是一件事的两步，
          拆成两张卡会让中间隔一道卡间距和一条描边。 */}
      <div className="s-card dev-card">
        <div className="dev-card-head">
          <h2>{t('devConsole.title')}</h2>
          <div className="dev-card-head-actions">
            {devPlugins.length > 0 || missingPlugins.length > 0 ? (
              <ExpandSearch value={devQuery} onChange={setDevQuery} width={220}
                label={t('devConsole.searchPlaceholder')} clearLabel={t('common.clearSearch')} />
            ) : null}
            <IconButton side="left" label={t('devConsole.browse')} icon={<PlusIcon />} disabled={loading} aria-busy={loading} onClick={() => void load()} />
            {(devPlugins.length > 0 || debugBatch) && (
              <Button variant="primary" size="sm" className="dev-start-batch"
                disabled={!!debugBatch || !startable.length} aria-busy={!!debugBatch}
                onClick={() => void startDebugPlugins(startable.map(plugin => plugin.id), 'batch')}>
                {debugBatch ? (
                  <>
                    <span className="enest-runner" aria-hidden="true" />
                    {t('devConsole.starting')}
                    <span className="dev-start-progress">{debugBatch.done}/{debugBatch.total}</span>
                  </>
                ) : (
                  <>
                    <PlayIcon size={14} />
                    {t(devNeedle ? 'devConsole.startMatches' : 'devConsole.startAll')}
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
        {devPlugins.length === 0 && missingPlugins.length === 0 ? (
          <SettingsEmpty icon={<CodeIcon />} title={t('devConsole.empty')} hint={t('devConsole.subtitle')} />
        ) : (
          <>
            <p className="hint">{t('devConsole.subtitle')}</p>
            {visibleDevPlugins.length === 0 && visibleMissing.length === 0 ? <SettingsEmpty icon={<SearchIcon />} title={t('devConsole.searchEmpty')} /> : (
              <div className="dev-plugin-list" data-scrollbar="auto-hide">
                {visibleDevPlugins.map(plugin => (
                  <DevPluginRow key={plugin.id} plugin={plugin} pageStatus={debugStatuses.get(plugin.id)} requested={debugStarts.has(plugin.id)} />
                ))}
                {visibleMissing.map((item) => (
                  <SettingsPluginRow
                    key={`missing:${item.id}`}
                    unavailable
                    plugin={{ id: item.id, name: shortId(item.id) }}
                    detail={`${item.path} · ${missingReason(item)}`}
                  >
                    <div className="dev-plugin-actions">
                      <IconButton
                        tone="danger"
                        label={t('devConsole.remove')}
                        icon={<Trash2Icon />}
                        onClick={() => void handleRemoveMissing(item)}
                      />
                    </div>
                  </SettingsPluginRow>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* 运行日志取代了原来只显示内存里 200 条的「日志」卡片：那部分消息现在也进了统一日志。 */}
      <RuntimeLogCard />
    </>
  )
}

/** 同一批里只更新发生变化的行，避免每个进度消息都重建所有图标和提示。 */
const DevPluginRow = memo(function DevPluginRow({ plugin, pageStatus, requested }: {
  plugin: PluginSummary
  pageStatus?: PluginTabStatus
  requested: boolean
}) {
  const { t } = useI18n()
  const { removeDevPlugin, startDebugPlugins, activateTab, openPlugin, stopDebugPlugin } = useShellStore.getState()
  const handleRemove = async (id: string, name: string) => {
    if (!await confirmAction({ title: t('devConsole.remove'), message: t('devConsole.removeConfirm', { name }), confirmLabel: t('devConsole.remove') })) return
    await removeDevPlugin(id)
  }

  /** 区分尚未准备的开发服务、实际连接的服务、离线产物和静态源码。 */
  const kindLabel = (kind: string | undefined, runningServer: boolean, builtPreview: boolean, pendingServer: boolean) => {
    if (builtPreview || kind === 'build') return t('devConsole.kindDist')
    if (runningServer || pendingServer) {
      const label = t(pendingServer ? 'devConsole.kindPending' : 'devConsole.kindServer')
      if (kind === 'vite' || kind === 'next' || kind === 'nuxt' || kind === 'webpack' || kind === 'custom') {
        return `${label} · ${t(`devConsole.kind.${kind}`)}`
      }
      return label
    }
    return t('devConsole.kindStatic')
  }

  const running = isDebugRunning(pageStatus)
  const queued = pageStatus === 'queued' || (requested && !running)
  const busy = queued || pageStatus === 'loading'
  const server = running && !queued && !!plugin.devUrl
  const pendingServer = !server && plugin.devSource === true && !!plugin.devKind && plugin.devKind !== 'static'
  const kind = kindLabel(plugin.devKind, server, !server && plugin.devSource === false, pendingServer)
  const status = busy ? t(queued ? 'devConsole.queued' : 'devConsole.starting') : kind
  return (
    <SettingsPluginRow
      plugin={plugin}
      running={running && !busy}
      detail={`${plugin.rootPath ?? '—'}${server ? ` · ${plugin.devUrl}` : ''}`}
      badges={
        <>
          <span className="tag">{plugin.enabled === false ? t('plugin.disabled') : status}</span>
          {(server || plugin.devKind === 'build') && plugin.devCommand ? <code className="dev-command-tag">{plugin.devCommand}</code> : null}
        </>
      }
    >
      {/* 三个动作都用图标：文字按钮在重复列表里占宽且不齐，
          功能名走悬停提示，与设置页其它行保持一致。 */}
      <div className="dev-plugin-actions">
        {running ? (
          <>
            <IconButton
              label={t('devConsole.view')}
              icon={<ExternalLinkIcon />}
              aria-busy={busy}
              onClick={() => {
                const tab = useShellStore.getState().tabs.find(item => item.pluginId === plugin.id)
                if (tab) void activateTab(tab.id)
                else void openPlugin(plugin.id)
              }}
            />
            <IconButton
              label={t('devConsole.stop')}
              icon={<StopIcon />}
              onClick={() => void stopDebugPlugin(plugin.id)}
            />
          </>
        ) : (
          <IconButton
            label={busy ? status : t('devConsole.start')}
            icon={<PlayIcon />}
            disabled={busy || plugin.enabled === false}
            aria-busy={busy}
            onClick={() => void startDebugPlugins([plugin.id])}
          />
        )}
        <IconButton
          tone="danger"
          label={t('devConsole.remove')}
          icon={<Trash2Icon />}
          onClick={() => void handleRemove(plugin.id, plugin.name)}
        />
      </div>
    </SettingsPluginRow>
  )
})
