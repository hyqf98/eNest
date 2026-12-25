/** 按所有者、操作 ID 和截止时间等待插件确认，并跟踪原生视图最终销毁。 */
import type { WebContents } from 'electron'

export interface CloseAcknowledgement {
  wcId: number
  operationId: string
  resolve(success?: boolean): void
}

interface ViewDestruction {
  attempt?: Promise<void>
  settleAttempt?: () => void
}

const destructions = new WeakMap<WebContents, ViewDestruction>()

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
  if (contents.isDestroyed()) {
    confirmed()
    return Promise.resolve()
  }
  let destruction = destructions.get(contents)
  if (!destruction) {
    const state: ViewDestruction = {}
    // 关闭超时后仍要等真实销毁来释放原生视图的归属，同一个视图只监听一次。
    contents.once('destroyed', () => {
      destructions.delete(contents)
      confirmed()
      state.settleAttempt?.()
    })
    destructions.set(contents, state)
    destruction = state
  }
  const state = destruction
  return state.attempt ??= new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      state.settleAttempt = undefined
      reject(new Error(`WebContents destruction not confirmed: ${owner.pluginId}/${owner.generation}`))
    }, 300)
    state.settleAttempt = () => {
      clearTimeout(timer)
      resolve()
    }
    try { contents.close({ waitForBeforeUnload: false }) }
    catch (error) {
      clearTimeout(timer)
      state.settleAttempt = undefined
      reject(error)
    }
  }).finally(() => {
    state.attempt = undefined
    state.settleAttempt = undefined
  })
}
