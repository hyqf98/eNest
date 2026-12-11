/** 在发起窗口上呈现原生插件安装拖放和进度；状态仅发给持有相应安装任务的表面。 */
import { app, BaseWindow, ipcMain, WebContentsView, type IpcMainEvent, type View, type WebContents } from 'electron'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IpcChannels } from '@shared/types/ipc'
import { type ShellEventPayload } from '@shared/types/ipc/shellEvents'
import type { InstallProgressItem, InstallSurfaceState } from '@shared/types/install'
import { TITLEBAR_HEIGHT } from '@shared/window/chrome'
import { registerTrustedSurface, assertSurfaceSender } from '@main/ipc/ipcSecurity'
import { pluginHost } from '@main/plugin/PluginHost'
import { enqueueInstall, cancelInstallJob } from '@main/plugin/installQueue'
import { getMainWindow, resolvePreload, setInstallEventSink } from '@main/window/createShellWindow'
import { resolveThemeTokens } from '@main/theme/resolveThemeCss'
import { settingsStore } from '@main/settings/SettingsStore'
import { registerTransientView, raiseTransientViews } from './transientViews'

interface Surface {
  win: BaseWindow
  view: WebContentsView
  dragging: boolean
  /** 用户点「安装管理」打开面板；关闭只把视图藏起来，任务与历史继续保留。 */
  open: boolean
  /** 这次展开是用户手动打开的：不参与任务结束后的自动收起。 */
  manual: boolean
  jobs: Map<string, InstallProgressItem>
  leave?: ReturnType<typeof setTimeout>
  /** 没有任务、面板也关着时的延迟销毁；有历史或进行中任务时不销毁。 */
  idle?: ReturnType<typeof setTimeout>
  /**
   * 自动收起：任务从「进行中」变成全部结束后，留一段可读时间再自动隐藏面板。
   * 用户手动打开（点「安装管理」）时不启动，避免刚点开就被收起。
   */
  autoHide?: ReturnType<typeof setTimeout>
  release: () => void
  ready: boolean
  closed: () => void
}
const surfaces = new Map<number, Surface>()
const owners = new Map<string, number>()

/** 安装历史只保留最近若干条终态任务；超出后从最早的开始丢弃。 */
const HISTORY_LIMIT = 20
/** 任务全部结束后，面板再停留多久自动收起；留够时间看清结果与失败原因。 */
const INSTALL_AUTO_HIDE_MS = 4000

function contains(view: View, wcId: number): boolean {
  return view instanceof WebContentsView && view.webContents.id === wcId || view.children.some(child => contains(child, wcId))
}
/**
 * 校验拖放/面板状态通道的发起窗口：受信任表面且属于某个窗口。
 * 展开面板走 install:surface-open，由注册处单独核对角色白名单。
 */
function sourceWindow(event: IpcMainEvent): BaseWindow | null {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame || event.sender.isDestroyed()) return null
  const pluginId = pluginHost.getPluginIdByWebContentsId(event.sender.id)
  if (pluginId) return pluginHost.getContainerWindow(pluginId) ?? null
  try { assertSurfaceSender(event, IpcChannels.InstallDropState) } catch { return null }
  return BaseWindow.getAllWindows().find(win => !win.isDestroyed() && contains(win.contentView, event.sender.id)) ?? null
}
function destroy(surface: Surface): void {
  // A rejected load from a retired view can arrive after its replacement exists.
  if (surfaces.get(surface.win.id) !== surface) return
  surfaces.delete(surface.win.id)
  clearTimeout(surface.leave)
  clearTimeout(surface.idle)
  clearTimeout(surface.autoHide)
  // A renderer failure retires only the view; pending installs still belong to
  // their live Quick/detached window when the next progress event rebuilds it.
  for (const [id, owner] of owners) {
    if (owner !== surface.win.id) continue
    const status = surface.jobs.get(id)?.status
    if (surface.win.isDestroyed() || status !== 'queued' && status !== 'active') owners.delete(id)
  }
  surface.win.removeListener('resize', surfaceLayout)
  surface.win.removeListener('closed', surface.closed)
  surface.release()
  if (!surface.win.isDestroyed()) surface.win.contentView.removeChildView(surface.view)
  if (!surface.view.webContents.isDestroyed()) surface.view.webContents.close({ waitForBeforeUnload: false })
}
function surfaceLayout(): void { for (const surface of surfaces.values()) publish(surface) }
/** 单个任务卡片的高度预算：紧凑卡片（图标 + 名称/步骤两行 + 进度条）约 76px。
 *  日志默认收起，只多一行「查看日志」开关，按卡片顶部 4 个任务各自是否带日志累加。 */
