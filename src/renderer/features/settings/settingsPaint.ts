// 双帧后确认绘制；隐藏窗口的帧回调可能被节流，因此另设截止时间，取消时统一清理。
export function waitForSettingsPaint(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise(resolve => {
    let frame = 0
    const finish = () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(deadline)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const deadline = window.setTimeout(finish, 200)
    signal.addEventListener('abort', finish, { once: true })
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(finish) })
  })
}
