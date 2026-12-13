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

const importSettingsPage = () => import('@renderer/themes/default/settings/DefaultSettingsPage').then(module => ({ default: module.DefaultSettingsPage }))
let settingsPage: ReturnType<typeof importSettingsPage> | undefined
const loadSettingsPage = () => settingsPage ??= importSettingsPage().catch(error => {
  settingsPage = undefined
  throw error
})
const DefaultSettingsPage = lazy(loadSettingsPage)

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

function SettingsFrame({ config, snapshot, revision, onNative, refresh, onFailure, onPainted }: {
  config: ThemeSettingsConfig; snapshot: ThemeSettingsSnapshot; revision: number; onNative: (section: NativeSettingsSection) => void
  refresh: () => Promise<void>; onFailure: () => void; onPainted?: () => Promise<void>
}) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const publish = useRef<(() => void) | null>(null)
  const latest = useRef({ snapshot, revision, onNative, refresh, onFailure })
  const [generation] = useState(() => crypto.randomUUID())
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => { latest.current = { snapshot, revision, onNative, refresh, onFailure }; publish.current?.() })
  useLayoutEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    let disposed = false, connected = false, loaded = false, port: MessagePort | null = null
    let available = false, calls = 0
    const requests = new Set<string>(), recent = new Set<string>(), times: number[] = []
    const send = (message: object): void => { if (!disposed && port) port.postMessage({ ...message, generation }) }
    const sendSnapshot = () => {
      if (latest.current.revision === surfaceRevision) send({ type: 'state', state: latest.current.snapshot })
    }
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
        sendSnapshot()
      } catch { fail() }
    }
    // 旧文档即使保留了端口，新文档也没有资格继续使用这次设置会话。
    function load(): void { if (loaded) fail(); loaded = true }
    const observer = new ResizeObserver(active)
    const timer = window.setTimeout(fail, 8000)
    publish.current = sendSnapshot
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

type SettingsSurface = { config: ThemeSettingsConfig | null; snapshot: ThemeSettingsSnapshot | null; revision: number }
const invalidations = new Set(['appearance-changed', 'theme-packs-changed', 'plugins-changed', 'settings-changed', 'settings-sections', 'plugin-settings-changed', 'locale-changed'])
const surfaceListeners = new Set<() => void>()
let surfaceRevision = 0
let cachedConfig: ThemeSettingsConfig | null | undefined
let configRead: Promise<ThemeSettingsConfig | null> | undefined
let surfaceRead: Promise<SettingsSurface> | undefined
let settingsOpened = false

export function invalidateSettingsSurface(eventType: string): void {
  if (!invalidations.has(eventType)) return
  surfaceRevision++
  cachedConfig = undefined
  configRead = undefined
  surfaceRead = undefined
  for (const refresh of surfaceListeners) refresh()
}

function readSettingsConfig(): Promise<ThemeSettingsConfig | null> {
  if (configRead) return configRead
  const flight = shellApi.getThemeSettingsConfig().then(config => {
    if (configRead === flight) cachedConfig = config
    return config
  }).finally(() => { if (configRead === flight) configRead = undefined })
  configRead = flight
  return flight
}

function readSettingsSurface(reuseConfig: boolean): Promise<SettingsSurface> {
  if (surfaceRead) return surfaceRead
  const revision = surfaceRevision
  const selection = reuseConfig && cachedConfig !== undefined ? Promise.resolve(cachedConfig) : readSettingsConfig()
  const flight = selection.then(async config => {
    if (revision !== surfaceRevision) throw new Error('Settings surface retired')
    const snapshot = config ? await shellApi.getThemeSettingsSnapshot(config.key) : null
    return { config, snapshot, revision }
  }).finally(() => { if (surfaceRead === flight) surfaceRead = undefined })
  surfaceRead = flight
  return flight
}

export function scheduleSettingsPreload(signal: AbortSignal): void {
  if (settingsOpened || signal.aborted || !window.requestIdleCallback) return
  let idle: number | undefined
  const schedule = () => {
    if (document.hidden || idle !== undefined || settingsOpened || signal.aborted) return
    idle = window.requestIdleCallback(() => {
      idle = undefined
      if (document.hidden || settingsOpened || signal.aborted) return
      document.removeEventListener('visibilitychange', schedule)
      void loadSettingsPage().catch(() => undefined)
      if (cachedConfig === undefined) void readSettingsConfig().catch(() => undefined)
    })
  }
  document.addEventListener('visibilitychange', schedule, { signal })
  signal.addEventListener('abort', () => { if (idle !== undefined) window.cancelIdleCallback(idle) }, { once: true })
  schedule()
}

/** Chooses the selected theme's presentation; native account/security dialogs never enter its realm. */
export function SettingsSurfaceController({ onPainted }: { onPainted?: () => Promise<void> } = {}) {
  const { locale } = useI18n()
  const en = locale === 'en-US'
  const [initial] = useState(() => !settingsOpened && cachedConfig === null ? surfaceRevision : undefined)
  const [{ config, snapshot, revision }, setSurface] = useState<SettingsSurface>(() => ({ config: null, snapshot: null, revision: surfaceRevision }))
  const [loading, setLoading] = useState(cachedConfig !== null)
  const [failed, setFailed] = useState(false)
  const settingsTab = useShellStore(state => state.settingsTab)
  const previousTab = useRef(settingsTab)
  const [native, setNative] = useState(() => settingsTab !== 'general')
  const request = useRef(0)
  const key = useRef<string | null>(config?.key ?? null)
  const refresh = useCallback(async (reuseConfig = false) => {
    const sequence = ++request.current
    try {
      const next = await readSettingsSurface(reuseConfig)
      if (sequence !== request.current || next.revision !== surfaceRevision) return
      if (key.current !== next.config?.key) { key.current = next.config?.key ?? null; setFailed(false) }
      setSurface(next)
    } catch { if (sequence === request.current) setFailed(true) }
    finally { if (sequence === request.current) setLoading(false) }
  }, [])
  useEffect(() => {
    if (previousTab.current !== settingsTab) { previousTab.current = settingsTab; setNative(true) }
  }, [settingsTab])
  useLayoutEffect(() => {
    const firstOpen = !settingsOpened
    settingsOpened = true
    const update = () => { void refresh() }
    surfaceListeners.add(update)
    void loadSettingsPage().catch(() => undefined)
    if (initial !== surfaceRevision) void refresh(firstOpen)
    const off = shellApi.onEvent(event => {
      if (event.type === 'plugin-open-settings') {
        useShellStore.getState().setSettingsTab(`p:${event.pluginId}`)
        setNative(true)
      } else if (event.type === 'set-view' && event.view === 'settings' && event.sectionId) {
        useShellStore.getState().setSettingsTab(event.sectionId)
        setNative(true)
      }
    })
    return () => { request.current++; surfaceListeners.delete(update); off() }
  }, [initial, refresh])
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
    {native ? fallback : <SettingsFrame key={config.key} config={config} snapshot={snapshot} revision={revision} onNative={openNative} refresh={refresh} onFailure={() => setFailed(true)} onPainted={onPainted} />}
  </div>
}
