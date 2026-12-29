/**
 * 一张托盘卡片的隔离小窗：沙箱 iframe 加一座消息桥。
 *
 * 卡片页面运行在不可信的源里，只经桥说话。宿主这边校验来源窗口、授权键与代次，
 * 并逐字段核对每个动作（报高度、请求打开）；任何违规都让这张卡片停摆，不影响别的卡片。
 */
import { forwardRef, useCallback, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { TrayCardAction, TrayCardHostMessage, TrayCardTheme, TrayPanelApi, TrayPanelCard, TrayPanelEvent, TrayPanelRequest, TrayPanelResult } from '@shared/types/tray'
import { clampTrayCardHeight, TRAY_CARD_MAX_HEIGHT, TRAY_CARD_MIN_HEIGHT } from '@shared/tray/geometry'
import { trayCardLabels } from '@renderer/i18n/trayCard'

const READY_TIMEOUT_MS = 8000
const BRIDGE_RETRY_MS = 650
const MESSAGE_LIMIT = 120
const ID_LIMIT = 64
const CODE_LIMIT = 64

type Phase = 'loading' | 'requesting' | 'ready' | 'failed'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key))
}

/** 卡片页面能发出的只有这两种动作；键集合必须精确匹配。 */
function readAction(value: unknown): TrayCardAction | 'invalid' | null {
  if (!isRecord(value)) return null
  if (value.type === 'height') {
    return hasOnlyKeys(value, ['type', 'height']) && typeof value.height === 'number' && Number.isFinite(value.height) && value.height > 0 && value.height <= TRAY_CARD_MAX_HEIGHT * 4
      ? { type: 'height', height: value.height } : 'invalid'
  }
  if (value.type === 'open') {
    if (hasOnlyKeys(value, ['type'])) return { type: 'open' }
    return hasOnlyKeys(value, ['type', 'code']) && typeof value.code === 'string' && value.code.length > 0 && value.code.length <= CODE_LIMIT
      ? { type: 'open', code: value.code } : 'invalid'
  }
  return null
}

/** 从隔离地址里取出授权键；握手时用它核对「发消息的框确实是这张卡片」。 */
function cardSession(url: string, retryDeadline?: number) {
  const generation = crypto.randomUUID()
  const key = new URL(url).pathname.split('/')[1] ?? ''
  return { key, generation, src: `${url}#generation=${generation}`, retryDeadline }
}

export interface TrayCardFrameHandle {
  suppressClick(): void
  /** 主进程送来了这张卡片的内容，经桥转给卡片页面。 */
  deliver(event: Extract<TrayPanelEvent, { type: 'card-data' }>): void
}

interface TrayCardFrameProps {
  bridge: TrayPanelApi
  card: TrayPanelCard
  locale: keyof typeof trayCardLabels
  theme: TrayCardTheme
}

