/**
 * DevConsoleSection — 设置 → 开发者
 * 加载本地源码目录并直接打开插件 → 启动/停止调试 / 移除；开发中列表与运行日志。
 * DevTools 与重载走键盘快捷键（插件内/壳内 F12、⌘⌥I、⌘R），不再放按钮；
 * 热更新由壳子自动负责：优先拉起开发服务走框架 HMR，否则监听目录变更自动重载。
 * 列表标签显示后台自动识别结果（Vite / Next / Nuxt / webpack / 自定义命令 / 静态 HTML / 构建产物）。
 */
import { useEffect, useState } from 'react'
import { useShellStore } from '@renderer/stores/shellStore'
import { notify } from '@renderer/features/notification/notifyService'
import { confirmAction } from '@renderer/features/modal/confirmAction'
import { shellApi } from '@renderer/services/shellApi'
import type { MissingDevPlugin } from '@shared/types/ipc/development'
import { useI18n } from '@renderer/hooks/useI18n'
import { IconButton } from '@renderer/components/ui/IconButton'
import { ExpandSearch } from '@renderer/components/ui/ExpandSearch'
import { ExternalLinkIcon, PlayIcon, PlusIcon, StopIcon, Trash2Icon } from '@renderer/components/icons'
import { SettingsPluginRow } from './SettingsPluginRow'
import { RuntimeLogCard } from './RuntimeLogCard'

/** 失效的开发插件读不到显示名，用 id 末段代替（与源码目录名一致）。 */
const shortId = (id: string) => id.slice(id.lastIndexOf('.') + 1) || id

