/** 采集插件的未保存状态并并行请求保存；只有匹配操作的成功回执才清除脏标记。 */
import { randomUUID } from 'node:crypto'
import type { WebContents, WebContentsView } from 'electron'
import { SAVE_REQUEST_ACK_TIMEOUT_MS } from '@shared/plugin/lifecycle'
import { createShellNotice } from '@shared/notifications/notice'
import type { PluginEventPayload } from '@shared/types/ipc/pluginEvents'
import type { PluginSaveSummary } from '@shared/types/ipc/pluginSave'
import type { ShellSaveReason } from '@shared/types/notice'

interface SaveTarget {
  pluginId: string
  dirty: boolean
  view: WebContentsView
}

type WaitForAck = (pluginId: string, contents: WebContents, operationId: string, deadline: number) => Promise<boolean>
type SendEvent = (pluginId: string, payload: PluginEventPayload) => void

export function pluginDirtySnapshot(entries: Iterable<SaveTarget>, nameOf: (pluginId: string) => string): Array<{ pluginId: string; name: string; dirty: boolean }> {
  return [...entries].map(entry => ({ pluginId: entry.pluginId, name: nameOf(entry.pluginId), dirty: entry.dirty }))
}

export async function requestPluginSaves(entries: SaveTarget[], reason: ShellSaveReason, waitForAck: WaitForAck, send: SendEvent): Promise<PluginSaveSummary> {
  const deadlineMs = SAVE_REQUEST_ACK_TIMEOUT_MS
  const deadline = Date.now() + deadlineMs
  const dirtyBefore = entries.filter(entry => entry.dirty).length
  const results = await Promise.all(entries.map(async entry => {
    const operationId = `save:${randomUUID()}`
    const ack = waitForAck(entry.pluginId, entry.view.webContents, operationId, deadline - 300)
    send(entry.pluginId, {
      type: 'shell-notice',
      notice: createShellNotice('save.requested', { reason, operationId, deadlineMs })
    })
    const ok = await ack
    if (ok) entry.dirty = false
    return ok
  }))
  const acked = results.filter(Boolean).length
  return { total: entries.length, acked, timedOut: entries.length - acked, dirtyBefore }
}
