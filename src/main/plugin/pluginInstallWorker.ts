/** 隔离安装包的解包、路径核验和内容哈希，不占用 Electron 主进程的 UI 线程。 */
import { parentPort, workerData } from 'node:worker_threads'
import { closeSync, openSync, readSync, readdirSync, lstatSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { InstallTask } from './pluginInstallTasks'

export const BUILD_METADATA_FILE = '.enest-build.json'

export async function hashPluginDirectory(root: string): Promise<string> {
  const digest = createHash('sha256')
  // 在专用线程里顺序读取。目录含数千个小文件时避免每次读写都排进主进程共享的异步队列。
  const block = Buffer.allocUnsafe(256 * 1024)
  function visit(dir: string): void {
    const names = readdirSync(dir).sort()
    for (const name of names) {
      if (dir === root && name === BUILD_METADATA_FILE) continue
      const path = join(dir, name)
      const info = lstatSync(path)
      if (info.isSymbolicLink()) throw new Error(`插件包不允许符号链接: ${relative(root, path)}`)
      if (info.isDirectory()) visit(path)
      else if (info.isFile()) {
        digest.update(`${relative(root, path).split('\\').join('/')}\0${info.size}\0`)
        const fd = openSync(path, 'r')
        try {
          for (;;) {
            const length = readSync(fd, block, 0, block.length, null)
            if (!length) break
            digest.update(block.subarray(0, length))
          }
        } finally { closeSync(fd) }
        digest.update('\0')
      }
    }
  }
  visit(root)
  return digest.digest('hex')
}

export function extractPluginArchive(source: string, dest: string): void {
  // Hash-only workers do not need the archive parser or its dependency graph.
  const AdmZip = createRequire(import.meta.url)('adm-zip') as typeof import('adm-zip')
  const zip = new AdmZip(source)
  let total = 0
  const entries = zip.getEntries()
  if (entries.length > 100_000) throw new Error('安装包文件数量超过限制')
  for (const entry of entries) {
    const name = entry.entryName.replace(/\\/g, '/')
    const rel = relative(dest, resolve(dest, name))
    if (name.includes('\0') || isAbsolute(name) || !rel || rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(`安装包包含越界路径: ${name}`)
    }
    if (((entry.header.attr >>> 16) & 0xf000) === 0xa000) throw new Error('安装包不允许符号链接')
    total += entry.header.size
    if (total > 2 * 1024 * 1024 * 1024) throw new Error('安装包解压大小超过 2 GiB')
  }
  zip.extractAllTo(dest, true)
}

async function execute(task: InstallTask) {
  if (task.action === 'extract') {
    extractPluginArchive(task.source, task.dest)
    return null
  }
  if (task.action === 'hash') return hashPluginDirectory(task.root)
  throw new Error('Unknown plugin install worker action')
}

function run(task: InstallTask): void {
  void execute(task).then(
    (result) => parentPort!.postMessage({ ok: true, result }),
    (error: unknown) => parentPort!.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) })
  )
}

if (parentPort && workerData) {
  // 扫描旧安装时，主线程收到上一份结果后才会派发下一份目录。单次任务仍直接退出。
  if (workerData.action === 'hash' && workerData.reuse) parentPort.on('message', run)
  run(workerData)
}
