// 负责选择可信本地设置页或隔离设置页；快照、动作校验和故障回退不委托给主题。
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@renderer/components/ui/Button'
import { useI18n } from '@renderer/hooks/useI18n'
import { shellApi } from '@renderer/services/shellApi'
import { GpuRenderingSetting } from './GpuRenderingSetting'
import { waitForSettingsPaint } from './settingsPaint'
import { useShellStore } from '@renderer/stores/shellStore'
import type { NativeSettingsSection, ThemeSettingsAction, ThemeSettingsConfig, ThemeSettingsSnapshot, ThemeSettingsValue } from '@shared/types/themeSettings'
import './settingsSurface.css'

const DefaultSettingsPage = lazy(() => import('@renderer/themes/default/settings/DefaultSettingsPage').then(module => ({ default: module.DefaultSettingsPage })))

function SettingsPainted({ notify }: { notify?: () => Promise<void> }) {
  useLayoutEffect(() => {
    if (!notify) return
    const controller = new AbortController()
    void waitForSettingsPaint(controller.signal).then(() => { if (!controller.signal.aborted) return notify() })
    return () => controller.abort()
  }, [notify])
  return null
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const only = (value: Record<string, unknown>, keys: string[]): boolean => Object.keys(value).every(key => keys.includes(key))
function readAction(value: unknown): ThemeSettingsAction | null {
  if (!record(value)) return null
  if (value.type === 'native' && only(value, ['type', 'section']) && typeof value.section === 'string' && value.section.length <= 256) return value as unknown as ThemeSettingsAction
  if (value.type !== 'set' || !only(value, ['type', 'fieldId', 'value']) || typeof value.fieldId !== 'string' || !/^[a-f0-9]{64}$/.test(value.fieldId)) return null
  const fieldValue = value.value
  if (fieldValue !== null && typeof fieldValue !== 'boolean' && !(typeof fieldValue === 'number' && Number.isFinite(fieldValue)) && !(typeof fieldValue === 'string' && fieldValue.length <= 512)) return null
  return { type: 'set', fieldId: value.fieldId, value: fieldValue as ThemeSettingsValue }
}

function SettingsFrame({ config, snapshot, onNative, refresh, onFailure, onPainted }: {
  config: ThemeSettingsConfig; snapshot: ThemeSettingsSnapshot; onNative: (section: NativeSettingsSection) => void
  refresh: () => Promise<void>; onFailure: () => void; onPainted?: () => Promise<void>
}) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const publish = useRef<(() => void) | null>(null)
  const latest = useRef({ snapshot, onNative, refresh, onFailure })
  const [generation] = useState(() => crypto.randomUUID())
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => { latest.current = { snapshot, onNative, refresh, onFailure }; publish.current?.() })
  useLayoutEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    let disposed = false, connected = false, loaded = false, port: MessagePort | null = null
    let available = false, calls = 0
    const requests = new Set<string>(), recent = new Set<string>(), times: number[] = []
    const send = (message: object): void => { if (!disposed && port) port.postMessage({ ...message, generation }) }
    const active = (): void => {
      if (disposed || !available) return
      const bounds = frame.getBoundingClientRect()
      void shellApi.setThemeSettingsActive({ key: config.key, active: true, bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } })
        .then(accepted => { if (!accepted) fail() }).catch(fail)
    }
    function dispose(): void {
      if (disposed) return
      disposed = true
      window.clearTimeout(timer)
      window.removeEventListener('message', connect)
      frame!.removeEventListener('load', load)
      frame!.removeEventListener('error', fail)
      window.removeEventListener('resize', active)
      window.removeEventListener('scroll', active, true)
      observer.disconnect()
      if (port) { port.onmessage = null; port.onmessageerror = null; port.close(); port = null }
      publish.current = null
      requests.clear(); recent.clear(); times.length = 0
      void shellApi.setThemeSettingsActive({ key: config.key, active: false }).catch(() => undefined)
    }
    function fail(): void {
      if (disposed) return
      frame!.style.visibility = 'hidden'
      frame!.style.pointerEvents = 'none'
      dispose()
      latest.current.onFailure()
    }
    function consume(event: MessageEvent): boolean {
      for (const transferred of event.ports) transferred.close()
      const now = performance.now()
      while (times.length && times[0] <= now - 1000) times.shift()
      if (event.ports.length || times.length >= 100) { fail(); return false }
      times.push(now)
      return true
    }
    async function action(id: string, value: ThemeSettingsAction): Promise<void> {
      try {
        const result = await shellApi.dispatchThemeSettingsAction(config.key, value)
        if (disposed) return
        send({ type: 'action-result', id, result })
        if (result.ok && result.nativeSection) latest.current.onNative(result.nativeSection)
        else if (result.ok) await latest.current.refresh()
      } catch (error) {
        // IPC 失败（通道未注册、序列化错误、主进程已退出）要能看到原因；
        // 以前连 console 都没有，界面只显示一句通用文案。
        const detail = (error instanceof Error ? error.message : String(error)).trim().slice(0, 300)
        console.warn('[settings] theme action failed:', detail || error)
        if (!disposed) send({ type: 'action-result', id, result: { ok: false, error: detail || 'Settings action failed' } })
      }
      finally { requests.delete(id); calls-- }
    }
    function receive(event: MessageEvent): void {
      if (disposed || !consume(event)) return
      const message: unknown = event.data
      if (!record(message) || message.generation !== generation) { fail(); return }
      if (message.type === 'ready' && only(message, ['type', 'generation'])) {
        if (!available) {
          available = true
          window.clearTimeout(timer)
          frame!.style.visibility = 'visible'
          frame!.style.pointerEvents = 'auto'
          setReady(true)
          active()
        }
        return
      }
      if (!available || message.type !== 'action' || !only(message, ['type', 'generation', 'id', 'action']) || typeof message.id !== 'string' || !message.id || message.id.length > 128 || requests.has(message.id) || recent.has(message.id)) { fail(); return }
      const value = readAction(message.action)
      if (!value || calls >= 8) { send({ type: 'action-result', id: message.id, result: { ok: false, error: 'Invalid or busy settings action' } }); return }
      requests.add(message.id); recent.add(message.id); calls++
      if (recent.size > 256) recent.delete(recent.values().next().value!)
      void action(message.id, value)
    }
    function connect(event: MessageEvent): void {
      // 沙箱的 origin 不区分不同隔离文档，握手同时验证当前 frame、页面键和运行代次。
      if (disposed || event.source !== frame!.contentWindow || !consume(event)) return
      const message: unknown = event.data
      if (!record(message) || message.type !== 'enest-settings:connect') return
      if (connected || !only(message, ['type', 'key', 'generation']) || message.key !== config.key || message.generation !== generation) { fail(); return }
      connected = true
      try {
        const channel = new MessageChannel()
        port = channel.port1
        port.onmessage = receive; port.onmessageerror = fail; port.start()
        frame!.contentWindow!.postMessage({ type: 'enest-settings:port', key: config.key, generation }, '*', [channel.port2])
        send({ type: 'state', state: latest.current.snapshot })
      } catch { fail() }
    }
    // 旧文档即使保留了端口，新文档也没有资格继续使用这次设置会话。
    function load(): void { if (loaded) fail(); loaded = true }
    const observer = new ResizeObserver(active)
    const timer = window.setTimeout(fail, 8000)
    publish.current = () => { if (!disposed) send({ type: 'state', state: latest.current.snapshot }) }
    observer.observe(frame)
    window.addEventListener('message', connect)
    window.addEventListener('resize', active)
    window.addEventListener('scroll', active, true)
    frame.addEventListener('load', load)
    frame.addEventListener('error', fail)
    return dispose
  }, [config.key, config.url, generation])
  return <><iframe className="settings-theme-frame" ref={frameRef} src={`${config.url}#generation=${generation}`} sandbox="allow-scripts" referrerPolicy="no-referrer" title="Theme settings (isolated)" aria-hidden={!ready} tabIndex={ready ? 0 : -1} />
    {ready && <SettingsPainted notify={onPainted} />}</>
}

