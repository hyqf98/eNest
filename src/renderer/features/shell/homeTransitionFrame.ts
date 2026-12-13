/** 主壳在交接预算内请求并解码首页画面，撤回时销毁临时图层。 */
import { SETTINGS_FRAME_BUDGET_MS } from '@shared/theme/settingsTransitionFrame'
import { shellApi } from '@renderer/services/shellApi'
import './homeTransitionFrame.css'

export type ReadHomeFrame = NonNullable<typeof shellApi.getHomeTransitionFrame>

export async function prepareHomeFrame(read: ReadHomeFrame, signal: AbortSignal): Promise<HTMLImageElement | null> {
  if (signal.aborted) return null
  const { innerWidth, innerHeight, devicePixelRatio } = window
  let deadline = 0, expired = false
  let image: HTMLImageElement | undefined
  let url: string | undefined
  const release = () => {
    if (url) URL.revokeObjectURL(url)
    url = undefined
  }
  const discard = () => { expired = true; image?.removeAttribute('src'); release() }
  signal.addEventListener('abort', discard, { once: true })
  try {
    return await Promise.race([
      (async () => {
        const bytes = await read()
        if (!bytes?.byteLength || signal.aborted || expired) return null
        url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))
        image = new Image()
        image.className = 'settings-home-frame'
        image.alt = ''
        image.draggable = false
        image.src = url
        await image.decode()
        if (innerWidth !== window.innerWidth || innerHeight !== window.innerHeight || devicePixelRatio !== window.devicePixelRatio) {
          discard()
          return null
        }
        return expired || signal.aborted ? null : image
      })(),
      new Promise<null>(resolve => { deadline = window.setTimeout(() => { discard(); resolve(null) }, SETTINGS_FRAME_BUDGET_MS) }),
    ])
  } catch { discard(); return null }
  finally { window.clearTimeout(deadline); signal.removeEventListener('abort', discard); release() }
}

export async function prepareIncomingHome(signal: AbortSignal): Promise<HTMLImageElement | null> {
  const frame = await prepareHomeFrame(() => shellApi.getHomeTransitionFrame?.('incoming') ?? Promise.resolve(null), signal)
  if (!frame || signal.aborted) return null
  frame.className = 'home-transition-frame'
  signal.addEventListener('abort', () => {
    frame.remove()
    frame.removeAttribute('src')
  }, { once: true })
  return frame
}
