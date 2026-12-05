// 调用方负责验证并设置视频地址；这里根据页面可见性、焦点和外部暂停信号同步播放，释放时断开媒体源。
interface BackgroundVideoPlaybackOptions {
  enabled: boolean
  onError: () => void
}

export function bindBackgroundVideoPlayback(
  video: HTMLVideoElement,
  { enabled, onError }: BackgroundVideoPlaybackOptions,
): { sync: () => void; setPaused: (paused: boolean) => void; dispose: () => void } {
  let disposed = false
  let mediaFailed = false
  let paused = false
  let focused = document.hasFocus()
  const releaseSource = () => {
    video.pause()
    video.removeAttribute('src')
    video.load()
  }
  const fail = () => {
    if (disposed || mediaFailed) return
    mediaFailed = true
    releaseSource()
    onError()
  }
  const sync = () => {
    if (disposed || mediaFailed) return
    if (paused || !enabled || document.hidden || !focused) video.pause()
    else void video.play().catch((error: unknown) => {
      // 暂停可能中断尚未完成的 play；自动播放被拒时保留现有画面，不当成媒体损坏。
      const name = error && typeof error === 'object' && 'name' in error ? error.name : ''
      if (name !== 'AbortError' && name !== 'NotAllowedError') fail()
    })
  }
  const focus = () => { focused = true; sync() }
  const blur = () => { focused = false; sync() }
  video.addEventListener('loadeddata', sync)
  video.addEventListener('error', fail)
  document.addEventListener('visibilitychange', sync)
  window.addEventListener('focus', focus)
  window.addEventListener('blur', blur)
  const dispose = () => {
    if (disposed) return
    disposed = true
    video.removeEventListener('loadeddata', sync)
    video.removeEventListener('error', fail)
    document.removeEventListener('visibilitychange', sync)
    window.removeEventListener('focus', focus)
    window.removeEventListener('blur', blur)
    releaseSource()
  }
  return { sync, setPaused(value) { paused = value; sync() }, dispose }
}