export const TrayCardFrame = forwardRef<TrayCardFrameHandle, TrayCardFrameProps>(function TrayCardFrame({ bridge, card, locale, theme }, ref) {
  const labels = trayCardLabels[locale]
  const [session, setSession] = useState(() => cardSession(card.url))
  const [phase, setPhase] = useState<Phase>('loading')
  const failed = phase === 'failed'
  const connected = phase === 'requesting' || phase === 'ready'
  const [measured, setMeasured] = useState(false)
  // 已经主动报出自然高度的卡片可以先展示自身的等待画面。首次数据到达前仍不接受操作。
  const showContent = phase === 'ready' || (phase === 'requesting' && measured)
  const [height, setHeight] = useState(card.height)
  const reportedHeight = useRef(card.height)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const portRef = useRef<MessagePort | null>(null)

  const disconnect = useCallback((): void => {
    const port = portRef.current
    portRef.current = null
    if (port) { port.onmessage = null; port.onmessageerror = null; port.close() }
  }, [])

  const send = useCallback((message: TrayCardHostMessage): boolean => {
    const port = portRef.current
    if (!port) return false
    try { port.postMessage({ ...message, generation: session.generation }); return true } catch { return false }
  }, [session.generation])

  useImperativeHandle(ref, () => ({
    suppressClick: () => { send({ type: 'suppress-click' }) },
    deliver: ({ reqId, data, failed }) => {
      if (phase !== 'requesting' && phase !== 'ready') return
      const delivered = !failed && send({ type: 'data', reqId, data })
      setPhase(delivered ? 'ready' : 'failed')
    }
  }), [phase, send])

  const resize = useCallback((next: number): void => {
    if (next === reportedHeight.current) return
    reportedHeight.current = next
    setHeight(next)
    void bridge.request({ type: 'card-height', handle: card.handle, height: next }).catch(() => {})
  }, [bridge, card.handle])

  useLayoutEffect(() => {
    // 失败态收成一行时同步缩小原生面板，避免在下方留下大块空白。
    if (failed) { resize(TRAY_CARD_MIN_HEIGHT); return }
    const frame = frameRef.current
    if (!frame) return
    let disposed = false, ready = false, attached = false
    let untransferred: MessagePort | null = null
    const deadline = session.retryDeadline ?? performance.now() + READY_TIMEOUT_MS
    // 桥是入口中的第一个脚本。只在它完全没有响应时重建一次子框，共用原来的总时限。
    // 已连接但正在异步初始化的卡片继续等待，不重复执行插件命令。
    const reconnect = session.retryDeadline === undefined ? window.setTimeout(() => {
      if (disposed || attached || performance.now() >= deadline) return
      disposed = true
      setSession(cardSession(card.url, deadline))
    }, BRIDGE_RETRY_MS) : undefined
    const messageTimes: number[] = []
    const fail = (): void => {
      if (disposed) return
      disposed = true
      ready = false
      window.clearTimeout(reconnect)
      window.clearTimeout(timer)
      disconnect()
      untransferred?.close(); untransferred = null
      setPhase('failed')
    }
    const timer = window.setTimeout(fail, Math.max(0, deadline - performance.now()))
    const acceptMessage = (): boolean => {
      const now = performance.now()
      while (messageTimes.length && messageTimes[0] <= now - 1000) messageTimes.shift()
      if (messageTimes.length >= MESSAGE_LIMIT) { fail(); return false }
      messageTimes.push(now)
      return true
    }
    const request = async (request: TrayPanelRequest): Promise<TrayPanelResult> => {
      try { return await bridge.request(request) } catch { return { ok: false, error: 'stale' } }
    }
    const runAction = async (id: string, action: TrayCardAction): Promise<void> => {
      const handle = card.handle
      if (action.type === 'height') {
        const next = clampTrayCardHeight(action.height)
        if (next !== null) {
          setMeasured(true)
          resize(next)
        }
        return
      }
      const result = await request({ type: 'card-open', handle, ...(action.code !== undefined ? { code: action.code } : {}) })
      if (!disposed) send({ type: 'action-result', id, result })
    }
    const receivePort = (event: MessageEvent<unknown>): void => {
      if (disposed) return
      // 握手之后不应再传端口过来；带了就是违规。
      if (event.ports.length) { event.ports.forEach(port => port.close()); fail(); return }
      if (!acceptMessage()) return
      const message = event.data
      if (!isRecord(message) || message.generation !== session.generation) { fail(); return }
      if (message.type === 'ready') {
        if (ready || !hasOnlyKeys(message, ['type', 'generation'])) { fail(); return }
        ready = true
        window.clearTimeout(timer)
        setPhase('requesting')
        return
      }
      if (message.type !== 'action' || !hasOnlyKeys(message, ['type', 'generation', 'id', 'action'])) { fail(); return }
      if (typeof message.id !== 'string' || message.id.length > ID_LIMIT) { fail(); return }
      const action = readAction(message.action)
      // 不认识的消息类型说明桥被篡改或版本不符，整张卡片停摆；字段不合法的动作只拒绝这一次。
      if (action === null) { fail(); return }
      if (action === 'invalid') { send({ type: 'action-result', id: message.id, result: { ok: false, error: 'invalid action' } }); return }
      void runAction(message.id, action)
    }
    const receiveConnect = (event: MessageEvent<unknown>): void => {
      const target = frame.contentWindow
      if (disposed || attached || !target || event.source !== target) return
      if (event.ports.length) { event.ports.forEach(port => port.close()); fail(); return }
      if (!acceptMessage()) return
      const message = event.data
      if (!isRecord(message) || message.type !== 'enest-tray-card:connect') return
      if (!hasOnlyKeys(message, ['type', 'key', 'generation']) || message.key !== session.key || message.generation !== session.generation) { fail(); return }
      attached = true
      window.clearTimeout(reconnect)
      try {
        const channel = new MessageChannel()
        untransferred = channel.port2
        channel.port1.onmessage = receivePort
        channel.port1.onmessageerror = fail
        channel.port1.start()
        portRef.current = channel.port1
        target.postMessage({ type: 'enest-tray-card:port', key: session.key, generation: session.generation }, '*', [untransferred])
        untransferred = null
      } catch { fail() }
    }
    window.addEventListener('message', receiveConnect)
    frame.addEventListener('error', fail)
    return () => {
      disposed = true
      window.clearTimeout(reconnect)
      window.clearTimeout(timer)
      window.removeEventListener('message', receiveConnect)
      frame.removeEventListener('error', fail)
      disconnect()
      untransferred?.close(); untransferred = null
    }
    // 会话键与代次在一次挂载内固定；卡片换地址时由父组件换 key 重建。
  }, [session, disconnect, bridge, card.handle, card.url, send, failed, resize])

  // 首次查询前先让卡片套用颜色和字体。后续换主题不重复唤起插件。
  useLayoutEffect(() => {
    if (connected && !send({ type: 'theme', theme })) setPhase('failed')
  }, [theme, connected, send])

  useLayoutEffect(() => {
    if (phase !== 'requesting') return
    let active = true
    const fail = () => { if (active) setPhase('failed') }
    void bridge.request({ type: 'card-ready', handle: card.handle }).then(result => {
      if (!result.ok) fail()
    }, fail)
    return () => { active = false }
  }, [bridge, card.handle, phase])

  const retry = (): void => {
    setMeasured(false)
    setPhase('loading')
    setSession(cardSession(card.url))
  }

  return (
    <section className="tray-card" data-state={phase} style={{ height }} aria-label={card.title}>
      {!showContent && (
        <div className="tray-card__status" role="status">
          <span className="tray-card__title">{card.title}</span>
          {!failed && <span className="tray-card__message pk-loading-state is-compact">{labels.loading}</span>}
          {failed && (
            <>
              <span className="tray-card__message">{labels.unavailable}</span>
              <button type="button" className="tray-card__retry" onClick={retry}>{labels.retry}</button>
            </>
          )}
        </div>
      )}
      {!failed && (
        <iframe key={session.generation} ref={frameRef} className="tray-card__frame" src={session.src} sandbox="allow-scripts" referrerPolicy="no-referrer"
          title={card.title} data-preview={showContent && phase === 'requesting' || undefined}
          aria-hidden={phase !== 'ready'} tabIndex={phase === 'ready' ? 0 : -1} />
      )}
    </section>
  )
})
