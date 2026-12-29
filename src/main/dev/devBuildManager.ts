/**
 * 开发服务可用时按需补齐后端和后台入口。离线预览缺少匹配的整包时，必须执行完整构建。
 * 同一源码的并发请求由 devPluginRuntime 合并，构建和服务启动共用它的取消信号。
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { logInfo, logWarn, writeLog } from '@main/logs/logService'
import { existingOwnedDirectory } from '@main/paths/ownedDirectory'
import { registerPluginProcess } from '@main/plugin/pluginOwnedProcesses'
import { getRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import type { DevCommandPlan, DevCommandSpec } from '@shared/types/plugin/development'
import type { PluginManifest } from '@shared/types/plugin/manifest'
import { buildSpawnCandidates, killTree, pipeOutput, spawnCommand } from './devSpawn'
import { devOutputParts } from './devCommandResolver'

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
  /** 本次需要完整构建的原因，包括编译页面和修复缺失、过期的发布包。 */
  fullBuildReason?: string
  /** 已连接的开发服务负责页面资源，构建命令可只准备本机后端。 */
  liveFrontend?: boolean
}

function emit(pluginId: string, level: 'info' | 'warn', message: string): void {
  writeLog({ kind: 'runtime', level, source: 'dev-build', pluginId, message: message.slice(0, 2000) })
}

/** 开发服务和纯静态入口只依赖编译后的后台文件。构建预览还必须实际产出页面。 */
function requiredEntries({ manifest, plan }: DevBuildTarget): string[] {
  return [plan.preview ? manifest.main : undefined, manifest.backend?.entry, manifest.background?.entry]
    .filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
}

/** 只核对实际依赖的运行入口。 */
async function oldestOutputTime(target: DevBuildTarget): Promise<number | null> {
  let oldest = Number.POSITIVE_INFINITY
  for (const entry of requiredEntries(target)) {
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

/** 只采信与当前后端产物匹配的依赖清单。路径仅用于过滤遍历结果，不按清单访问文件。 */
async function readBackendInputs(target: DevBuildTarget, oldest: number): Promise<Set<string> | undefined> {
  const path = join(target.sourcePath, '.cache', 'enest-backend-inputs.json')
  try {
    if ((await stat(path)).size > 512 * 1024) return
    const record = JSON.parse(await readFile(path, 'utf8'))
    if (record.id !== target.id || record.entry !== target.manifest.backend?.entry || record.mtimeMs !== oldest
      || !Array.isArray(record.inputs) || !record.inputs.every((file: unknown) => typeof file === 'string' && file.startsWith('src/'))) return
    return new Set(record.inputs)
  } catch { return undefined }
}

/** 限量异步读取时间戳，遇到第一批过期文件就返回，避免打开小窗时主进程同步扫描整个插件。 */
async function hasNewerSource(target: DevBuildTarget, oldest: number, options: DevBuildOptions): Promise<boolean> {
  const inputs = options.liveFrontend && target.manifest.backend && !target.manifest.background
    ? await readBackendInputs(target, oldest) : undefined
  const threshold = inputs ? oldest : oldest + 1000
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
      } else {
        const file = relative(target.sourcePath, path).split(sep).join('/')
        // src 也可能包含后端导入的共享逻辑，不能整目录跳过。删除输入同样需要重建。
        if (inputs && file.startsWith('src/')) {
          if (!inputs.delete(file) && !file.endsWith('/tsconfig.json') && !file.endsWith('/package.json')) continue
        } else if (!SOURCE_FILE.test(entry.name)) continue
        files.push(path)
        if (files.length >= STALE_SCAN_BATCH_SIZE && await checkBatch()) return true
      }
    }
    return false
  }
  if (await walk(target.sourcePath, 0)) return true
  if (inputs?.size) return true
  return !options.signal?.aborted && files.length > 0 && await checkBatch()
}

/** 让入口解析器区分复用、重建和失败，写过产物后必须重新校验离线预览。 */
export async function ensureDevBuild(target: DevBuildTarget, options: DevBuildOptions): Promise<'skipped' | 'built' | 'failed'> {
  const oldest = options.fullBuildReason ? null : await oldestOutputTime(target)
  const missing = oldest === null
  const stale = !missing && Number.isFinite(oldest) && await hasNewerSource(target, oldest, options)
  if (!missing && !stale) return 'skipped'
  // 独立后端可以直接用自己的编译器补齐。需要整包或缺失后台页时仍用完整构建。
  const backendOnly = !options.fullBuildReason && !!target.manifest.backend && !target.manifest.background
  const build = stale || backendOnly ? target.plan.backend ?? target.plan.build : target.plan.build
  if (!build) {
    emit(target.id, 'warn', '需要构建插件，请在 package.json 或独立工程的 enest.dev.json 声明构建命令后重载')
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
    const parts = devOutputParts(target.plan.output)
    await existingOwnedDirectory(target.sourcePath, ...parts)
    if (options.signal?.aborted || options.isCurrent?.() === false) return false
    const env = { ...process.env, ...build.env }
    if (options.liveFrontend && target.manifest.backend && !target.manifest.background) env.ENEST_DEV_BACKEND = target.id
    else delete env.ENEST_DEV_BACKEND
    let closed: Promise<number | null> | undefined
    const child = await spawnCommand(target.sourcePath, buildSpawnCandidates(build, []), env,
      warn => emit(target.id, 'warn', warn), {
        signal: options.signal,
        onChild: child => {
          const unregister = registerPluginProcess({
            pluginId: target.id, generation: scope?.owner.generation, kind: 'development',
            getPid: () => child.pid, stop: () => killTree(child)
          })
          // 创建过程中也可能取消。旧进程真正退出后，下一次构建才能接管同一个产物目录。
          closed = new Promise(resolve => child.once('close', () => {
            unregister()
            resolve(child.exitCode)
          }))
        }
      })
    if (!child) {
      await closed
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
    const code = await closed
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', abort)
    if (options.signal?.aborted || options.isCurrent?.() === false) return false
    if (code !== 0) {
      logWarn('dev', `${target.id}: build failed code=${code}`)
      emit(target.id, 'warn', `构建失败（退出码 ${code ?? 'unknown'}），请检查上方的构建输出后重试`)
      return false
    }
    const ready = !!await existingOwnedDirectory(target.sourcePath, ...parts) && await oldestOutputTime(target) !== null
    emit(target.id, ready ? 'info' : 'warn', ready ? '构建完成' : '构建命令已结束，但声明的产物仍缺失')
    return ready
  } catch (error) {
    logWarn('dev', `${target.id}: build error ${error instanceof Error ? error.message : String(error)}`)
    emit(target.id, 'warn', `构建失败：${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}
