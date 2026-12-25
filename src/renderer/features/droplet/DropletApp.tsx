/** 水滴屏只订阅独立的宿主桥。消息队列、停留时间和点击目标都由宿主管理。 */
import { memo, useCallback, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import gsap from 'gsap'
import type { DropletState, DropletSurfaceApi } from '@shared/types/droplet'
import { DROPLET_EXPANDED_HEIGHT, DROPLET_EXPANDED_WIDTH } from '@shared/droplet/geometry'
import { applyAppearanceToDom } from '@renderer/services/appearanceDom'
import { DefaultThemeBackground } from '@renderer/themes/default/DefaultThemeBackground'
import { d, ease } from '@renderer/gsap/marketMotion'
import { DropletContent } from './DropletContent'
import { dropletGeometry, useDropletMotion } from './useDropletMotion'

interface Frame { state: DropletState; compact?: string }
interface View { current: Frame; outgoing?: Frame }

// 和 Quick 共用背景引擎。形变只裁切画面，进度更新也无需重建画布或解码图片。
const referenceSize = { width: DROPLET_EXPANDED_WIDTH, height: DROPLET_EXPANDED_HEIGHT }
const DropletBackground = memo(function DropletBackground({ appearance }: Pick<DropletState, 'appearance'>) {
  return (
    <div className="droplet-material" aria-hidden="true" data-kind={appearance.background.media?.type}>
      <DefaultThemeBackground appearance={appearance} referenceSize={referenceSize} className="droplet-scenery" />
    </div>
  )
})

/** 只有条目的增删或换位才切换内容。进度、标题和迟到的插件图标在原行更新。 */
function contentKey({ state, compact }: Frame): string {
  if (!state.expanded) return ''
  return [compact, state.messages[0]?.handle, ...state.activities.map(item => item.handle)].join(':')
}

function transition(previous: View | undefined, current: Frame): View {
  if (!previous) return { current }
  if (contentKey(previous.current) === contentKey(current)) return { ...previous, current }
  return { current, outgoing: previous.current.state.expanded ? previous.current : undefined }
}

export function DropletApp({ bridge }: { bridge: DropletSurfaceApi }) {
  const [view, setView] = useState<View>()
  const body = useRef<HTMLDivElement>(null)
  const ripple = useRef<HTMLSpanElement>(null)
  const request = useCallback((payload: Parameters<DropletSurfaceApi['request']>[0]) => {
    return bridge.request(payload).then(result => result.ok, () => false)
  }, [bridge])
  const toggle = useCallback((handle: string) => {
    setView(previous => {
      if (!previous) return previous
      const { state, compact } = previous.current
      if (!state.messages.some(item => item.handle === handle) && !state.activities.some(item => item.handle === handle)) return previous
      return transition(previous, { state, compact: compact ? undefined : handle })
    })
  }, [])

  useLayoutEffect(() => {
    let disposed = false
    let current: DropletState | undefined
    let retry: number | undefined
    const apply = (next: DropletState) => {
      if (disposed || (current && next.revision <= current.revision)) return
      if (current?.appearance.revision !== next.appearance.revision) applyAppearanceToDom(next.appearance)
      if (current?.locale !== next.locale) document.documentElement.lang = next.locale
      window.clearTimeout(retry)
      current = next
      setView(previous => {
        // 更新进度时保留用户选中的紧凑视图；新消息或活动到达时展开。
        const sameItems = previous && contentKey({ state: previous.current.state }) === contentKey({ state: next })
        return transition(previous, { state: next, compact: sameItems ? previous.current.compact : undefined })
      })
    }
    const refresh = () => {
      void bridge.getState().then(apply).catch(() => {
        // 首次导航时桥可能还没就绪。持续失败由宿主的首屏超时处理。
        if (!disposed && !current) {
          window.clearTimeout(retry)
          retry = window.setTimeout(refresh, 300)
        }
      })
    }
    const off = bridge.onEvent(event => {
      if (disposed) return
      if (event.type === 'state') { apply(event.state); return }
      if (current && event.revision <= current.revision) return
      // 漏过一版就重新取快照，避免把增量套到已经结束的活动上。
      if (!current || event.revision !== current.revision + 1) { refresh(); return }
      const changes = new Map(event.changes.map(change => [change.handle, change]))
      const activities = current.activities.map(item => {
        const change = changes.get(item.handle)
        return change ? { ...item, ...change } : item
      })
      apply({ ...current, revision: event.revision, activities })
    })
    refresh()
    return () => {
      disposed = true
      window.clearTimeout(retry)
      off()
    }
  }, [bridge])

  const state = view?.current.state
  const outgoing = view?.outgoing
  const key = view && contentKey(view.current)
  const retire = useCallback(() => {
    setView(previous => {
      if (!previous?.outgoing || contentKey(previous.current) !== key) return previous
      return { current: previous.current }
    })
  }, [key])
  const reduceMotion = state?.appearance.diagnostics.some(item => item.path === 'accessibility.reducedMotion') ?? false
  useDropletMotion(body, key, state?.settlingHandle, state?.appearance.animation.effective, reduceMotion, request, retire)
  useLayoutEffect(() => {
    const node = ripple.current
    return () => { if (node) gsap.killTweensOf(node) }
  }, [!!view])
  if (!state || !view) return null

  function press(event: PointerEvent<HTMLDivElement>) {
    const node = ripple.current
    if (!node || reduceMotion || !event.isPrimary || event.button !== 0 || !d(.4)) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left, y = event.clientY - rect.top
    const radius = Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y))
    gsap.fromTo(node, { x, y, xPercent: -50, yPercent: -50, scale: .08, opacity: .9 }, {
      scale: radius / 40, opacity: 0, duration: d(.48) * 1.6, ease: ease('power1.out'), overwrite: true
    })
  }

  // 旧层保留原节点和滚动位置，仅参与退场。宿主换掉句柄后旧层立即失去交互资格。
  return (
    <div className="droplet-stage" style={dropletGeometry}>
      <div ref={body} className="droplet" data-expanded={!!key || undefined} onPointerDown={press}>
        {(key || outgoing) && <DropletBackground appearance={state.appearance} />}
        <span ref={ripple} className="droplet-ripple" aria-hidden="true" />
        <span className="droplet-shine" aria-hidden="true" />
        {outgoing && (
          <DropletContent key={contentKey(outgoing)} {...outgoing} outgoing request={request} toggle={toggle} />
        )}
        {key && <DropletContent key={key} {...view.current} request={request} toggle={toggle} />}
      </div>
    </div>
  )
}
