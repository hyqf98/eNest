/** 设置页「运行日志」的通道：读取、订阅推送、清空、导出诊断包。保留天数走通用设置通道。 */
import { getTrustedSurfaceRole, handleShellIpc, onShellIpc } from '@main/ipc/ipcSecurity'
import { IpcChannels } from '@shared/types/ipc'
import { clearLogs, onLogRecord, readRecent } from '@main/logs/logStore'
import { writeLog } from '@main/logs/logService'
import { performExport, previewExport } from '@main/logs/logExport'
import { openDialogWithMemory } from '@main/settings/dialogMemory'
import { getMainWindow } from '@main/window/createShellWindow'
import { LOG_LEVELS, type LogClearResult, type LogExportPreview, type LogExportResult, type LogQuery, type LogRecord, type LogLevel } from '@shared/types/logging'

export function registerShellLogHandlers(): void {
  // 这些通道一律要求主壳（设置页所在）。Quick、首页、插件窗口即使知道通道名也调不到。
  const requireShell = (event: { sender: { id: number } }): void => {
    if (getTrustedSurfaceRole(event.sender.id) !== 'shell') throw new Error('Log access requires the native shell settings surface')
  }
  let subscriber: { webContentsId: number; off: () => void } | null = null

  handleShellIpc(IpcChannels.ShellLogRead, (event, query: LogQuery): LogRecord[] => { requireShell(event); return readRecent(query ?? {}) })

  handleShellIpc(IpcChannels.ShellLogSubscribe, event => {
    requireShell(event)
    // 同一时刻只有一个订阅者：设置页重进或热更新会重复订阅，旧的先退掉。
    subscriber?.off()
    const sender = event.sender
    const webContentsId = sender.id
    const off = onLogRecord(record => {
      // 页面已销毁（关闭、崩溃、重载）就自己摘掉监听，不依赖界面主动退订。
      if (sender.isDestroyed()) { off(); if (subscriber?.webContentsId === webContentsId) subscriber = null; return }
      try { sender.send(IpcChannels.ShellLogEvent, record) } catch { /* 页面正在销毁 */ }
    })
    subscriber = { webContentsId, off }
  })

  handleShellIpc(IpcChannels.ShellLogUnsubscribe, event => {
    requireShell(event)
    if (subscriber && subscriber.webContentsId === event.sender.id) { subscriber.off(); subscriber = null }
  })

  handleShellIpc(IpcChannels.ShellLogClear, (event): LogClearResult => { requireShell(event); return clearLogs() })

  // 单向上报：校验后直接写，不回执。级别与长度不合法的消息丢弃，不能让它撑大日志文件。
  onShellIpc(IpcChannels.ShellLogWrite, (event, rawLevel: unknown, rawMessage: unknown) => {
    requireShell(event)
    if (typeof rawLevel !== 'string' || !LOG_LEVELS.includes(rawLevel as LogLevel) || typeof rawMessage !== 'string') return
    writeLog({ kind: 'runtime', level: rawLevel as LogLevel, source: 'renderer', message: rawMessage.slice(0, 4096) })
  })

  handleShellIpc(IpcChannels.ShellLogExportPreview, async event => { requireShell(event); return previewExport() })

  handleShellIpc(IpcChannels.ShellLogExport, async (event, token: number): Promise<LogExportResult> => {
    requireShell(event)
    if (!Number.isSafeInteger(token)) return { cancelled: true }
    // 让用户选一个位置，宿主在那里新建诊断文件夹；取消则什么都不写。
    const [directory] = await openDialogWithMemory({ properties: ['openDirectory', 'createDirectory'] }, getMainWindow() as never)
    if (!directory) return { cancelled: true }
    return performExport(token, directory)
  })
}
