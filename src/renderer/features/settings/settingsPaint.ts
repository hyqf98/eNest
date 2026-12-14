// 双帧后确认绘制；隐藏窗口的帧回调可能被节流，因此另设截止时间，取消时统一清理。
export function waitForSettingsPaint(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false)
  return new Promise(resolve => {
    let frame = 0
    const finish = (painted: boolean) => {
      cancelAnimationFrame(frame)
      window.clearTimeout(deadline)
      signal.removeEventListener('abort', cancel)
      resolve(painted)
    }
    const cancel = () => finish(false)
    const deadline = window.setTimeout(cancel, 200)
    signal.addEventListener('abort', cancel, { once: true })
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => finish(true)) })
  })
}