const CARD_HEIGHT = 76
const CARD_HEIGHT_WITH_LOG = 100
/** 空态面板（标题行 + 一句说明）的高度：紧凑面板约 76px，加视图上下各 8px 留白取 92。 */
const EMPTY_PANEL_HEIGHT = 92
function publish(surface: Surface): void {
  if (surface.win.isDestroyed() || surface.view.webContents.isDestroyed()) return
  /*
   * 进行中的任务（含排队）排在前面，已结束的历史按时间倒序。
   * Map 的插入顺序是最早到最新，历史区反向读，最近一次安装先出现在面板顶部。
   */
  const pending = [...surface.jobs.values()].filter(job => job.status === 'active' || job.status === 'queued')
  const ended = [...surface.jobs.values()].filter(job => job.status === 'done' || job.status === 'failed').reverse()
  const ordered = [...pending, ...ended]
  /*
   * 自动收起：任务由「进行中」全部结束、且面板是随任务自动展开的时候，
   * 留几秒让用户看到结果，再收起面板。用户手动点「安装管理」打开时不动它。
   * 有任务进行中或面板已手动展开时，清掉待执行的收起计时器。
   */
  clearTimeout(surface.autoHide)
  if (pending.length === 0 && surface.open && !surface.manual) {
    surface.autoHide = setTimeout(() => {
      if (surface.win.isDestroyed()) return
      const stillPending = [...surface.jobs.values()].some(job => job.status === 'active' || job.status === 'queued')
      if (stillPending) return
      surface.open = false
      publish(surface)
    }, INSTALL_AUTO_HIDE_MS)
  }
  const shown = surface.dragging || surface.open
  surface.view.setVisible(shown)
  /*
   * 没有任务、面板也关着时才允许销毁视图；安装历史就存在这份视图的内存里，
   * 一销毁就等于丢掉记录。销毁只为回收长期闲置的原生视图。
   */
  clearTimeout(surface.idle)
  if (!shown && !ordered.length) surface.idle = setTimeout(() => destroy(surface), 8000)
  if (!shown) return
  const bounds = surface.win.getContentBounds()
  if (surface.dragging) {
    surface.view.setBounds({ x: 0, y: 0, width: bounds.width, height: bounds.height })
  } else {
    const width = Math.min(340, bounds.width)
    // 带日志的任务需要更多高度；前 4 个任务按各自类型累加，上限仍由窗口高度约束。
    const cardsHeight = ordered.slice(0, 4).reduce((sum, job) => sum + (job.log?.length ? CARD_HEIGHT_WITH_LOG : CARD_HEIGHT), 0)
    /*
     * 高度按内容算，不兜 180：原生视图是全透明表面，超出面板的那段没有任何绘制，
     * 在窗口里合成时会形成一块比背景更亮的矩形（用户看到的「灰色底」）。
     * 空态与单条记录都按实际内容收缩，只有多任务才需要累加出的更大高度。
     */
    const contentHeight = ordered.length ? 44 + cardsHeight : EMPTY_PANEL_HEIGHT
    const height = Math.min(contentHeight, bounds.height - TITLEBAR_HEIGHT)
    surface.view.setBounds({ x: Math.max(0, bounds.width - width - 8), y: TITLEBAR_HEIGHT + 4, width, height })
  }
  if (surface.ready) {
    const { mode, tokens, appearance } = resolveThemeTokens()
    const state: InstallSurfaceState = { dragging: surface.dragging, jobs: ordered, theme: mode, tokens,
      locale: settingsStore.getAll().general.locale === 'en-US' ? 'en-US' : 'zh-CN',
      animation: appearance?.animation.effective ?? settingsStore.getPluginAppearance().animationLevel ?? 'medium', appearance }
    surface.view.webContents.send(IpcChannels.InstallSurfaceState, state)
  }
  raiseTransientViews(surface.win)
}
function ensure(win: BaseWindow): Surface {
  const current = surfaces.get(win.id)
  if (current) return current
  const view = new WebContentsView({ webPreferences: { preload: resolvePreload('installPreload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false } })
  view.setBackgroundColor('#00000000')
  view.setVisible(false)
  const surface: Surface = { win, view, dragging: false, open: false, manual: false, jobs: new Map(), ready: false, closed: () => {},
    release: registerTransientView(win, view, 200) }
  surfaces.set(win.id, surface)
  win.contentView.addChildView(view)
  win.on('resize', surfaceLayout)
  surface.closed = () => destroy(surface)
  win.once('closed', surface.closed)
  const dev = process.env.ELECTRON_RENDERER_URL
  const file = join(app.getAppPath(), 'out', 'renderer', 'install-overlay.html')
  // app path is independent of the terminal working directory in packaged builds.
  const target = dev ? `${dev.replace(/\/$/, '')}/install-overlay.html` : pathToFileURL(file).href
  registerTrustedSurface(view.webContents, 'install', target)
  view.webContents.on('render-process-gone', () => destroy(surface))
  void view.webContents.loadURL(target).catch(() => destroy(surface))
  return surface
}
/**
 * 打开安装管理面板。壳经 install:surface-open 通道进入这里（工作区首页用同一通道），
 * 两者都只拿到自己窗口上的面板。
 */
export function showInstallPanel(owner: WebContents): void {
  if (owner.isDestroyed()) return
  const win = BaseWindow.getAllWindows().find(candidate => !candidate.isDestroyed() && contains(candidate.contentView, owner.id))
  if (!win) return
  const surface = ensure(win)
  surface.open = true
  // 手动打开：不参与任务结束后的自动收起，用户关掉之前一直留着。
  surface.manual = true
  publish(surface)
}
function finish(surface: Surface, job: InstallProgressItem): void {
  const fresh = !surface.jobs.has(job.id)
  surface.jobs.set(job.id, job)
  // 新任务完成时展开面板；已有的历史任务不重复抢焦点。
  // 不动 manual：用户手动打开的面板不因任务结束被自动收起。
  if (fresh) surface.open = true
  // 安装历史保留在面板里，只按条数上限丢弃最早的终态任务。
  const ended = [...surface.jobs.values()].filter(item => item.status === 'done' || item.status === 'failed')
  for (const old of ended.slice(0, Math.max(0, ended.length - HISTORY_LIMIT))) {
    surface.jobs.delete(old.id); owners.delete(old.id)
  }
}
function receive(payload: ShellEventPayload): void {
  if (payload.type === 'appearance-changed' || payload.type === 'theme-changed' || payload.type === 'settings-changed' || payload.type === 'theme-packs-changed') { surfaceLayout(); return }
  if (payload.type === 'install-queue') {
    const running = [...payload.active, ...payload.waiting]
    for (const job of running) {
      const win = BaseWindow.getAllWindows().find(win => win.id === owners.get(job.id)) ?? getMainWindow()
      if (!win || win.isDestroyed()) continue
      const surface = ensure(win)
      // 新进入队列的任务自动展开面板；面板被用户关掉后，后续进度不强行拉回。
      // 任务驱动的展开不算手动，任务结束后照常自动收起。
      if (!surface.jobs.has(job.id)) { surface.open = true; surface.manual = false }
      surface.jobs.set(job.id, { ...surface.jobs.get(job.id), ...job })
    }
    for (const surface of surfaces.values()) {
      for (const job of surface.jobs.values()) if (['queued', 'active'].includes(job.status) && !running.some(current => current.id === job.id)) surface.jobs.delete(job.id)
      publish(surface)
    }
  } else if (payload.type === 'install-progress' || payload.type === 'install-result') {
    const win = BaseWindow.getAllWindows().find(win => win.id === owners.get(payload.jobId)) ?? getMainWindow()
    if (!win || win.isDestroyed()) return
    const surface = ensure(win)
    const previous = surface.jobs.get(payload.jobId)
    if (payload.type === 'install-progress') {
      if (!previous) { surface.open = true; surface.manual = false }
      surface.jobs.set(payload.jobId, { id: payload.jobId, name: payload.name, status: 'active', progress: payload.progress, step: payload.step,
        ...(payload.phase ? { phase: payload.phase } : {}),
        // 进度事件不带 cancellable 时不覆盖已有值：安装阶段的事件可能省略它，任务本身仍可取消。
        ...(payload.cancellable || previous?.cancellable ? { cancellable: true } : {}),
        ...(payload.log ? { log: payload.log } : previous?.log ? { log: previous.log } : {}) })
    } else {
      finish(surface, { id: payload.jobId, name: payload.name, status: payload.ok ? 'done' : 'failed', progress: payload.ok ? 100 : previous?.progress ?? 0,
        ...(payload.error ? { error: payload.error } : {}), ...(payload.pluginId ? { pluginId: payload.pluginId } : {}),
        ...(payload.log ? { log: payload.log } : {}) })
    }
    publish(surface)
  }
}
export function registerInstallSurfaceHandlers(): void {
  setInstallEventSink(receive)
  ipcMain.on(IpcChannels.InstallDropState, (event, active: unknown) => {
    const win = sourceWindow(event)
    if (!win || typeof active !== 'boolean') return
    const existing = surfaces.get(win.id)
    if (!active && existing && event.sender.id !== existing.view.webContents.id) return
    const surface = active ? ensure(win) : existing
    if (!surface) return
    clearTimeout(surface.leave)
    if (active) { surface.dragging = true; publish(surface) }
    surface.leave = setTimeout(() => { surface.dragging = false; publish(surface) }, active ? 1800 : 120)
  })
  ipcMain.on(IpcChannels.InstallDropFiles, (event, value: unknown) => {
    const win = sourceWindow(event)
    if (!win || !Array.isArray(value) || value.length > 16) return
    const paths = [...new Set(value.filter((path): path is string => typeof path === 'string' && path.length <= 4096 && isAbsolute(path) && !path.includes('\0')))]
    const surface = ensure(win)
    clearTimeout(surface.leave); surface.dragging = false
    for (const path of paths) {
      if (!/\.(zip|enestplugin)$/i.test(path)) {
        finish(surface, { id: `invalid-${Date.now()}-${surface.jobs.size}`, name: path.split(/[\\/]/).pop() || '安装包', status: 'failed', progress: 0, error: '请选择 .zip 或 .enestplugin 插件包' })
        continue
      }
      enqueueInstall(path, job => owners.set(job.id, win.id))
    }
    publish(surface)
  })
  ipcMain.on(IpcChannels.InstallSurfaceReady, event => {
    const surface = [...surfaces.values()].find(item => item.view.webContents === event.sender && event.senderFrame === event.sender.mainFrame)
    if (surface) { surface.ready = true; publish(surface) }
  })
  ipcMain.on(IpcChannels.InstallSurfaceDismiss, (event, id: unknown) => {
    const surface = [...surfaces.values()].find(item => item.view.webContents === event.sender && event.senderFrame === event.sender.mainFrame)
    if (!surface || typeof id !== 'string') return
    const item = surface.jobs.get(id)
    if (!item || !['done', 'failed'].includes(item.status)) return
    surface.jobs.delete(id); owners.delete(id); publish(surface)
  })
  // 中止只接受浮层自己显示的任务 id；是否可取消、如何终止子进程由安装队列判定。
  ipcMain.on(IpcChannels.InstallSurfaceCancel, (event, id: unknown) => {
    if (![...surfaces.values()].some(item => item.view.webContents === event.sender && event.senderFrame === event.sender.mainFrame)) return
    if (typeof id === 'string') cancelInstallJob(id)
  })
  // 面板自己的关闭只隐藏视图；任务与历史留在主进程，下次点「安装管理」原样展开。
  ipcMain.on(IpcChannels.InstallSurfaceHide, event => {
    const surface = [...surfaces.values()].find(item => item.view.webContents === event.sender && event.senderFrame === event.sender.mainFrame)
    if (!surface) return
    surface.open = false
    surface.manual = false
    publish(surface)
  })
  // 清除已结束历史：只删终态任务，进行中的任务照常继续。
  ipcMain.on(IpcChannels.InstallSurfaceClear, event => {
    const surface = [...surfaces.values()].find(item => item.view.webContents === event.sender && event.senderFrame === event.sender.mainFrame)
    if (!surface) return
    for (const [id, job] of surface.jobs) {
      if (job.status !== 'done' && job.status !== 'failed') continue
      surface.jobs.delete(id); owners.delete(id)
    }
    publish(surface)
  })
  // 壳渲染层请求展开安装管理；工作区首页用同一通道，按各自角色白名单校验后落到本窗口面板。
  ipcMain.on(IpcChannels.InstallSurfaceOpen, event => {
    try { assertSurfaceSender(event, IpcChannels.InstallSurfaceOpen) } catch { return }
    showInstallPanel(event.sender)
  })
}
