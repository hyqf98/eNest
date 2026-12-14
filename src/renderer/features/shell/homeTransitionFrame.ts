/** 主壳在交接预算内请求并解码首页画面，撤回时销毁临时图层。 */
import { SETTINGS_FRAME_BUDGET_MS } from '@shared/theme/settingsTransitionFrame'
import { shellApi } from '@renderer/services/shellApi'
import './homeTransitionFrame.css'

export type ReadHomeFrame = NonNullable<typeof shellApi.getHomeTransitionFrame>

export interface HomeFrame {
  image: HTMLImageElement
  valid(): boolean
  dispose(): void
}

export async function prepareHomeFrame(read: ReadHomeFrame, signal: AbortSignal): Promise<HomeFrame | null> {
  if (signal.aborted) return null
  const { innerWidth, innerHeight, devicePixelRatio } = window
  const image = new Image()
  let deadline = 0, disposed = false
  let url: string | undefined
  const valid = () => !disposed && image.complete && image.naturalWidth > 0 && image.naturalHeight > 0
    && innerWidth === window.innerWidth && innerHeight === window.innerHeight && devicePixelRatio === window.devicePixelRatio
  const dispose = () => {
    if (disposed) return
    disposed = true
    signal.removeEventListener('abort', dispose)
    image.remove()
    image.removeAttribute('src')
    if (url) URL.revokeObjectURL(url)
  }
  signal.addEventListener('abort', dispose, { once: true })
  try {
    const ready = await Promise.race([
      (async () => {
        const bytes = await read()
        if (!bytes?.byteLength || disposed) return false
        url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))
        image.className = 'settings-home-frame'
        image.alt = ''
        image.draggable = false
        image.src = url
        await image.decode()
        return true
      })(),
      new Promise<boolean>(resolve => { deadline = window.setTimeout(() => resolve(false), SETTINGS_FRAME_BUDGET_MS) }),
    ]).catch(() => false)
    if (ready && valid()) return { image, valid, dispose }
    dispose()
    return null
  } finally { window.clearTimeout(deadline) }
}

export async function prepareIncomingHome(signal: AbortSignal): Promise<HomeFrame | null> {
  const frame = await prepareHomeFrame(() => shellApi.getHomeTransitionFrame?.('incoming') ?? Promise.resolve(null), signal)
  if (!frame || signal.aborted) return null
  frame.image.className = 'home-transition-frame'
  return frame
}
