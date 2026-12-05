/** 汇合插件退出通知、原生视图销毁及进程回收；清理失败时保留资源所有者以阻止过早重开。 */
export interface PluginResourceOwner {
  closing: boolean
}

export interface PluginClosingOperation {
  preserveSession: boolean
  fullStop?: Promise<PromiseSettledResult<void>[]>
}

interface FinalClose<Entry> {
  pluginId: string
  entry: Entry | undefined
  owner: PluginResourceOwner
  options: PluginClosingOperation
  pending: Promise<void> | undefined
  stopping: Promise<PromiseSettledResult<void>[]>
  notifyAndDispose(entry: Entry): Promise<void>
  invalidate(): void
  finishPresentation(): void
  releaseSender(): void
}

export class PluginRetirement<Entry> {
  readonly operations = new Map<string, Promise<void>>()
  readonly finalClosures = new Map<string, PluginClosingOperation>()
  readonly closingEntries = new Map<string, Entry>()
  readonly retiringViews = new Map<string, Entry>()
  readonly resourceOwners = new Map<string, PluginResourceOwner>()

  queueFinalClose(request: FinalClose<Entry>): Promise<void> {
    const { pluginId, entry, owner, options, pending, stopping } = request
    let cleanupComplete = false
    const operation = Promise.resolve().then(async () => {
      let failure: unknown
      try {
        if (pending) await pending
        if (entry) await request.notifyAndDispose(entry)
      } catch (error) { failure = error }

      const stops = await stopping
      request.invalidate()
      const rejected = stops.find((result): result is PromiseRejectedResult => result.status === 'rejected')
      if (failure || rejected) throw failure ?? rejected?.reason
      cleanupComplete = true
    }).finally(async () => {
      const fullStops = options.fullStop ? await options.fullStop : undefined
      const fullFailure = fullStops?.find((result): result is PromiseRejectedResult => result.status === 'rejected')
      const lateFailure = cleanupComplete && fullFailure
      if (fullFailure) cleanupComplete = false
      request.finishPresentation()
      if (this.operations.get(pluginId) === operation) this.operations.delete(pluginId)
      this.finalClosures.delete(pluginId)
      if (cleanupComplete && this.closingEntries.get(pluginId) === entry) this.closingEntries.delete(pluginId)
      else if (!cleanupComplete && entry) this.closingEntries.set(pluginId, entry)
      if (cleanupComplete && this.resourceOwners.get(pluginId) === owner) this.resourceOwners.delete(pluginId)
      request.releaseSender()
      if (lateFailure) throw lateFailure.reason
    })
    this.operations.set(pluginId, operation)
    return operation
  }
}