/**
 * 跨挂载保留上一次的设置数据。
 *
 * 设置页切走即卸载、切回即重新挂载，而挂载后要先走两趟 IPC
 * （getThemeSettingsConfig → getThemeSettingsSnapshot）才拿到数据。
 * 只靠组件内 state 的话，每次回到设置页都会先渲染一次"加载中"——
 * 用户看到的就是左上角一闪而过的过渡。
 *
 * 三层防闪：
 *  - 模块加载即预热：用户点开设置前几秒就开始拉 config/snapshot，
 *    首进大概率直接命中（原生设置页的懒加载 chunk 一并预取）；
 *  - `resolved` 记录"首趟 IPC 已结算"：主题没有设置页时 config 恒为
 *    null，那也是有效结果，不能每次挂载都退回 loading；
 *  - loading 分支不触发原生首页的交接。
 */
let cachedConfig: ThemeSettingsConfig | null = null
let cachedSnapshot: ThemeSettingsSnapshot | null = null
let resolved = false

void import('@renderer/themes/default/settings/DefaultSettingsPage').catch(() => undefined)
void (async () => {
  try {
    const next = await shellApi.getThemeSettingsConfig()
    const state = next ? await shellApi.getThemeSettingsSnapshot(next.key) : null
    if (!resolved) { resolved = true; cachedConfig = next; cachedSnapshot = state }
  } catch { /* 预热失败不打断：挂载后的 refresh 会重试 */ }
})()

