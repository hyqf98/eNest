// 可见时才创建资源，隐藏时暂停并短暂保留；回到前台仍需判断租期，不能依赖后台计时器准点运行。
export interface BackgroundResource {
  setPaused(paused: boolean): void
  dispose(): void
}

const HIDDEN_RETENTION_MS = 10_000

export function retainBackgroundResource(
  create: () => BackgroundResource,
  { paused = false, retainMs = HIDDEN_RETENTION_MS }: { paused?: boolean; retainMs?: number } = {},
): BackgroundResource {
  let resource: BackgroundResource | undefined
  let releaseTimer: ReturnType<typeof setTimeout> | undefined
  let retainedUntil = 0
  let disposed = false
  let externallyPaused = paused
  const release = () => {
    clearTimeout(releaseTimer)
    releaseTimer = undefined
    retainedUntil = 0
    resource?.dispose()
    resource = undefined
  }
  const sync = () => {
    if (disposed) return
    if (externallyPaused || document.hidden) {
      resource?.setPaused(true)
      if (resource && releaseTimer === undefined) {
        if (retainMs <= 0) release()
        else {
          const delay = Math.min(HIDDEN_RETENTION_MS, retainMs)
          retainedUntil = performance.now() + delay
          releaseTimer = setTimeout(release, delay)
        }
      }
      return
    }
    // Chromium 会节流后台计时器；在定时回调之前恢复也不能复用已过期的资源。
    if (retainedUntil && performance.now() >= retainedUntil) release()
    clearTimeout(releaseTimer)
    releaseTimer = undefined
    retainedUntil = 0
    resource ??= create()
    resource.setPaused(false)
  }
  const dispose = () => {
    if (disposed) return
    disposed = true
    document.removeEventListener('visibilitychange', sync)
    window.removeEventListener('pagehide', dispose)
    release()
  }
  document.addEventListener('visibilitychange', sync)
  window.addEventListener('pagehide', dispose)
  sync()
  return { setPaused(value) { externallyPaused = value; sync() }, dispose }
}
