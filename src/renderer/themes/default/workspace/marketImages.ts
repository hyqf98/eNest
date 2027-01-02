// 市场只预热本页公开的截图槽位。资源响应禁止缓存，展示时直接接管已经加载的图片节点。
import type { DesktopPlugin } from './desktop'

export function isCatalogScreenshot(pluginId: string, url: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(pluginId)) return false
  const prefix = 'enest-home://catalog/' + encodeURIComponent(pluginId) + '/screenshot/'
  return url.startsWith(prefix) && /^[0-7]$/.test(url.slice(prefix.length))
}

/** 同一公开地址在安装、卸载或升级后可能已经指向另一份资源。 */
export function galleryKey(plugin: DesktopPlugin) {
  return JSON.stringify([plugin.id, plugin.installed, plugin.version, plugin.latestVersion, plugin.screenshots])
}

export function screenshotImage(url: string, priority: 'low' | 'high') {
  const image = new Image()
  image.decoding = 'async'
  image.fetchPriority = priority
  image.referrerPolicy = 'no-referrer'
  image.draggable = false
  image.src = url
  return image
}

/** 本页封面与当前插件图库各自排队。悬停可多用一个位置，当前大图始终直接加载。 */
export class MarketImages {
  private readonly urls: Set<string>
  private readonly images = new Map<string, HTMLImageElement>()
  private readonly pending = new Set<HTMLImageElement>()
  private readonly recent = new Set<string>()
  private readonly queue = new Set<string>()
  private hovered?: string

  constructor(urls: string[], private readonly concurrency: number) {
    this.urls = new Set(urls)
  }

  start() {
    for (const url of this.urls) if (!this.images.has(url)) this.queue.add(url)
    this.advance()
  }

  pause() {
    this.queue.clear()
    this.hovered = undefined
  }

  private advance() {
    if (document.hidden) return
    if (this.hovered && this.pending.size <= this.concurrency) {
      this.load(this.hovered, 'high')
      this.hovered = undefined
    }
    for (const url of this.queue) {
      if (this.pending.size >= this.concurrency) break
      this.load(url, 'low')
    }
  }

  private load(url: string, priority: 'low' | 'high') {
    this.queue.delete(url)
    const existing = this.images.get(url)
    if (existing) {
      if (priority === 'high') existing.fetchPriority = 'high'
      return existing
    }
    const image = screenshotImage(url, priority)
    this.images.set(url, image)
    this.pending.add(image)
    image.onload = image.onerror = () => {
      image.onload = image.onerror = null
      this.pending.delete(image)
      // 预热失败不记作永久失败，真正选中时仍可重试。
      if (!image.naturalWidth) {
        this.images.delete(url)
        this.recent.delete(url)
      }
      this.advance()
    }
    return image
  }

  loaded(url: string) {
    const image = this.images.get(url)
    return Boolean(image?.complete && image.naturalWidth)
  }

  prioritize(url: string | undefined) {
    this.hovered = undefined
    if (!url || !this.urls.has(url) || document.hidden) return
    const image = this.images.get(url)
    if (image) image.fetchPriority = 'high'
    else {
      this.hovered = url
      this.advance()
    }
  }

  /** 未展示的图片只读入资源。主动解码过的图片只保留最近三张，覆盖当前帧、淡出帧和目标帧。 */
  acquire(url: string) {
    if (!this.urls.has(url)) return undefined
    if (this.hovered === url) this.hovered = undefined
    this.recent.delete(url)
    this.recent.add(url)
    if (this.recent.size > 3) {
      const oldest = [...this.recent].find(key => key !== url && !this.images.get(key)?.isConnected)
      if (oldest) this.release(oldest)
    }
    return this.load(url, 'high')
  }

  /** 快速掠过多个插件时，已经离开大图的慢请求不再占用当前展示的位置。 */
  cancelPending(url: string, image: HTMLImageElement) {
    if (image.complete || this.images.get(url) !== image) return
    this.release(url)
    this.advance()
  }

  private release(url: string) {
    const image = this.images.get(url)
    if (!image) return
    image.onload = image.onerror = null
    this.recent.delete(url)
    this.pending.delete(image)
    this.images.delete(url)
    image.removeAttribute('src')
  }

  clear() {
    this.pause()
    for (const url of this.images.keys()) this.release(url)
  }
}