/** Chooses the selected theme's presentation; native account/security dialogs never enter its realm. */
export function SettingsSurfaceController({ onPainted }: { onPainted?: () => Promise<void> } = {}) {
  const { locale } = useI18n()
  const en = locale === 'en-US'
  const [config, setConfig] = useState<ThemeSettingsConfig | null>(cachedConfig)
  const [snapshot, setSnapshot] = useState<ThemeSettingsSnapshot | null>(cachedSnapshot)
  // 预热/上一次已结算过就不再进入 loading 分支：直接渲染内容，refresh 在后台静默补齐。
  const [loading, setLoading] = useState(!resolved)
  const [failed, setFailed] = useState(false)
  const settingsTab = useShellStore(state => state.settingsTab)
  const previousTab = useRef(settingsTab)
  const [native, setNative] = useState(() => settingsTab !== 'general')
  const request = useRef(0)
  const key = useRef<string | null>(null)
  const refresh = useCallback(async () => {
    const sequence = ++request.current
    try {
      const next = await shellApi.getThemeSettingsConfig()
      const state = next ? await shellApi.getThemeSettingsSnapshot(next.key) : null
      if (sequence !== request.current) return
      if (key.current !== next?.key) { key.current = next?.key ?? null; setFailed(false) }
      resolved = true
      cachedConfig = next; cachedSnapshot = state
      setConfig(next); setSnapshot(state)
    } catch { if (sequence === request.current) setFailed(true) }
    finally { if (sequence === request.current) setLoading(false) }
  }, [])
  useEffect(() => {
    if (previousTab.current !== settingsTab) { previousTab.current = settingsTab; setNative(true) }
  }, [settingsTab])
  useEffect(() => {
    void refresh()
    const off = shellApi.onEvent(event => {
      if (event.type === 'plugin-open-settings') {
        useShellStore.getState().setSettingsTab(`p:${event.pluginId}`)
        setNative(true)
      } else if (event.type === 'set-view' && event.view === 'settings' && event.sectionId) {
        useShellStore.getState().setSettingsTab(event.sectionId)
        setNative(true)
      }
      if (['appearance-changed', 'theme-packs-changed', 'plugins-changed', 'settings-changed', 'settings-sections', 'plugin-settings-changed', 'locale-changed'].includes(event.type)) void refresh()
    })
    return () => { request.current++; off() }
  }, [refresh])
  const openNative = useCallback((section: NativeSettingsSection) => {
    useShellStore.getState().setSettingsTab(section === 'theme' ? 'appearance' : section)
    setNative(true)
  }, [])
  const fallback = <Suspense fallback={<div className="settings-surface-controller" role="status" aria-busy="true" />}>
    <DefaultSettingsPage onPainted={onPainted} readHomeFrame={shellApi.getHomeTransitionFrame} />
  </Suspense>
  if (loading) return <div className="settings-surface-controller" role="status" aria-busy="true" />
  if (!config && !failed) return fallback
  if (failed || !config || !snapshot) return <div className="settings-surface-controller">
    <div className="settings-surface-toolbar" role="status">
      <span>{en ? 'Theme settings are unavailable. Showing system settings.' : '主题设置暂不可用，已显示系统设置。'}</span>
      <Button size="sm" variant="ghost" onClick={() => { setNative(false); setFailed(false); setLoading(true); void refresh() }}>{en ? 'Retry theme' : '重试主题设置'}</Button>
    </div>
    {fallback}
  </div>
  return <div className="settings-surface-controller">
    <div className="settings-surface-toolbar">
      {native ? <Button size="sm" variant="ghost" onClick={() => { setNative(false); void refresh() }}>{en ? 'Back to theme settings' : '返回主题设置'}</Button> : <span>{en ? 'Theme settings' : '主题设置'}</span>}
      {!native && <GpuRenderingSetting />}
      <Button size="sm" variant="ghost" onClick={() => openNative('general')}>{en ? 'System & security' : '系统与安全设置'}</Button>
    </div>
    {native ? fallback : <SettingsFrame key={config.key} config={config} snapshot={snapshot} onNative={openNative} refresh={refresh} onFailure={() => setFailed(true)} onPainted={onPainted} />}
  </div>
}
