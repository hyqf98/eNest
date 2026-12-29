/**
 * McpServiceSection — 设置 → 通用 → MCP 服务管理
 * 启用/端口、运行状态、连接配置复制与已注册工具目录。
 * 仅壳视图可调用（原生 IPC 已校验 sender 角色）；mock 预览不轮询。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRightIcon, CopyIcon, PlugIcon, RotateCwIcon } from '@renderer/components/icons'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Switch } from '@renderer/components/ui/Switch'
import { Input } from '@renderer/components/ui/Input'
import { useI18n } from '@renderer/hooks/useI18n'
import { isMockShell, shellApi } from '@renderer/services/shellApi'
import { notify } from '@renderer/features/notification/notifyService'
import { useShellStore } from '@renderer/stores/shellStore'
import type { McpCatalogToolState, McpStatus } from '@shared/types/mcpSettings'
import type { McpToolSwitchSettings } from '@shared/types/mcpToolSwitch'
import type { PluginSummary } from '@shared/types/plugin/market'
import { SettingsPluginRow } from './SettingsPluginRow'
import { SettingsEmpty } from './SettingsFields'

const STATE_KEYS: Record<McpStatus['state'], { key: string; cls: string }> = {
  disabled: { key: 'settings.mcpState.disabled', cls: 'mcp-state-off' },
  starting: { key: 'settings.mcpState.starting', cls: 'mcp-state-warn' },
  running: { key: 'settings.mcpState.running', cls: 'mcp-state-on' },
  error: { key: 'settings.mcpState.error', cls: 'mcp-state-error' },
}

function formatTime(ts: number): string {
  try { return new Date(ts).toLocaleTimeString() } catch { return '—' }
}

function McpPluginTools({ pluginId, plugin, tools, switches, busy, onTogglePlugin, onToggleTool }: {
  pluginId: string
  plugin?: PluginSummary
  tools: McpCatalogToolState[]
  switches: McpToolSwitchSettings
  busy: boolean
  onTogglePlugin(pluginId: string, enabled: boolean): void
  onToggleTool(pluginId: string, toolId: string, enabled: boolean): void
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const switchState = switches[pluginId]
  // 插件级关闭优先：整组关掉时子项开关跟着变灰，避免「明明关了单个却还亮着」的错觉。
  const pluginEnabled = !switchState?.disabled
  const enabledCount = tools.filter(tool => tool.enabled).length
  return (
    <details className="mcp-tool-group" onToggle={event => setExpanded(event.currentTarget.open)}>
      <SettingsPluginRow
        as="summary"
        plugin={plugin ?? { id: pluginId, name: tools[0]?.pluginName || pluginId }}
        detail={pluginId}
        badges={<>
          {plugin?.dev && <span className="tag">{t('devConsole.developing')}</span>}
          <span className={`tag${enabledCount === 0 ? ' mcp-tag-off' : ''}`}>
            {t('mcp.toolCountEnabled', { enabled: enabledCount, count: tools.length })}
          </span>
        </>}
      >
        <Switch
          checked={pluginEnabled}
          disabled={busy}
          onCheckedChange={checked => onTogglePlugin(pluginId, checked)}
          aria-label={t('mcp.pluginSwitchLabel', { name: plugin?.name ?? pluginId })}
          title={t('mcp.pluginSwitchLabel', { name: plugin?.name ?? pluginId })}
        />
        <ChevronRightIcon className="mcp-tool-group-caret" size={16} />
      </SettingsPluginRow>
      {expanded && (
        <div className="mcp-tool-group-body">
          {tools.map(tool => (
            <div className={`mcp-tool-item${pluginEnabled && tool.enabled ? '' : ' mcp-tool-off'}`} key={tool.id}>
              <div className="mcp-tool-name">
                <code>{tool.id}</code>
                {tool.title && <span className="desc">{tool.title}</span>}
                <Switch
                  className="switch mcp-tool-switch"
                  checked={tool.enabled}
                  disabled={busy || !pluginEnabled}
                  onCheckedChange={checked => onToggleTool(pluginId, tool.id, checked)}
                  aria-label={t('mcp.toolSwitchLabel', { id: tool.id })}
                  title={pluginEnabled ? t('mcp.toolSwitchLabel', { id: tool.id }) : t('mcp.pluginSwitchOffHint')}
                />
              </div>
              {tool.description && <p className="mcp-tool-desc">{tool.description}</p>}
            </div>
          ))}
        </div>
      )}
    </details>
  )
}

export function McpServiceSection() {
  const { t } = useI18n()
  const plugins = useShellStore(state => state.plugins)
  const [status, setStatus] = useState<McpStatus | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [portDraft, setPortDraft] = useState<string | null>(null)
  const [operation, setOperation] = useState<'configure' | 'copy' | null>(null)
  const busy = operation !== null
  const [tools, setTools] = useState<McpCatalogToolState[] | null>(null)
  const [toolSwitches, setToolSwitches] = useState<McpToolSwitchSettings>({})
  const [switchBusy, setSwitchBusy] = useState(false)
  const [toolsLoading, setToolsLoading] = useState(false)
  const [toolsError, setToolsError] = useState<string | null>(null)
  const [catalogRefresh, setCatalogRefresh] = useState(0)
  const running = status?.state === 'running'
  const portText = portDraft ?? String(status?.configuration.port ?? 43921)
  const hasCalls = Boolean(status?.recentCalls.length)
  const serviceCard = useRef<HTMLDivElement>(null), callsCard = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const statusRead = useRef<Promise<void> | null>(null), configuring = useRef(false)
  const revision = useRef(0)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    revision.current++
    return () => { mounted.current = false; revision.current++; statusRead.current = null }
  }, [])

  useEffect(() => {
    const intersecting = new Set<Element>()
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) intersecting.add(entry.target)
        else intersecting.delete(entry.target)
      }
      update()
    })
    function update() { setVisible(!document.hidden && (!observer || intersecting.size > 0)) }
    for (const card of [serviceCard.current, callsCard.current]) if (card) observer?.observe(card)
    document.addEventListener('visibilitychange', update)
    update()
    return () => { observer?.disconnect(); document.removeEventListener('visibilitychange', update) }
  }, [hasCalls])

  useEffect(() => {
    setToolsError(null)
    // 工具目录只在服务启动后展示，也就只在启动后读取；关闭状态下不必拉整份目录。
    if (!visible || !running) return
    let current = true
    setToolsLoading(true)
    void (async () => {
      try {
        const all: McpCatalogToolState[] = []
        let mergedSwitches: McpToolSwitchSettings = {}
        let cursor: string | undefined
        do {
          const page = await shellApi.listMcpToolStates({ cursor, limit: 100 })
          if (!current) return
          all.push(...page.tools)
          // 开关表每页都回同一份，取最后一页的即可（分页期间以最新为准）。
          mergedSwitches = page.switches ?? mergedSwitches
          cursor = page.nextCursor
        } while (cursor)
        setTools(all)
        setToolSwitches(mergedSwitches)
      } catch (error) {
        if (current) {
          setTools(null)
          setToolsError(error instanceof Error ? error.message : String(error))
        }
      } finally {
        if (current) setToolsLoading(false)
      }
    })()
    return () => { current = false }
  }, [running, visible, plugins, catalogRefresh])

  // 合并重复状态读取；配置写入推进 revision，读请求晚回也不能覆盖新设置。
  const refresh = useCallback(() => {
    if (configuring.current || statusRead.current) return statusRead.current
    const current = revision.current
    const task = shellApi.getMcpStatus().then(next => {
      if (!mounted.current || current !== revision.current) return
      setStatus(next)
      setLoadError(null)
    }).catch(error => {
      if (mounted.current && current === revision.current) setLoadError(error instanceof Error ? error.message : String(error))
    }).finally(() => { if (statusRead.current === task) statusRead.current = null })
    statusRead.current = task
    return task
  }, [])

  useEffect(() => {
    if (!visible) return
    void refresh()
    if (isMockShell) return
    const timer = setInterval(() => { void refresh() }, 3000)
    return () => clearInterval(timer)
  }, [refresh, visible])

  const applyConfig = async (enabled: boolean, port: number) => {
    if (busy || configuring.current) return
    configuring.current = true
    const current = ++revision.current
    setOperation('configure')
    try {
      await statusRead.current
      if (!mounted.current || current !== revision.current) return
      const next = await shellApi.configureMcp({ enabled, port })
      if (!mounted.current || current !== revision.current) return
      setStatus(next)
      setPortDraft(null)
      setLoadError(null)
      if (next.state === 'error' && next.error) notify.error(next.error)
    } catch (error) {
      if (mounted.current && current === revision.current) {
        notify.error(error instanceof Error ? error.message : String(error))
        setPortDraft(null)
      }
    } finally {
      configuring.current = false
      if (mounted.current && current === revision.current) setOperation(null)
    }
  }

  const handleToggle = (checked: boolean) => {
    const port = Number(portText)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      notify.error(t('settings.mcpState.portInvalid'))
      return
    }
    void applyConfig(checked, port)
  }

  const handleApplyPort = () => {
    const port = Number(portText)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      notify.error(t('settings.mcpState.portInvalid'))
      setPortDraft(null)
      return
    }
    const enabled = status?.configuration.enabled ?? false
    if (port === status?.configuration.port) { setPortDraft(null); return }
    void applyConfig(enabled, port)
  }

  const handleCopyConnection = async () => {
    setOperation('copy')
    try {
      await shellApi.copyMcpConnectionConfig()
      notify.success(t('settings.mcpState.connectionCopied'))
    } catch (error) {
      notify.error(error instanceof Error ? error.message : String(error))
    } finally {
      setOperation(null)
    }
  }

  /**
   * 写开关：先乐观更新本地状态，失败再回滚并提示。
   * 开关是纯本地裁决，不需要重启 MCP 服务；目录下一次读取就会生效。
   */
  const applySwitch = async (pluginId: string, next: { disabled?: boolean; disabledTools?: string[] }) => {
    if (switchBusy) return
    const previous = toolSwitches
    const previousTools = tools
    setSwitchBusy(true)
    // 乐观投影：合并而不是覆盖。只改单工具时不能把插件级 disabled 冲掉，
    // 否则界面会短暂显示成「整组可用」。
    const merged = { ...(previous[pluginId] ?? {}), ...next }
    setToolSwitches(prev => ({ ...prev, [pluginId]: merged }))
    setTools(prev => prev?.map(tool => tool.pluginId !== pluginId ? tool : {
      ...tool,
      enabled: !merged.disabled && !merged.disabledTools?.includes(tool.id)
    }) ?? prev)
    try {
      const saved = await shellApi.setMcpToolSwitch({ pluginId, ...next })
      setToolSwitches(prev => {
        const copy = { ...prev }
        if (saved.disabled || saved.disabledTools?.length) copy[pluginId] = saved
        else delete copy[pluginId]
        return copy
      })
    } catch (error) {
      setToolSwitches(previous)
      setTools(previousTools)
      notify.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSwitchBusy(false)
    }
  }

  const handleTogglePluginTools = (pluginId: string, enabled: boolean) => {
    void applySwitch(pluginId, { disabled: !enabled })
  }

  const handleToggleSingleTool = (pluginId: string, toolId: string, enabled: boolean) => {
    const current = new Set(toolSwitches[pluginId]?.disabledTools ?? [])
    if (enabled) current.delete(toolId)
    else current.add(toolId)
    void applySwitch(pluginId, { disabledTools: Array.from(current) })
  }

  const stateMeta = status ? STATE_KEYS[status.state] : null

  const groupedTools = useMemo(() => {
    const summaries = new Map(plugins.map(plugin => [plugin.id, plugin]))
    const groups = new Map<string, McpCatalogToolState[]>()
    for (const tool of tools ?? []) {
      const group = groups.get(tool.pluginId)
      if (group) group.push(tool)
      else groups.set(tool.pluginId, [tool])
    }
    return Array.from(groups, ([pluginId, tools]) => ({ pluginId, tools, plugin: summaries.get(pluginId) }))
      .filter(({ plugin }) => !plugin || (plugin.installed && plugin.enabled !== false))
  }, [plugins, tools])

  return (
    <>
      <div className="s-card" ref={serviceCard}>
        <div className="mcp-card-head">
          <div className="mcp-card-head-copy">
            <h2>{t('mcp.title')}</h2>
            <p className="hint">{t('mcp.subtitle')}</p>
          </div>
          <div className="mcp-card-head-actions">
            <Switch
              checked={status?.configuration.enabled ?? false}
              onCheckedChange={handleToggle}
              disabled={busy || !status}
              aria-label={t('mcp.enable')}
              title={t('mcp.enable')}
            />
            {/* 关闭时不显示状态文字：开关本身已经说明服务没开，再挂一个「未启用」是重复。 */}
            {(!status && !loadError) || operation === 'configure'
              ? <span className="pk-loading-state is-compact" role="status">{t('common.loading')}</span>
              : stateMeta && status?.state !== 'disabled' && <span className={`mcp-state ${stateMeta.cls}`} role="status">
                  {status?.state === 'starting' && <span className="enest-runner" aria-hidden="true" />}
                  {t(stateMeta.key)}
                </span>}
          </div>
        </div>

        {/* 端口与地址只在服务启动后展示；未启用时不暴露空地址。地址与端口同一行。 */}
        {running ? (
          <>
            <div className="mcp-endpoint" role="group" aria-label={t('mcp.endpoint')}>
              {/* 地址与端口合成一个控件：地址占主体，端口固定窄列，与数据目录同一个外观。 */}
              <div className="settings-combo">
                <span className="mcp-endpoint-label">{t('mcp.endpoint')}</span>
                <code className="settings-combo-text mcp-endpoint-value">{status.endpoint}</code>
                <span className="mcp-endpoint-label">{t('mcp.port')}</span>
                <Input
                  className="mcp-port-input settings-combo-narrow"
                  value={portText}
                  inputMode="numeric"
                  aria-label={t('mcp.port')}
                  disabled={busy}
                  onChange={(e) => setPortDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 5))}
                  onBlur={handleApplyPort}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleApplyPort() }}
                />
              </div>
              {/* 端口提示独占一行：挤在地址/端口同一行时只会分到一小段宽度，右侧明明空着却折成多行。 */}
              <p className="mcp-endpoint-hint">{t('mcp.portHint')}</p>
            </div>
            <div className="mcp-actions">
              <IconButton label={t('mcp.copyConnection')} icon={<CopyIcon />} disabled={busy} aria-busy={operation === 'copy'} onClick={() => void handleCopyConnection()} />
              <IconButton label={t('mcp.refresh')} icon={<RotateCwIcon />} disabled={toolsLoading} aria-busy={toolsLoading && tools !== null} onClick={() => { void refresh(); setCatalogRefresh(value => value + 1) }} />
            </div>
          </>
        ) : null}

        {status?.state === 'error' && status.error ? (
          <p className="mcp-error">{status.error}</p>
        ) : null}
        {!status && loadError ? <p className="mcp-error">{loadError}</p> : null}

        {/* 工具目录只在服务启动后出现：关闭时开关与「已注册工具」一起藏起来，页面上只留服务开关。 */}
        {running && (
          <div className="mcp-tools-block" aria-busy={toolsLoading}>
            <div className="dev-card-head">
              <h3 className="mcp-tools-title">{t('mcp.toolsTitle')}</h3>
            </div>
            {tools === null && toolsLoading && <div className="pk-loading-state" role="status">{t('common.loading')}</div>}
            {toolsError ? <p className="mcp-error" role="alert">{toolsError}</p> : groupedTools.length > 0 ? (
              <div className="dev-plugin-list" data-scrollbar="auto-hide">
                {groupedTools.map(group => (
                  <McpPluginTools
                    key={group.pluginId}
                    {...group}
                    switches={toolSwitches}
                    busy={switchBusy}
                    onTogglePlugin={handleTogglePluginTools}
                    onToggleTool={handleToggleSingleTool}
                  />
                ))}
              </div>
            ) : tools !== null && <SettingsEmpty icon={<PlugIcon />} title={t('mcp.toolsEmpty')} />}
          </div>
        )}
      </div>

      {status && status.recentCalls.length > 0 ? (
        <div className="s-card" ref={callsCard}>
          <div className="dev-card-head">
            <h2 className="mcp-calls-title">{t('mcp.recentCalls')}</h2>
            <span className="tag">{status.recentCalls.length}</span>
          </div>
          <div className="mcp-call-list">
            {status.recentCalls.map((call) => (
              <div className="mcp-call-item" key={call.requestId}>
                <span className="desc">{formatTime(call.startedAt)}</span>
                <code>{call.pluginId} · {call.toolId}</code>
                <span className={`mcp-call-status ${call.status === 'success' ? 'ok' : call.status === 'cancelled' ? 'warn' : 'bad'}`}>
                  {call.status}{call.errorCode ? ` · ${call.errorCode}` : ''}
                </span>
                <span className="desc">{call.durationMs}ms</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </>
  )
}
