/** 按所有者、操作 ID 和截止时间等待插件确认，并跟踪原生视图最终销毁。 */
import type { WebContents } from 'electron'

export interface CloseAcknowledgement {
  wcId: number
  operationId: string
  resolve(success?: boolean): void
}

export function waitForPluginViewAcknowledgement(pending: Map<string, CloseAcknowledgement>, pluginId: string, contents: WebContents | undefined, operationId: string, deadline: number): Promise<boolean> {
  pending.get(pluginId)?.resolve(false)
  return new Promise(resolve => {
    if (!contents || contents.isDestroyed()) return resolve(false)
    const finish = (success = false) => {
      clearTimeout(timer)
      contents.removeListener('destroyed', finish)
      if (pending.get(pluginId)?.operationId === operationId) pending.delete(pluginId)
      resolve(success === true)
    }
    const timer = setTimeout(finish, Math.max(0, deadline - Date.now()))
    contents.once('destroyed', finish)
    pending.set(pluginId, { wcId: contents.id, operationId, resolve: finish })
  })
}

export function destroyPluginViewContents(contents: WebContents, owner: { pluginId: string; generation: number }, confirmed: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`WebContents destruction not confirmed: ${owner.pluginId}/${owner.generation}`))
    }, 300)
    const done = () => {
      clearTimeout(timer)
      confirmed()
      resolve()
    }
    contents.once('destroyed', done)
    try { contents.close({ waitForBeforeUnload: false }) }
    catch (error) { clearTimeout(timer); reject(error) }
  })
}
