/** 只登记和终止宿主实际创建的插件子进程；扫描发现的 PID 只用于诊断，不授予归属。 */
import type { PluginProcessKind } from '@shared/types/pluginMemory'

export interface PluginOwnedProcess {
  pluginId: string
  generation?: number
  kind: Exclude<PluginProcessKind, 'renderer'>
  pid: number
}

interface Registration {
  pluginId: string
  generation?: number
  kind: PluginOwnedProcess['kind']
  pid?: number
  /**
   * 常驻进程（清单声明的 backend.service）：不属于任何页面运行实例，由服务运行时按用户的
   * 开关与授权独立启停。关闭插件实例时不能把它当作实例资源回收。
   */
  resident?: boolean
  getPid: () => number | undefined
  stop?: () => void | Promise<void>
}

const owned = new Set<Registration>()

export function registerPluginProcess(registration: Registration): () => void {
  owned.add(registration)
  return () => { owned.delete(registration) }
}

export function getPluginOwnedProcesses(): PluginOwnedProcess[] {
  return [...owned].flatMap(entry => {
    const pid = entry.getPid()
    return Number.isInteger(pid) && pid! > 0
      ? [{ pluginId: entry.pluginId, generation: entry.generation, kind: entry.kind, pid: pid! }]
      : []
  })
}

/**
 * 停止归属某个运行实例的进程。
 *
 * - 给了 `generation`：只停那一代实例的进程。
 * - 没给 `generation`：停该插件全部**实例资源**（后端、开发服务、受控子进程）以及 dev server，
 *   但**不停常驻服务进程**——它不依赖页面实例，只在停用、卸载、撤权、关闭开关与退出应用时
 *   由 pluginServiceRuntime 回收。否则用户关掉插件页签，常驻服务会被一起带走。
 *
 * `includeResident` 仅供应用退出这类「全部都要停」的调用方使用。
 */
export async function stopPluginProcesses(pluginId: string, generation?: number, options: { includeResident?: boolean } = {}): Promise<void> {
  const includeResident = options.includeResident === true
  const entries = [...owned].filter(entry => entry.pluginId === pluginId
    && (generation === undefined || entry.generation === generation)
    && (includeResident || !entry.resident))
  const results = await Promise.allSettled(entries.map(entry => {
    try { return Promise.resolve(entry.stop?.()) }
    catch (error) { return Promise.reject(error) }
  }))
  const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
  if (failures.length) throw new Error(failures.map(result => String(result.reason)).join('; '))
}
