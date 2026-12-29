/** 可信壳的运行日志接口：设置页读取、订阅、清空与导出诊断包；导出分预览与确认两步。 */
import type { NativeShellApi } from '@shared/types/shellApi'
import type { LogClearResult, LogExportPreview, LogExportResult, LogQuery, LogRecord, LogLevel } from '@shared/types/logging'
import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'

export const logBridge = {
  readLogs: (query: LogQuery) => ipcRenderer.invoke(IpcChannels.ShellLogRead, query) as Promise<LogRecord[]>,
  onLogRecord(cb: (record: LogRecord) => void) {
    // 先登记监听再请求推送：主进程从订阅那一刻起才发，早于监听的推送会丢。
    // 通道合批，设置页仍按原有接口依次处理单条记录；兼容旧宿主的单条通知。
    let active = true
    const handler = (_e: Electron.IpcRendererEvent, payload: LogRecord | LogRecord[]) => {
      for (const record of Array.isArray(payload) ? payload : [payload]) {
        if (!active) return
        try { cb(record) } catch { /* 单条回调失败不影响本批剩余记录 */ }
      }
    }
    ipcRenderer.on(IpcChannels.ShellLogEvent, handler)
    void ipcRenderer.invoke(IpcChannels.ShellLogSubscribe).catch(() => {/* 离开设置页或宿主不支持时静默 */ })
    return () => {
      if (!active) return
      active = false
      ipcRenderer.removeListener(IpcChannels.ShellLogEvent, handler)
      void ipcRenderer.invoke(IpcChannels.ShellLogUnsubscribe).catch(() => {/* 同上 */ })
    }
  },
  clearLogs: () => ipcRenderer.invoke(IpcChannels.ShellLogClear) as Promise<LogClearResult>,
  previewLogExport: () => ipcRenderer.invoke(IpcChannels.ShellLogExportPreview) as Promise<LogExportPreview>,
  exportLogs: (token: number) => ipcRenderer.invoke(IpcChannels.ShellLogExport, token) as Promise<LogExportResult>,
  // 单向上报：界面层的记录不值得等一次往返确认，失败也无需告知用户。
  writeShellLog: (level: LogLevel, message: string) => { ipcRenderer.send(IpcChannels.ShellLogWrite, level, message) }
} satisfies Pick<NativeShellApi, 'readLogs' | 'onLogRecord' | 'clearLogs' | 'previewLogExport' | 'exportLogs' | 'writeShellLog'>