export function DevConsoleSection() {
  const loadDevPlugin = useShellStore((s) => s.loadDevPlugin)
  const startDebugPlugin = useShellStore((s) => s.startDebugPlugin)
  const stopDebugPlugin = useShellStore((s) => s.stopDebugPlugin)
  const removeDevPlugin = useShellStore((s) => s.removeDevPlugin)
  const openPlugin = useShellStore((s) => s.openPlugin)
  const plugins = useShellStore((s) => s.plugins)
  const tabs = useShellStore((s) => s.tabs)
  const [loading, setLoading] = useState(false)
  const [debuggingId, setDebuggingId] = useState<string | null>(null)
  const [devQuery, setDevQuery] = useState('')
  // 登记还在但已无法加载的开发插件（目录被移走 / 清单读不出 / id 变了）：置灰展示，只允许移出
  const [missingPlugins, setMissingPlugins] = useState<MissingDevPlugin[]>([])
  const { t } = useI18n()

  // 浏览器预览没有原生桥（listMissingDevPlugins 为可选方法），此时视为没有失效项
  const refreshMissing = async () => {
    try { setMissingPlugins(await shellApi.listMissingDevPlugins?.() ?? []) }
    catch { setMissingPlugins([]) }
  }
  useEffect(() => { void refreshMissing() }, [plugins])

  const devPlugins = plugins.filter((p) => p.dev === true)
  // 搜索按名称 / 插件 ID / 本地路径匹配：路径片段常是找开发插件最快的入口。
  const devNeedle = devQuery.trim().toLowerCase()
  const matches = (name: string, id: string, path: string | undefined) => !devNeedle
    || name.toLowerCase().includes(devNeedle) || id.toLowerCase().includes(devNeedle) || (path ?? '').toLowerCase().includes(devNeedle)
  const visibleDevPlugins = devPlugins.filter(p => matches(p.name, p.id, p.rootPath))
  // 失效项排在正常插件之后：它们是待处理的问题，不该压在正在开发的插件上面
  const visibleMissing = missingPlugins.filter(m => matches(shortId(m.id), m.id, m.path))
  const openIds = new Set(tabs.map((t) => t.pluginId))

  const load = async () => {
    if (loading) return
    setLoading(true)
    try {
      // 不带路径：宿主打开系统目录选择器，选中后加载；取消时宿主返回 null，这里不做任何事。
      await loadDevPlugin('')
    } catch (error) {
      notify.error(error instanceof Error ? error.message : String(error))
    } finally {
      setLoading(false)
    }
  }

  const handleStart = async (id: string) => {
    setDebuggingId(id)
    await startDebugPlugin(id)
  }

  const handleStop = async (id: string) => {
    await stopDebugPlugin(id)
    setDebuggingId((cur) => (cur === id ? null : cur))
  }

  const handleRemove = async (id: string, name: string) => {
    if (!await confirmAction({ title: t('devConsole.remove'), message: t('devConsole.removeConfirm', { name }), confirmLabel: t('devConsole.remove') })) return
    await removeDevPlugin(id)
    setDebuggingId((cur) => (cur === id ? null : cur))
  }

  /** 失效的开发插件没有视图、服务或监听可释放，移出只是去掉登记。 */
  const handleRemoveMissing = async (item: MissingDevPlugin) => {
    const name = shortId(item.id)
    if (!await confirmAction({ title: t('devConsole.remove'), message: t('devConsole.removeMissingConfirm', { name }), confirmLabel: t('devConsole.remove') })) return
    try {
      await removeDevPlugin(item.id)
      await refreshMissing()
    } catch (error) {
      notify.error(error instanceof Error ? error.message : String(error))
    }
  }

  const missingReason = (item: MissingDevPlugin) => {
    if (item.reason === 'directory-missing') return t('devConsole.missingDirectory')
    if (item.reason === 'id-changed') return t('devConsole.missingIdChanged', { id: shortId(item.actualId ?? '') })
    return t('devConsole.missingManifest')
  }

  /** 区分尚未准备的开发服务、实际连接的服务、离线产物和静态源码。 */
  const kindLabel = (kind: string | undefined, runningServer: boolean, builtPreview: boolean, pendingServer: boolean) => {
    if (builtPreview) return t('devConsole.kindDist')
    if (runningServer || pendingServer) {
      const label = t(pendingServer ? 'devConsole.kindPending' : 'devConsole.kindServer')
      if (kind === 'vite' || kind === 'next' || kind === 'nuxt' || kind === 'webpack' || kind === 'custom') {
        return `${label} · ${t(`devConsole.kind.${kind}`)}`
      }
      return label
    }
    return t('devConsole.kindStatic')
  }

  return (
    <>
      {/* 「开发者」与「开发中」并在同一张卡片里：加载入口与插件列表是一件事的两步，
          拆成两张卡会让中间隔一道卡间距和一条描边。 */}
      <div className="s-card dev-card">
        {/* 标题行右端是两个图标：＋ 打开系统的目录选择来加载插件（路径只能来自系统选择器），
            搜索从图标左侧展开、按名称 / 插件 ID / 本地路径查找。列表直接跟在标题下面，不再单独设小节标题。 */}
        <div className="dev-card-head">
          <div>
            <h2>{t('devConsole.title')}</h2>
            <p className="hint">{t('devConsole.subtitle')}</p>
          </div>
          <div className="dev-card-head-actions">
            {devPlugins.length > 0 || missingPlugins.length > 0 ? (
              <ExpandSearch value={devQuery} onChange={setDevQuery} width={220}
                label={t('devConsole.searchPlaceholder')} clearLabel={t('common.clearSearch')} />
            ) : null}
            <IconButton side="left" label={t('devConsole.browse')} icon={<PlusIcon />} disabled={loading} aria-busy={loading} onClick={() => void load()} />
          </div>
        </div>
        {devPlugins.length === 0 && missingPlugins.length === 0 ? (
          <p className="desc">{t('devConsole.emptyDesc')}</p>
        ) : (
          <>
            {visibleDevPlugins.length === 0 && visibleMissing.length === 0 ? <p className="desc" role="status">{t('devConsole.searchEmpty')}</p> : (
              <div className="dev-plugin-list" data-scrollbar="auto-hide">
                {visibleDevPlugins.map((p) => {
                  const running = openIds.has(p.id)
                  const isSelf = debuggingId === p.id || running
                  const server = !!p.devUrl
                  const pendingServer = !server && p.devSource === true && !!p.devKind && p.devKind !== 'static'
                  return (
                    <SettingsPluginRow
                      key={p.id}
                      plugin={p}
                      running={running}
                      detail={`${p.rootPath ?? '—'}${p.devUrl ? ` · ${p.devUrl}` : ''}`}
                      badges={
                        <>
                          <span className="tag">
                            {kindLabel(p.devKind, server, !server && p.devSource === false, pendingServer)}
                          </span>
                          {server && p.devCommand ? <code className="dev-command-tag">{p.devCommand}</code> : null}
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
                              onClick={() => void openPlugin(p.id)}
                            />
                            <IconButton
                              label={t('devConsole.stop')}
                              icon={<StopIcon />}
                              onClick={() => void handleStop(p.id)}
                            />
                          </>
                        ) : (
                          <IconButton
                            label={t('devConsole.start')}
                            icon={<PlayIcon />}
                            disabled={!!debuggingId && !isSelf}
                            onClick={() => void handleStart(p.id)}
                          />
                        )}
                        <IconButton
                          tone="danger"
                          label={t('devConsole.remove')}
                          icon={<Trash2Icon />}
                          onClick={() => void handleRemove(p.id, p.name)}
                        />
                      </div>
                    </SettingsPluginRow>
                  )
                })}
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
