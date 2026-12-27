/** 开发服务端口选择。复用已有服务只提供候选地址，插件身份仍由服务管理器核验。 */
import { lstat, readdir, readFile } from 'node:fs/promises'
import { createConnection, createServer } from 'node:net'
import { isAbsolute, join, resolve } from 'node:path'

const PORT_SCAN_RANGE = 32
const PROBE_TIMEOUT_MS = 400
const startingPorts = new Set<number>()

/** 上一次壳退出后，Vite 可能还在改用的端口上运行。只接受同一项目、本机、仅端口不同的地址。 */
export async function viteDevUrls(sourcePath: string, declaredUrl: string): Promise<string[]> {
  const declared = new URL(declaredUrl)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(declared.hostname)) return []
  const directory = join(sourcePath, 'node_modules', '.vite', 'lock')
  const files = await readdir(directory, { withFileTypes: true }).catch(() => [])
  const urls = new Set<string>()
  for (const file of files.slice(0, 16)) {
    if (!file.isFile() || !file.name.endsWith('.json')) continue
    const path = join(directory, file.name)
    try {
      const info = await lstat(path)
      if (!info.isFile() || info.size > 16 * 1024) continue
      const record = JSON.parse(await readFile(path, 'utf8'))
      if (record?.command !== 'dev' || typeof record.root !== 'string' || !isAbsolute(record.root)
        || resolve(record.root) !== sourcePath || !Array.isArray(record.urls?.local)) continue
      for (const value of record.urls.local) {
        if (typeof value !== 'string' || !URL.canParse(value)) continue
        const candidate = new URL(value)
        if (!candidate.port || candidate.port === '0') continue
        declared.port = candidate.port
        if (candidate.href === declared.href && candidate.href !== declaredUrl) urls.add(candidate.href)
      }
    } catch { /* Vite 正在替换锁文件时，继续走正常启动流程。 */ }
  }
  return [...urls].slice(0, 4)
}

/**
 * Windows 连接未监听的端口会等待系统重试。启动前先尝试绑定回环地址，关闭后才能把端口交给开发服务。
 * macOS 的回环地址可能与通配监听共存，仍用连接判断。子进程启动后只能连接，不能再抢占它的端口。
 */
function canListen(port: number): Promise<boolean> {
  if (process.platform === 'win32') {
    return new Promise(resolve => {
      const probe = createServer(socket => socket.destroy())
      probe.unref()
      probe.once('error', () => resolve(false))
      probe.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
        probe.close(error => resolve(!error))
      })
    })
  }
  return new Promise(resolve => {
    const probe = createConnection({ port, host: '127.0.0.1' })
    probe.unref()
    const free = () => { probe.destroy(); resolve(true) }
    const taken = () => { probe.destroy(); resolve(false) }
    probe.setTimeout(PROBE_TIMEOUT_MS, free)
    probe.once('connect', taken)
    probe.once('error', free)
  })
}

/** 仅跳过确定没有本机服务的地址。正在启动、域名、远端和占用中的端口仍走清单校验。 */
export async function mayHaveDevServer(url: string): Promise<boolean> {
  if (process.platform !== 'win32') return true
  const address = new URL(url)
  const port = Number(address.port)
  if (address.hostname !== '127.0.0.1' || !port || startingPorts.has(port)) return true
  return !await canListen(port)
}

/** 两个插件可能同时探测到同一空闲端口。探测返回后同步占位，直到子进程就绪或本次启动结束。 */
export async function reserveDevPort(base: number, signal: AbortSignal): Promise<number | null> {
  const last = Math.min(65535, base + PORT_SCAN_RANGE)
  for (let port = base; port <= last && !signal.aborted; port++) {
    if (startingPorts.has(port)) continue
    const free = await canListen(port)
    if (!free || startingPorts.has(port)) continue
    startingPorts.add(port)
    return port
  }
  return null
}

export function releaseDevPort(port: number): void {
  startingPorts.delete(port)
}
