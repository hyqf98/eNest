/** 首页文档加载和故障提示。原生异常可能带用户路径、地址或主题文本，恢复页只使用宿主定义的文案。 */
import type { WebContents } from 'electron'
import { stat } from 'node:fs/promises'
import type { HomeFailureStage } from '@shared/types/homeSurface'
import { markStartupPhase } from '@main/logs/startupTiming'

/** 页面内的远程图片可能迟迟未下载完。文档就绪后即可等待页面握手和路由确认。 */
export async function loadHomeDocument(contents: WebContents, url: string, timeout: number, context: string, builtinEntry?: string): Promise<void> {
  // 自定义协议的 404 页也会触发 dom-ready。先区分内置文件缺失与页面脚本未能初始化。
  if (builtinEntry) {
    const info = await stat(builtinEntry).catch((error: NodeJS.ErrnoException) => {
      throw new Error(error.code === 'ENOENT' ? 'Builtin home file missing' : 'Builtin home file unreadable')
    })
    if (!info.isFile() || !info.size) throw new Error('Builtin home file missing')
    if (contents.isDestroyed()) throw new Error('Home preparation was retired')
  }
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer)
      contents.removeListener('dom-ready', onLoad)
      contents.removeListener('did-finish-load', onLoad)
      contents.removeListener('did-fail-load', onFail)
      contents.removeListener('did-navigate', onNavigation)
      contents.removeListener('destroyed', onDestroyed)
      if (error) reject(error)
      else resolve()
    }
    const onLoad = () => finish()
    const onNavigation = (_event: unknown, _url: string, status: number) => {
      if (status >= 400) finish(new Error(`Home load failed: ${status}`))
    }
    const onFail = (_event: unknown, code: number, _description: string, _url: string, main: boolean) => {
      if (main !== false) finish(new Error(`Home load failed: ${code}`))
    }
    const onDestroyed = () => finish(new Error('Home preparation was retired'))
    const timer = setTimeout(() => finish(new Error('Home load timed out')), timeout)
    timer.unref?.()
    contents.once('dom-ready', onLoad)
    contents.once('did-finish-load', onLoad)
    contents.once('did-finish-load', () => markStartupPhase('home-did-finish-load', context))
    contents.once('did-navigate', onNavigation)
    contents.on('did-fail-load', onFail)
    contents.once('destroyed', onDestroyed)
    void contents.loadURL(url).catch(() => finish(new Error('Home load failed')))
  })
}

export const homeFailureStages: Record<HomeFailureStage, string> = {
  appearance: '内置首页无法读取外观设置。',
  startup: '内置首页初始化失败，未能向主窗口确认就绪。',
  render: '内置首页绘制失败，页面已停止显示。',
}

export function homeFailureMessage(error: unknown): string {
  const reason = error instanceof Error ? error.message : ''
  switch (reason) {
    case 'Builtin home file missing': return '内置首页文件缺失或为空。请重新安装完整的 eNest 后再打开。'
    case 'Builtin home file unreadable': return '系统无法读取内置首页文件。请检查应用的读取权限后重试。'
    case 'Home load failed: 404': return '找不到当前主题的首页文件。请重新安装主题或恢复内置首页。'
    case 'Home load failed: 403': return '当前主题的首页文件无法访问。请检查主题文件或恢复内置首页。'
    case 'Home load timed out': return '打开首页文件超时，请重试。'
    case 'Home ready handshake timed out': return '首页文件已打开，但页面未在规定时间内完成初始化。'
    case 'Workspace navigation timed out': return '首页已启动，但页面切换超时。'
    case 'Workspace route was rejected': return '当前主题无法打开请求的页面。'
    case 'Workspace route is unavailable': return '当前主题未提供请求的页面。'
    case 'Home page is unavailable':
    case 'Invalid home reference': return '当前主题的首页入口不可用。'
    case 'Home preload failed': return '首页与主窗口的连接组件加载失败，请重试。'
    case 'Home renderer exited': return '首页进程意外退出。'
    case 'Home renderer unresponsive': return '首页进程已停止响应。'
    case 'Home command failed': return '首页连接中断，主窗口无法发送页面切换请求。'
    case 'Home view destroyed': return '首页窗口意外关闭。'
    case 'Home presentation failed': return '首页已就绪，但系统无法将它显示在主窗口上。'
  }
  if (Object.values(homeFailureStages).includes(reason)) return reason
  const code = /^Home load failed: (-?\d{1,5})$/.exec(reason)?.[1]
  if (code) return `首页文件加载失败（系统错误 ${code}）。`
  return '首页加载失败，请重试或换用内置首页。'
}
