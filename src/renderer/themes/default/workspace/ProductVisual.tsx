// 市场预览优先展示真实截图；加载失败逐张跳过，无可用图时落回插件标识而不是伪造界面。
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import type { DesktopPlugin } from './desktop'
import { useI18n } from '@renderer/hooks/useI18n'
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from '@renderer/components/icons'
import { DesktopCover } from './DesktopMedia'
import { galleryKey, isCatalogScreenshot, screenshotImage, MarketImages } from './marketImages'
import '@renderer/themes/default/workspace/productVisual.css'

interface Props {
  plugin: DesktopPlugin
  active: boolean
  instant?: boolean
  covers?: MarketImages
  multipleCards?: boolean
}

const GALLERY_ROTATE_MS = 4000

function GalleryImage({ url, cache, visible, requested, label, onReady, onFailed, onFadeEnd }: {
  url: string; cache?: MarketImages; visible: boolean; requested: boolean; label: string
  onReady: (url: string) => void; onFailed: (url: string) => void; onFadeEnd: (url: string) => void
}) {
  const slotRef = useRef<HTMLSpanElement>(null)
  const imageRef = useRef<HTMLImageElement>()
  const callbacks = useRef({ onReady, onFailed })
  callbacks.current = { onReady, onFailed }
  // 卡片和放大预览轮流接管原图节点，避免再次请求同一地址。
  useLayoutEffect(() => {
    const cached = cache?.acquire(url)
    const image = cached ?? screenshotImage(url, 'high')
    imageRef.current = image
    image.className = 'product-gallery-image'
    slotRef.current!.append(image)
    return () => {
      image.remove()
      if (cached) cache?.cancelPending(url, cached)
      else image.removeAttribute('src')
    }
  }, [url, cache])
  useLayoutEffect(() => {
    const image = imageRef.current!
    image.classList.toggle('is-visible', visible)
    image.alt = visible ? label : ''
    image.setAttribute('aria-hidden', String(!visible))
  }, [url, cache, visible, label])
  useLayoutEffect(() => {
    if (!requested) return
    const image = imageRef.current!
    image.fetchPriority = 'high'
    let cancelled = false
    // decode 同时等待加载和解码。经过圆点或翻页离开时，旧请求不得更新当前图库。
    void image.decode().catch(() => undefined).then(() => {
      if (cancelled) return
      if (image.naturalWidth > 0) callbacks.current.onReady(url)
      else callbacks.current.onFailed(url)
    })
    return () => { cancelled = true }
  }, [url, cache, requested])
  return <span ref={slotRef}
    onTransitionEnd={event => { if (event.propertyName === 'opacity' && !visible) onFadeEnd(url) }} />
}

/** 真实截图图库；失效图片自动跳过，没有截图时只展示插件身份。 */
export function ProductVisual({ plugin, active, ...options }: Props) {
  if (!active) return null
  const sources = [...new Set(plugin.screenshots?.map(source => source.trim()).filter(Boolean))].slice(0, 8)
  if (!sources.length) return <DesktopCover plugin={plugin} />
  return <ProductGallery key={galleryKey(plugin)} plugin={plugin} sources={sources} {...options} />
}

