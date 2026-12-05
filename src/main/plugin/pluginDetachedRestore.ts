/** 限并发恢复独立窗的壳面，只有代次仍有效才提交；首次激活时再恢复实际插件实例。 */
import type { DetachedWindowSession } from '@shared/types/plugin/session'
import { createDetachedWindow, destroyDetachedWindow, getDetachedWindow, getDetachedWindowSession, presentRestoredDetachedWindow } from '@main/window/detachedPluginWindows'
import { logWarn } from '@main/logs/logService'

interface DetachedRestoreOperation {
  pluginId: string
  session: DetachedWindowSession
  revision: number
  cancelled: boolean
  promise: Promise<void>
  resolve(): void
}

interface DetachedRestoreHooks {
  isAllowed(pluginId: string): boolean
  isCurrent(pluginId: string, revision: number): boolean
  ownsPreparedWindow(pluginId: string, windowId: number | undefined): boolean
  commit(pluginId: string, session: DetachedWindowSession, windowId: number): void
  fallback(pluginId: string): void
  persist(pluginId: string, session: DetachedWindowSession): void
}

export class PluginDetachedRestore {
  private operations = new Map<string, DetachedRestoreOperation>()
  private queue: DetachedRestoreOperation[] = []
  private workers = 0

  constructor(private readonly hooks: DetachedRestoreHooks) {}

  get size(): number { return this.operations.size }
  has(pluginId: string): boolean { return this.operations.has(pluginId) }
  keys() { return this.operations.keys() }
  values() { return this.operations.values() }
  get(pluginId: string) { return this.operations.get(pluginId) }

  queueWindow(pluginId: string, session: DetachedWindowSession, revision: number): Promise<void> {
    let resolve!: () => void
    const operation: DetachedRestoreOperation = {
      pluginId, session, revision, cancelled: false,
      promise: new Promise<void>(done => { resolve = done }), resolve: () => resolve()
    }
    this.operations.set(pluginId, operation)
    this.queue.push(operation)
    return operation.promise
  }

  cancel(pluginId: string): void {
    const operation = this.operations.get(pluginId)
    if (!operation) return
    operation.cancelled = true
    destroyDetachedWindow(pluginId)
  }

  drain(): void {
    while (this.workers < 2 && this.queue.length) {
      const operation = this.queue.shift()!
      this.workers++
      void this.restoreWindow(operation).finally(() => {
        this.workers--
        if (this.operations.get(operation.pluginId) === operation) this.operations.delete(operation.pluginId)
        operation.resolve()
        this.drain()
      })
    }
  }

  private async restoreWindow(operation: DetachedRestoreOperation): Promise<void> {
    const { pluginId, session, revision } = operation
    const allowed = () => !operation.cancelled && this.hooks.isAllowed(pluginId)
    const current = () => allowed() && this.hooks.isCurrent(pluginId, revision)
    if (!current()) return
    let restoredWindowId: number | undefined
    try {
      const win = await createDetachedWindow(pluginId, session.mode, session.bounds, undefined, { restored: session, lazy: true })
      if (!current()) { if (getDetachedWindow(pluginId) === win) destroyDetachedWindow(pluginId); return }
      restoredWindowId = win.id
      this.hooks.commit(pluginId, session, win.id)
      presentRestoredDetachedWindow(pluginId)
      const restored = getDetachedWindowSession(pluginId)
      if (restored) this.hooks.persist(pluginId, restored)
    } catch (error) {
      const ownsPreparedWindow = this.hooks.ownsPreparedWindow(pluginId, restoredWindowId)
      if (!allowed() || !current() && !ownsPreparedWindow) return
      destroyDetachedWindow(pluginId)
      this.hooks.fallback(pluginId)
      logWarn('session', `independent window restore failed for ${pluginId}: ${String(error)}`)
    }
  }
}
