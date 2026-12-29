/** 首页文档失败时由可信壳直接展示已安装的插件，重试与插件启动仍由主进程判定。 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { HomeRetryTarget } from '@shared/types/homeSurface'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/Input'
import { PluginIcon } from '@renderer/components/PluginIcon'
import { SearchIcon, SettingsIcon, RotateCwIcon } from '@renderer/components/icons'
import { shellApi } from '@renderer/services/shellApi'
import { useShellStore } from '@renderer/stores/shellStore'

interface HomeRecoveryProps {
  failure: { message: string; reloadShell: boolean }
  onRecovered(): void
}

export function HomeRecovery({ failure, onRecovered }: HomeRecoveryProps) {
  const plugins = useShellStore(s => s.plugins)
  const refreshPlugins = useShellStore(s => s.refreshPlugins)
  const openPlugin = useShellStore(s => s.openPlugin)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(!plugins.length)
  const [listFailed, setListFailed] = useState(false)
  const [retrying, setRetrying] = useState<HomeRetryTarget>()
  const [error, setError] = useState<string>()
  const retry = useRef<AbortController>()
  const [launching, setLaunching] = useState<string>()
  const tabs = useShellStore(s => s.tabs)

  useEffect(() => {
    let live = true
    void refreshPlugins().catch(() => { if (live) setListFailed(true) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [refreshPlugins])

  // 启动异常可能早于壳事件订阅。先取一次故障原因，不能覆盖后续重试或新代次的结果。
  useLayoutEffect(() => {
    let live = true
    if (!failure.reloadShell) void shellApi.getHomeState?.().then(next => {
      if (live && !retry.current && next.status === 'error' && next.message) setError(next.message)
    }).catch(() => undefined)
    return () => { live = false }
  }, [failure])
  useLayoutEffect(() => () => retry.current?.abort(), [])

  const restart = async (target: HomeRetryTarget) => {
    if (retry.current) return
    if (failure.reloadShell && target === 'current') { window.location.reload(); return }
    const operation = new AbortController()
    retry.current = operation
    setRetrying(target)
    setError(undefined)
    const timeout = window.setTimeout(() => {
      operation.abort()
      retry.current = undefined
      setRetrying(undefined)
      void shellApi.setHomeVisible?.(false).catch(() => undefined)
      setError('重试超时。可以继续使用本地插件，稍后再试。')
    }, import.meta.env.DEV ? 75_000 : 26_000)
    operation.signal.addEventListener('abort', () => window.clearTimeout(timeout), { once: true })
    const current = () => !operation.signal.aborted && useShellStore.getState().view === 'home'
    try {
      if (!shellApi.retryHome || !shellApi.setHomeVisible) throw new Error('Home recovery unavailable')
      await shellApi.retryHome(target)
      if (!current()) return
      if (failure.reloadShell) { window.location.reload(); return }
      await shellApi.setHomeVisible(true, 'handoff')
      if (current()) onRecovered()
    } catch {
      if (!current()) return
      setError('此次加载失败，可以继续使用本地插件。')
      const latest = await shellApi.getHomeState?.().catch(() => undefined)
      if (current() && latest?.status === 'error' && latest.message) setError(latest.message)
    } finally {
      if (!operation.signal.aborted) {
        window.clearTimeout(timeout)
        retry.current = undefined
        setRetrying(undefined)
      }
    }
  }

  const search = query.trim().toLocaleLowerCase()
  const available = plugins.filter(plugin => plugin.installed && plugin.rootPath && plugin.enabled !== false)
  const empty = !loading && !available.length
  const matches = available.filter(plugin => !search || [plugin.name, plugin.category, plugin.id, ...(plugin.tags ?? [])]
    .some(value => typeof value === 'string' && value.toLocaleLowerCase().includes(search)))
  const launch = async (id: string) => {
    if (launching) return
    setLaunching(id)
    try { await openPlugin(id) }
    finally { setLaunching(undefined) }
  }

  return <section className="home-recovery" aria-label="本地插件" data-empty={empty || undefined}>
    <header className="home-recovery-heading">
      <h1>{empty ? '首页暂时无法打开' : '已安装插件'}</h1>
      {!empty && <label className="home-recovery-search">
        <SearchIcon size={16} />
        <Input type="search" aria-label="搜索本地插件" placeholder="搜索本地插件" value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && matches.length === 1) void launch(matches[0].id)
          }} />
      </label>}
      <Button onClick={() => {
        useShellStore.getState().setSettingsTab('appearance')
        useShellStore.getState().setView('settings')
      }}><SettingsIcon size={16} />打开设置</Button>
    </header>
    <div className="home-recovery-notice">
      <p role="status">{error ?? failure.message}</p>
      <div className="home-recovery-actions">
        <Button size="sm" variant={empty ? 'primary' : 'ghost'} disabled={Boolean(retrying)} onClick={() => void restart('current')}>
          <RotateCwIcon size={14} />{retrying === 'current' ? '重试中…' : failure.reloadShell ? '重新加载' : '重试首页'}
        </Button>
        <Button size="sm" disabled={Boolean(retrying)} onClick={() => void restart('builtin')}>
          {retrying === 'builtin' ? '恢复中…' : '恢复内置首页'}
        </Button>
        <Button size="sm" onClick={() => shellApi.quitApp?.()}>退出 eNest</Button>
      </div>
    </div>
    {matches.length > 0 ? <div className="home-recovery-list">
      {matches.map(plugin => {
        const busy = launching === plugin.id || tabs.some(tab => tab.pluginId === plugin.id && (tab.status === 'queued' || tab.status === 'loading'))
        return <Button key={plugin.id} aria-busy={busy} onClick={() => void launch(plugin.id)} title={plugin.name}>
          <PluginIcon className={busy ? 'enest-launching' : undefined} src={plugin.icon} glyph={plugin.glyph} size={36} />
          <span className="home-recovery-name">{plugin.name}</span>
        </Button>
      })}
    </div> : loading ? <p className="pk-loading-state" role="status">正在读取已安装插件…</p>
      : <p className="home-recovery-empty" role="status">{listFailed ? '无法读取本地插件，请重新加载 eNest。'
      : available.length ? '没有匹配的插件，请换个关键词。' : '当前没有已启用的插件。可将本地 .enestplugin 插件包拖到这里安装。'}</p>}
  </section>
}
