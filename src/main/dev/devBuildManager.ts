/**
 * 开发服务可用时按需补齐后端和后台入口。离线预览缺少匹配的整包时，必须执行完整构建。
 * 同一源码的并发请求由 devPluginRuntime 合并，构建和服务启动共用它的取消信号。
 */
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { logInfo, logWarn } from '@main/logs/logService'
import { registerPluginProcess } from '@main/plugin/pluginOwnedProcesses'
import { getRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { sendShellEvent } from '@main/window/createShellWindow'
import type { DevCommandPlan, DevCommandSpec } from '@shared/types/plugin/development'
import type { PluginManifest } from '@shared/types/plugin/manifest'
import { buildSpawnCandidates, killTree, pipeOutput, spawnCommand } from './devSpawn'

/** 新机器冷装依赖后再构建可能较慢；超时只放弃本次构建。 */
const BUILD_TIMEOUT_MS = 10 * 60_000

export interface DevBuildTarget {
  id: string
  sourcePath: string
  manifest: PluginManifest
  plan: DevCommandPlan
  outputPath: string
}

export interface DevBuildOptions {
  signal?: AbortSignal
  isCurrent?: () => boolean
  reason?: string
  /** 整包校验失败的原因。此时只编译后端无法修复前端入口或发布清单。 */
  fullBuildReason?: string
}

function emit(pluginId: string, level: 'info' | 'warn', message: string): void {
  sendShellEvent({ type: 'plugin-log', pluginId, level, message: message.slice(0, 2000) })
}

/** Only these declarations run from built output in development. */
function requiredEntries(manifest: PluginManifest): string[] {
  return [manifest.backend?.entry, manifest.background?.entry]
    .filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
}

/** 入口缺失时需要整包构建，纯前端没有需要比对的产物。 */
async function oldestOutputTime(target: DevBuildTarget): Promise<number | null> {
  let oldest = Number.POSITIVE_INFINITY
  for (const entry of requiredEntries(target.manifest)) {
    try { oldest = Math.min(oldest, (await stat(join(target.outputPath, entry))).mtimeMs) }
    catch { return null }
  }
  return oldest
}

/**
 * 后端 / 后台入口是否比产物新：Electron 的 utilityProcess 没有模块重载能力
 * （实例上只有 postMessage / kill），改后端源码必须重新编译再重启进程才生效。
 *
 * 只看产物在不在是不够的：产物存在但过期时，重载插件会重启进程、却仍旧加载旧代码，
 * 表现为「改了后端、重载了、行为一点没变」——排查起来极难。
 *
 * 扫描插件源码树（跳过 node_modules / 产物目录）。后端会从 `../src/shared` 这类位置
 * 导入跨端契约，所以不能只扫 backend 目录；但也不能只看插件根，否则改前端 UI
 * 也会触发后端重建。
 */
const STALE_SCAN_MAX_FILES = 4000
const STALE_SCAN_MAX_DEPTH = 12
const STALE_SCAN_BATCH_SIZE = 16
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs|json)$/

/** 限量异步读取时间戳，遇到第一批过期文件就返回，避免打开小窗时主进程同步扫描整个插件。 */
async function hasNewerSource(target: DevBuildTarget, oldest: number, options: DevBuildOptions): Promise<boolean> {
  // 同一批构建产物与源码可能相差不到一个文件系统刻度，保留原来的 1 秒余量。
  const threshold = oldest + 1000
  const files: string[] = []
  let visited = 0
  const checkBatch = async () => {
    const results = await Promise.all(files.splice(0).map(path =>
      stat(path).then(info => info.mtimeMs > threshold, () => false)
    ))
    return results.includes(true)
  }
  const walk = async (directory: string, depth: number): Promise<boolean> => {
    if (depth > STALE_SCAN_MAX_DEPTH || visited >= STALE_SCAN_MAX_FILES || options.signal?.aborted) return false
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (++visited > STALE_SCAN_MAX_FILES || options.signal?.aborted) return false
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        // 依赖、产物与缓存目录不是源码
        if (path === target.outputPath || entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'out' || entry.name.startsWith('.')) continue
        if (await walk(path, depth + 1)) return true
      } else if (SOURCE_FILE.test(entry.name)) {
        files.push(path)
        if (files.length >= STALE_SCAN_BATCH_SIZE && await checkBatch()) return true
      }
    }
    return false
  }
  if (await walk(target.sourcePath, 0)) return true
  return !options.signal?.aborted && files.length > 0 && await checkBatch()
}

