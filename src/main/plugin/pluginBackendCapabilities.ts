/** 向原生后台代理受限的宿主能力；后台只收到受限文件句柄和显式许可的服务。 */
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { PluginRuntimeScope } from './PluginRuntimeScope'
import { PluginBackendFiles } from './pluginBackendFiles'
import { PluginBackendWrites } from './pluginBackendWrites'
import { pluginRegistry } from './PluginRegistry'
import { PluginBackendNetwork } from '@main/net/pluginBackendNetwork'
import type { LocalFilePickOptions } from '@shared/types/local-files'
import { runHostRpc } from '@main/plugin/pluginInteractionPolicy'

const methods = new Set(['secret.resolve', 'dialog.confirm', 'files.resolve', 'files.directoryTarget',
  'files.pick', 'files.save', 'files.exportDirectory', 'files.export', 'files.open', 'files.read', 'files.close', 'files.openWrite', 'files.write', 'files.commit', 'files.abort', 'network.fetch', 'network.open', 'network.read', 'network.close', 'storage.get', 'storage.set', 'log.write'])
const text = (value: unknown, max: number): string => {
  if (typeof value !== 'string' || !value || value.length > max || value.includes('\0')) throw new Error('Invalid backend capability argument')
  return value
}
const inside = (root: string, path: string): boolean => {
  const rel = relative(root, path)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

/** Native host primitives only; protocols, business adapters and operation policy live in plugins. */
export class PluginBackendCapabilities {
  private abort = new AbortController()
  private exports = new Map<string, ReturnType<typeof setTimeout>>()
  private exportOpenings = 0
  private pending = new Set<Promise<unknown>>()
  private files: PluginBackendFiles
  private writes: PluginBackendWrites
  private network: PluginBackendNetwork

  constructor(private scope: PluginRuntimeScope, private assertCurrent: () => void) {
    this.files = new PluginBackendFiles(async handleId => {
      const { resolveLocalFileHandle } = await import('./localFiles')
      this.assertCurrent()
      return resolveLocalFileHandle(this.scope.owner.pluginId, handleId, 'read')
    }, assertCurrent)
    this.writes = new PluginBackendWrites(this.scope.owner.pluginId, assertCurrent)
    this.network = new PluginBackendNetwork({
      pluginId: this.scope.owner.pluginId,
      getManifest: () => pluginRegistry.getManifest(this.scope.owner.pluginId),
      assertCurrent,
      acquireActivity: () => this.scope.acquireActivity('backend network'),
      signal: this.scope.signal
    })
  }

  supports(method: unknown): method is string { return typeof method === 'string' && methods.has(method) }
  beginClose(): void {
    this.abort.abort(new Error('Plugin backend is closing'))
    this.network.beginClose()
  }

  async request(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (method === 'files.close') return this.files.close(params.token)
    // 取消写入不要求运行代次仍有效，关闭期间也要能释放临时文件。
    if (method === 'files.abort') return this.writes.abort(params)
    if (method === 'network.close') return this.network.close(params)
    this.assertCurrent()
    const request = runHostRpc(this.scope, () => this.dispatch(method, params))
    if (method === 'files.exportDirectory') this.pending.add(request)
    try { const value = await request; this.assertCurrent(); return value }
    finally { this.pending.delete(request) }
  }

  private async dispatch(method: string, params: Record<string, unknown>): Promise<unknown> {
    const id = this.scope.owner.pluginId
    if (method === 'files.open') return this.files.open(params.handleId)
    if (method === 'files.read') return this.files.read(params)
    if (method === 'files.openWrite') return this.writes.open(params)
    if (method === 'files.write') return this.writes.write(params)
    if (method === 'files.commit') return this.writes.commit(params)
    if (method === 'network.fetch') return this.network.fetch(params)
    if (method === 'network.open') return this.network.open(params)
    if (method === 'network.read') return this.network.read(params)
    if (method === 'secret.resolve') {
      const { resolveSecret } = await import('@main/vault/secretVault')
      this.assertCurrent()
      return resolveSecret(id, text(params.ref, 512), () => {
        this.assertCurrent()
        if (this.abort.signal.aborted) throw new Error('Plugin backend is closing')
      })
    }
    if (method === 'dialog.confirm') {
      const title = text(params.title, 160), message = text(params.message, 512)
      const detail = params.detail === undefined || params.detail === '' ? '' : text(params.detail, 1000)
      const { confirmPluginOperation } = await import('./pluginConfirmation')
      this.assertCurrent()
      // 确认框不要求在屏：后台任务同样可以弹一次破坏性操作确认。
      try { await confirmPluginOperation(id, message, detail, { title, signal: this.abort.signal }); return true }
      catch (error) { if ((error as Error).message === 'operation cancelled') return false; throw error }
    }
    if (method === 'storage.get' || method === 'storage.set') {
      const storage = await import('@main/db/pluginStorage')
      this.assertCurrent()
      const key = text(params.key, 1024)
      if (method === 'storage.get') return storage.getPluginStorageValue(id, key)
      storage.setPluginStorageValue(id, key, params.value)
      return true
    }
    if (method === 'log.write') {
      // 动态导入：加载本模块的测试按名字白名单替换依赖。校验、限流与归属规则统一在 pluginLog 里。
      const { writePluginLog } = await import('./pluginLog')
      this.assertCurrent()
      writePluginLog(id, params)
      return true
    }
    if (method === 'files.exportDirectory') {
      if (this.exports.size + this.exportOpenings >= 32) throw new Error('Backend export directory limit reached')
      this.exportOpenings++
      let directory: string | undefined
      try {
        directory = await mkdtemp(join(tmpdir(), 'enest-backend-export-'))
        const canonical = await realpath(directory)
        this.assertCurrent()
        const timer = setTimeout(() => {
          void rm(canonical, { recursive: true, force: true }).then(() => this.exports.delete(canonical)).catch(() => {
            // Retain ownership after a failed TTL cleanup so disposal can retry.
          })
        }, 60 * 60 * 1000)
        timer.unref()
        this.exports.set(canonical, timer)
        return canonical
      } catch (error) { if (directory) await rm(directory, { recursive: true, force: true }); throw error }
      finally { this.exportOpenings-- }
    }
    const files = await import('./localFiles')
    this.assertCurrent()
    switch (method) {
      case 'files.resolve': {
        const access = params.access ?? 'read'
        if (access !== 'read' && access !== 'write') throw new Error('Invalid file access')
        return files.resolveLocalFileHandle(id, text(params.handleId, 512), access)
      }
      case 'files.directoryTarget': return files.resolveLocalDirectoryTarget(id, text(params.handleId, 512), text(params.name, 255))
      case 'files.pick': {
        const options = params.options ?? {}
        if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('Invalid file picker options')
        const input = options as LocalFilePickOptions
        if (input.kind !== undefined && !['file', 'directory', 'any'].includes(input.kind)
          || input.access !== undefined && !['read', 'write'].includes(input.access)
          || input.multiple !== undefined && typeof input.multiple !== 'boolean') throw new Error('Invalid file picker options')
        return files.pickLocalFiles(id, input, { signal: this.abort.signal, assertCurrent: this.assertCurrent })
      }
      case 'files.save': {
        const options = params.options ?? {}
        if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('Invalid save picker options')
        const defaultName = (options as { defaultName?: unknown }).defaultName
        return files.pickLocalSaveFile(id, defaultName === undefined ? {} : { defaultName: text(defaultName, 255) },
          { signal: this.abort.signal, assertCurrent: this.assertCurrent })
      }
      case 'files.export': {
        if (!Array.isArray(params.paths) || !params.paths.length || params.paths.length > 1000) throw new Error('Invalid export paths')
        const paths = await Promise.all(params.paths.map(path => realpath(text(path, 4096))))
        this.assertCurrent()
        if (paths.some(path => ![...this.exports.keys()].some(root => inside(root, path)))) throw new Error('Export path is outside this backend export scope')
        return files.createLocalExport(id, paths, { signal: this.abort.signal, assertCurrent: this.assertCurrent })
      }
      default: throw new Error('Unsupported backend capability')
    }
  }

  async dispose(): Promise<void> {
    this.beginClose()
    // In-flight creation must settle before the last resource enumeration.
    await Promise.allSettled([...this.pending])
    await this.files.dispose()
    await this.writes.dispose()
    await this.network.dispose()
    const results = await Promise.allSettled([...this.exports].map(async ([directory, timer]) => {
      clearTimeout(timer)
      await rm(directory, { recursive: true, force: true })
      this.exports.delete(directory)
    }))
    const failed = results.find(result => result.status === 'rejected')
    if (failed?.status === 'rejected') throw failed.reason
  }
}
