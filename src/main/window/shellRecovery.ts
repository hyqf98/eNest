/** 主壳本身无法运行时，恢复入口必须由主进程提供。隐藏自启延迟到用户打开窗口才提示。 */
import { app, dialog, ipcMain, type BaseWindow, type IpcMainEvent, type WebContents } from 'electron'
import { IpcChannels } from '@shared/types/ipc'
import { assertSurfaceSender } from '@main/ipc/ipcSecurity'
import { logWarn } from '@main/logs/logService'

export function monitorShellStartup(win: BaseWindow, contents: WebContents, hidden: boolean, reload: () => void, onReady?: (ready: boolean) => void): void {
  let shown = win.isVisible()
  let stopped = false
  let settled: 'ready' | 'recovery' | undefined
  let failure: string | undefined
  let prompt: AbortController | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  let retryPrompt: ReturnType<typeof setTimeout> | undefined
  let unresponsiveTimer: ReturnType<typeof setTimeout> | undefined

  const clear = () => {
    clearTimeout(deadline)
    clearTimeout(retryPrompt)
    clearTimeout(unresponsiveTimer)
    failure = undefined
    prompt?.abort()
    prompt = undefined
  }
  const offerRecovery = () => {
    if (!failure || prompt || stopped || win.isDestroyed()) return
    if (!shown && !hidden) win.show()
    if (!win.isVisible() || win.isMinimized() || prompt) return
    const controller = new AbortController()
    prompt = controller
    const waitForRecovery = () => {
      if (controller.signal.aborted || stopped) return
      prompt = undefined
      retryPrompt = setTimeout(offerRecovery, 15_000)
      retryPrompt.unref?.()
    }
    void dialog.showMessageBox(win, {
      type: 'error', message: 'eNest 主窗口无法显示', detail: failure,
      buttons: ['重新加载主窗口', '继续等待', '退出 eNest'], defaultId: 0, cancelId: 1, signal: controller.signal,
    }).then(({ response }) => {
      if (controller.signal.aborted || stopped || win.isDestroyed()) return
      // 按 Esc、关闭对话框或临时无响应都不代表退出应用。
      if (response === 2) { app.quit(); return }
      if (response !== 0 || contents.isDestroyed()) { waitForRecovery(); return }
      arm()
      reload()
    }).catch(() => {
      if (controller.signal.aborted || stopped) return
      dialog.showErrorBox('eNest 主窗口无法显示', failure ?? '主窗口加载失败，请重新启动 eNest。')
      waitForRecovery()
    })
  }
  const fail = (message: string) => {
    if (stopped || win.isDestroyed()) return
    onReady?.(false)
    clearTimeout(deadline)
    failure = message
    logWarn('startup', message)
    offerRecovery()
  }
  function arm() {
    clear()
    settled = undefined
    onReady?.(false)
    // 开发服务器首次转换模块更慢。首帧仅代表开屏可见，须收到主壳已就绪或恢复页已挂载的信号。
    deadline = setTimeout(() => fail('主窗口长时间未完成启动，请重新加载。'), app.isPackaged ? 35_000 : 100_000)
    deadline.unref?.()
  }

  const onStartup = (event: IpcMainEvent, state: unknown) => {
    if (stopped || event.sender !== contents) return
    try { assertSurfaceSender(event, IpcChannels.ShellStartupState) } catch { return }
    if (state === 'render-error') fail('主窗口绘制失败，请重新加载。')
    else if (state === 'ready' || state === 'recovery') {
      settled = state
      clear()
      onReady?.(state === 'ready')
    }
  }
  ipcMain.on(IpcChannels.ShellStartupState, onStartup)
  contents.on('did-start-navigation', details => {
    if (!stopped && details.isMainFrame && !details.isSameDocument) arm()
  })
  contents.on('did-fail-load', (_event, code, _description, _url, main) => {
    if (main && code !== -3) fail(`主窗口文件加载失败（系统错误 ${code}）。`)
  })
  contents.on('preload-error', () => fail('主窗口与应用的连接组件加载失败。'))
  contents.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') fail(details.reason === 'oom' ? '主窗口因内存不足已停止运行。' : '主窗口进程意外退出。')
  })
  const unresponsive = '主窗口进程已停止响应。'
  contents.on('unresponsive', () => {
    if (stopped || failure) return
    clearTimeout(unresponsiveTimer)
    unresponsiveTimer = setTimeout(() => { if (!failure) fail(unresponsive) }, 3000)
    unresponsiveTimer.unref?.()
  })
  contents.on('responsive', () => {
    clearTimeout(unresponsiveTimer)
    if (failure !== unresponsive) return
    if (settled) {
      clear()
      onReady?.(settled === 'ready')
    } else arm()
  })
  win.on('show', () => { shown = true; offerRecovery() })
  win.on('restore', offerRecovery)
  const stop = () => {
    stopped = true
    onReady?.(false)
    ipcMain.removeListener(IpcChannels.ShellStartupState, onStartup)
    clear()
  }
  app.once('before-quit', stop)
  win.once('closed', () => { app.removeListener('before-quit', stop); stop() })
  arm()
}