function ProductGallery({ plugin, instant, sources, covers, multipleCards }: Omit<Props, 'active'> & { sources: string[] }) {
  const { locale } = useI18n()
  const english = locale === 'en-US'
  const [selected, setSelected] = useState<string | undefined>(sources[0])
  const [failed, setFailed] = useState<Set<string>>(() => new Set())
  const [screenshots] = useState(() => new MarketImages(sources.slice(1).filter(url => isCatalogScreenshot(plugin.id, url)), 1))
  // 已预热的封面第一帧就显示，省掉空白帧、加载提示和从空白开始的淡入。
  const [frames, setFrames] = useState<{ displayed?: string; outgoing?: string; pendingReady?: string }>(() => ({
    displayed: covers?.loaded(sources[0]) ? sources[0] : undefined,
  }))
  const [previewOpen, setPreviewOpen] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const figureRef = useRef<HTMLElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const headingId = useId()
  const available = sources.filter((source) => !failed.has(source))
  const source = selected && available.includes(selected) ? selected :
    available.find(url => sources.indexOf(url) > sources.indexOf(selected ?? '')) ?? available[0]
  const sourceRef = useRef(source)
  sourceRef.current = source
  const position = Math.max(0, available.indexOf(source))
  const displayed = frames.displayed && available.includes(frames.displayed) ? frames.displayed : undefined
  const ready = Boolean(source && source === displayed)
  // 未选中的图片留在缓存，只有淡出、显示和请求中的图片进入页面。
  const slots = [...new Set([frames.outgoing, displayed, source].filter((url): url is string => Boolean(url && available.includes(url))))]
  const screenshotLabel = english ? `${plugin.name} screenshots` : `${plugin.name}功能截图`
  const viewLabel = english ? 'View screenshot' : '查看大图'
  const previousLabel = english ? 'Previous screenshot' : '上一张截图'
  const nextLabel = english ? 'Next screenshot' : '下一张截图'

  // 停在同一个插件后逐张预取后续圆点。并排展示多张独立卡片时，仅在用户选图时预取。
  const preload = Boolean(displayed && (!multipleCards || choosing || previewOpen))
  useEffect(() => {
    if (!preload) return
    const timer = window.setTimeout(() => screenshots.start(), 180)
    return () => {
      window.clearTimeout(timer)
      screenshots.pause()
    }
  }, [screenshots, preload])
  useLayoutEffect(() => () => screenshots.clear(), [screenshots])

  useLayoutEffect(() => {
    setFrames(current => {
      if (instant && current.outgoing) {
        return { displayed: current.pendingReady && current.pendingReady === source ? source : current.displayed }
      }
      return current.pendingReady && current.pendingReady !== source
        ? { displayed: current.displayed, outgoing: current.outgoing } : current
    })
  }, [source, instant])

  const finishFade = useCallback((outgoing: string) => {
    setFrames(current => {
      if (current.outgoing !== outgoing) return current
      const next = current.pendingReady === sourceRef.current ? current.pendingReady : undefined
      return next && next !== current.displayed
        ? { displayed: next, outgoing: current.displayed }
        : { displayed: current.displayed }
    })
  }, [])

  useEffect(() => {
    if (instant || !frames.outgoing) return
    const rawDuration = figureRef.current ? getComputedStyle(figureRef.current).getPropertyValue('--gallery-duration').trim() : '420ms'
    const duration = parseFloat(rawDuration) * (rawDuration.endsWith('ms') ? 1 : 1000)
    const outgoing = frames.outgoing
    const timer = setTimeout(() => finishFade(outgoing), duration === 0 ? 0 : (Number.isFinite(duration) ? duration : 420) + 50)
    return () => clearTimeout(timer)
  }, [frames.outgoing, frames.displayed, finishFade, instant])

  // 加载耗时不从展示时间里扣除。预览大图、悬停选图时暂停自动切换。
  useEffect(() => {
    if (!ready || instant || available.length < 2 || previewOpen || choosing) return
    if (typeof document !== 'undefined' && document.hidden) return
    const timer = window.setTimeout(() => {
      const current = available.indexOf(sourceRef.current ?? '')
      const next = available[(current + 1 + available.length) % available.length]
      if (!next) return
      setSelected(next)
    }, GALLERY_ROTATE_MS)
    return () => window.clearTimeout(timer)
  }, [ready, instant, available.join('\u0000'), source, previewOpen, choosing])

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (previewOpen && source) {
      if (!dialog.open) dialog.showModal()
    } else {
      if (dialog.open) dialog.close()
      if (previewOpen) setPreviewOpen(false)
    }
  }, [previewOpen, source])

  const move = (step: number) => {
    if (available.length > 1) setSelected(available[(position + step + available.length) % available.length])
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation()
    if (available.length < 2 || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      move(event.key === 'ArrowRight' ? 1 : -1)
    }
  }

  const onDotKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1 :
      event.key === 'ArrowRight' ? (index + 1) % available.length :
        event.key === 'ArrowLeft' ? (index - 1 + available.length) % available.length : null
    if (next === null) return
    event.preventDefault()
    event.stopPropagation()
    setSelected(available[next])
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('.product-gallery-dot')[next]?.focus({ preventScroll: true })
  }

  const openPreview = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (!ready) return
    returnFocusRef.current = event.currentTarget
    setPreviewOpen(true)
  }

  const closePreview = () => {
    setPreviewOpen(false)
    if (returnFocusRef.current?.isConnected) returnFocusRef.current.focus({ preventScroll: true })
  }

  const markLoaded = (url: string) => {
    if (url !== source) return
    setFrames(current => {
      if (current.displayed === url || current.pendingReady === url) return current
      if (instant) return { displayed: url }
      if (current.outgoing === url) return { displayed: url, outgoing: current.displayed }
      // 先完成当前淡出，再交给新图，避免快速切换时露出底色。
      return current.outgoing ? { ...current, pendingReady: url } : { displayed: url, outgoing: current.displayed }
    })
  }
  const markFailed = (url: string) => setFailed(current => current.has(url) ? current : new Set(current).add(url))

  const images = slots.map((url) => (
    <GalleryImage
      key={url}
      cache={url === sources[0] ? covers : screenshots}
      url={url} visible={url === displayed} requested={url === source}
      label={`${plugin.name}${english ? ' screenshot ' : '截图 '}${available.indexOf(url) + 1}`}
      onReady={markLoaded} onFailed={markFailed}
      onFadeEnd={finishFade}
    />
  ))

  const renderLoading = () => !displayed && (
    <span className="pk-loading-state is-overlay" aria-hidden="true" />
  )

  if (!source) return <DesktopCover plugin={plugin} />
  return (
    <figure ref={figureRef} className="product-visual" aria-label={screenshotLabel} onKeyDown={onKeyDown}>
      <button
        className="product-image-button"
        type="button"
        aria-label={`${viewLabel} · ${plugin.name} · ${position + 1}/${available.length}`}
        aria-busy={!ready}
        aria-haspopup="dialog"
        onClick={openPreview}
      >
        {renderLoading()}
        {!previewOpen && images}
        <span className="product-image-expand" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5" />
          </svg>
          <span>{viewLabel}</span>
        </span>
      </button>
      {available.length > 1 && (
        <figcaption
          className="product-gallery-controls"
          role="group"
          aria-label={english ? 'Choose screenshot' : '切换功能截图'}
          onPointerEnter={event => { if (event.pointerType === 'mouse') setChoosing(true) }}
          onPointerLeave={() => setChoosing(false)}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {available.map((url, index) => <button key={url} className="product-gallery-dot" type="button"
            tabIndex={index === position ? 0 : -1}
            aria-label={english ? `Show screenshot ${index + 1} of ${available.length}` : `查看第 ${index + 1} 张截图，共 ${available.length} 张`}
            aria-current={index === position ? 'true' : undefined}
            onKeyDown={event => onDotKeyDown(event, index)}
            onPointerEnter={event => { if (event.pointerType === 'mouse') setSelected(url) }}
            onClick={() => setSelected(url)}><span aria-hidden="true" /></button>)}
          <span className="product-gallery-position" aria-live="polite" aria-atomic="true">
            {english ? `Screenshot ${position + 1} of ${available.length}` : `第 ${position + 1} 张，共 ${available.length} 张`}
          </span>
        </figcaption>
      )}
      <dialog
        ref={dialogRef}
        className="product-preview"
        aria-labelledby={headingId}
        onClose={closePreview}
        onCancel={() => setPreviewOpen(false)}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        onClick={(event) => {
          event.stopPropagation()
          if (event.target === event.currentTarget) dialogRef.current?.close()
        }}
      >
        <div className="product-preview-panel">
          <header className="product-preview-header">
            <h3 id={headingId}>{screenshotLabel}</h3>
            <button autoFocus type="button" aria-label={english ? 'Close preview' : '关闭预览'} onClick={() => dialogRef.current?.close()}><XIcon size={18} /></button>
          </header>
          <div className="product-preview-image" aria-busy={!ready}>
            {renderLoading()}
            {previewOpen && images}
          </div>
          <footer className="product-preview-footer">
            <span className="product-preview-hint">{english ? 'Esc to close' : 'Esc 关闭'}</span>
            <div className="product-preview-pagination">
              {available.length > 1 && <button type="button" aria-label={previousLabel} onClick={() => move(-1)}><ChevronLeftIcon size={18} /></button>}
              <span aria-live="polite" aria-atomic="true">{position + 1} <span>/ {available.length}</span></span>
              {available.length > 1 && <button type="button" aria-label={nextLabel} onClick={() => move(1)}><ChevronRightIcon size={18} /></button>}
            </div>
          </footer>
        </div>
      </dialog>
    </figure>
  )
}
