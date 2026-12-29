/** 设置页「运行日志」的通道：读取、订阅推送、清空、导出诊断包。保留天数走通用设置通道。 */
import { assertSurfaceSender, getTrustedSurfaceRole, handleShellIpc, onShellIpc } from '@main/ipc/ipcSecurity'
import { IpcChannels } from '@shared/types/ipc'
import { clearLogs, onLogRecord, readRecent } from '@main/logs/logStore'
import { writeLog } from '@main/logs/logService'
import { defaultArchiveName, performExport, previewExport } from '@main/logs/logExport'
import { saveDialogWithMemory } from '@main/settings/dialogMemory'
import { getMainWindow } from '@main/window/createShellWindow'
import { LOG_LEVELS, type LogClearResult, type LogExportPreview, type LogExportResult, type LogQuery, type LogRecord, type LogLevel } from '@shared/types/logging'

const PUSH_DELAY_MS = 50
const PUSH_BATCH_SIZE = 64

export function registerShellLogHandlers(): void {
  // 这些通道一律要求主壳（设置页所在）。Quick、首页、插件窗口即使知道通道名也调不到。
  const requireShell = (event: { sender: { id: number } }): void => {
    if (getTrustedSurfaceRole(event.sender.id) !== 'shell') throw new Error('Log access requires the native shell settings surface')
  }
  let subscriber: { webContentsId: number; off: () => void; clearPending: () => void } | null = null

  handleShellIpc(IpcChannels.ShellLogRead, (event, query: LogQuery): LogRecord[] => { requireShell(event); return readRecent(query ?? {}) })

  handleShellIpc(IpcChannels.ShellLogSubscribe, event => {
    requireShell(event)
    // 同一时刻只有一个订阅者：设置页重进或热更新会重复订阅，旧的先退掉。
    subscriber?.off()
    const sender = event.sender
    let pending: LogRecord[] = []
    let timer: NodeJS.Timeout | undefined
    const clearPending = () => {
      clearTimeout(timer)
      timer = undefined
      pending = []
    }
    const publish = () => {
      const batch = pending
      clearPending()
      if (!batch.length) return
      try {
        // 合批期间窗口可能已导航。发送前重新校验订阅时的主框架及其身份。
        assertSurfaceSender(event, IpcChannels.ShellLogSubscribe)
        requireShell(event)
        sender.send(IpcChannels.ShellLogEvent, batch)
      } catch { off() }
    }
    const unsubscribe = onLogRecord(record => {
      pending.push(record)
      if (pending.length >= PUSH_BATCH_SIZE) publish()
      else timer ??= setTimeout(publish, PUSH_DELAY_MS)
    })
    function off() {
      unsubscribe()
      clearPending()
      sender.removeListener('destroyed', off)
      sender.removeListener('render-process-gone', off)
      sender.removeListener('did-navigate', off)
      if (subscriber?.off === off) subscriber = null
    }
    sender.once('destroyed', off)
    sender.once('render-process-gone', off)
    sender.once('did-navigate', off)
    subscriber = { webContentsId: sender.id, off, clearPending }
  })

  handleShellIpc(IpcChannels.ShellLogUnsubscribe, event => {
    requireShell(event)
    if (subscriber?.webContentsId === event.sender.id) subscriber.off()
  })

  handleShellIpc(IpcChannels.ShellLogClear, (event): LogClearResult => {
    requireShell(event)
    subscriber?.clearPending()
    return clearLogs()
  })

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
    // 让用户选保存位置，导出成单个 zip；取消则什么都不写。
    // 默认文件名带时间戳，连续导出不会互相覆盖。
    const owner = getMainWindow()
    if (!owner || owner.isDestroyed()) return { cancelled: true }
    // 走带记忆的保存对话框：下次导出默认落在上次选的目录。
    const target = await saveDialogWithMemory({
      title: '导出诊断包 / Export diagnostics',
      defaultPath: defaultArchiveName(),
      filters: [{ name: 'ZIP', extensions: ['zip'] }],
    }, owner)
    // 对话框期间窗口可能被关闭，落盘前再确认一次目标还在。
    if (!target || owner.isDestroyed() || event.sender.isDestroyed()) return { cancelled: true }
    return performExport(token, target)
  })
}