/** 让入口解析器区分复用、重建和失败，写过产物后必须重新校验离线预览。 */
export async function ensureDevBuild(target: DevBuildTarget, options: DevBuildOptions): Promise<'skipped' | 'built' | 'failed'> {
  const oldest = options.fullBuildReason ? null : await oldestOutputTime(target)
  const missing = oldest === null
  const stale = !missing && Number.isFinite(oldest) && await hasNewerSource(target, oldest, options)
  if (!missing && !stale) return 'skipped'
  const build = stale ? target.plan.backend ?? target.plan.build : target.plan.build
  if (!build) {
    emit(target.id, 'warn', '需要构建插件，请在 package.json 声明构建命令后重载')
    return 'failed'
  }
  if (options.signal?.aborted || options.isCurrent?.() === false) return 'failed'
  const why = options.fullBuildReason ?? (missing ? '缺少构建产物' : '后端源码已更新')
  return await runBuild(target, build, why, options) ? 'built' : 'failed'
}

async function runBuild(target: DevBuildTarget, build: DevCommandSpec, why: string, options: DevBuildOptions): Promise<boolean> {
  const scope = getRuntimeScope(target.id)
  const reason = /^[a-z0-9_.-]{1,64}$/i.test(options.reason ?? '') ? options.reason! : 'open'
  logInfo('dev', `${target.id}: build start reason=${reason} command=${build.label}`)
  emit(target.id, 'info', `${why}，正在运行 ${build.label} …`)
  try {
    const child = await spawnCommand(target.sourcePath, buildSpawnCandidates(build, []), { ...process.env, ...build.env },
      warn => emit(target.id, 'warn', warn), {
        signal: options.signal,
        onChild: child => {
          const unregister = registerPluginProcess({
            pluginId: target.id, generation: scope?.owner.generation, kind: 'development',
            getPid: () => child.pid, stop: () => killTree(child)
          })
          child.once('close', () => unregister())
        }
      })
    if (!child) {
      if (!options.signal?.aborted) emit(target.id, 'warn', '构建命令未能启动，请检查插件的构建命令和本机环境后重试')
      return false
    }
    pipeOutput(child, (level, text) => emit(target.id, level, text))
    // spawnCommand 只负责创建阶段。子进程启动后，取消仍要终止本次构建并等它退出。
    const abort = () => killTree(child)
    const timer = setTimeout(abort, BUILD_TIMEOUT_MS)
    timer.unref()
    options.signal?.addEventListener('abort', abort, { once: true })
    if (options.signal?.aborted) abort()
    const code = await new Promise<number | null>(resolve => child.once('close', () => resolve(child.exitCode)))
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', abort)
    if (options.signal?.aborted || options.isCurrent?.() === false) return false
    if (code !== 0) {
      logWarn('dev', `${target.id}: build failed code=${code}`)
      emit(target.id, 'warn', `构建失败（退出码 ${code ?? 'unknown'}），请检查上方的构建输出后重试`)
      return false
    }
    const ready = await oldestOutputTime(target) !== null
    emit(target.id, ready ? 'info' : 'warn', ready ? '构建完成' : '构建命令已结束，但声明的产物仍缺失')
    return ready
  } catch (error) {
    logWarn('dev', `${target.id}: build error ${error instanceof Error ? error.message : String(error)}`)
    emit(target.id, 'warn', `构建失败：${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}
