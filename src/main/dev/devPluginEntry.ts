/**
 * devPluginEntry — 开发注册入口解析（唯一形态：开发态，自动识别）。
 * 有服务声明时优先连接开发服务，离线时按需构建并校验完整产物。无服务声明时直接预览源码。
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { installFromDirectory } from '@main/plugin/PluginInstaller'
import { normalizePluginDevUrl } from '@shared/plugin/contract'
import { ensureDevServer, matchesDevelopmentServer, type DevServerEnsureOptions } from '@main/dev/devServerManager'
import { detectDevWorkspace, resolveDevCommandPlan, type DevLockfileCache } from './devCommandResolver'
import { ensureDevBuild, type DevBuildTarget } from './devBuildManager'
import { inspectDevThemeRoot } from './devThemeAssets'
import type { DevCommandPlan, DevPluginKind, DevPluginLoadOptions } from '@shared/types/plugin/development'
import type { PluginManifest } from '@shared/types/plugin/manifest'

export interface ResolvedDevEntry {
  rootPath: string
  manifest: PluginManifest
  devSource: boolean
  devUrl?: string
  /** 自动识别结果：开发服务形态的框架类型，或无服务声明时的 static */
  devKind: DevPluginKind
  /** 解析出的启动/构建命令与产物目录（供识别标签、离线提示与源码监听忽略产物目录） */
  plan: DevCommandPlan
  /** 构建产物根（`enest.output`，缺省 `dist`）；后端/后台与源码监听共用这一份结果。 */
  outputPath: string
}

export interface InspectedDevSource {
  sourcePath: string
  manifest: PluginManifest
  plan: DevCommandPlan
  outputPath: string
  declaredUrl?: string
  options: DevPluginLoadOptions
  /** Restricted theme surfaces keep a local root independent of ordinary UI transport. */
  themeRootPath: string
}

/** Boot and dormant source watchers only read local metadata; they never contact a service. */
export async function inspectDevPluginEntry(
  sourcePath: string, options: DevPluginLoadOptions = {}, lockfiles?: DevLockfileCache
): Promise<InspectedDevSource> {
  let sourcePackage: Record<string, unknown> | undefined
  const [manifest, workspace] = await Promise.all([
    installFromDirectory(sourcePath, { source: true, onSourcePackage: pkg => { sourcePackage = pkg } }),
    detectDevWorkspace(sourcePath, lockfiles)
  ])
  const plan = resolveDevCommandPlan(sourcePath, manifest, sourcePackage, workspace.manager)
  const declaredUrl = normalizePluginDevUrl(options.url ?? plan.devUrl)
  const outputPath = resolve(sourcePath, plan.output)
  const themeRootPath = await inspectDevThemeRoot(sourcePath, manifest, plan.output)
  return { sourcePath, manifest, plan, outputPath, declaredUrl, options: { ...options }, themeRootPath }
}

export function devRegistrationEntry(source: InspectedDevSource): ResolvedDevEntry {
  return { rootPath: source.sourcePath, manifest: source.manifest, devSource: true,
    devKind: source.declaredUrl ? source.plan.framework : 'static', plan: source.plan, outputPath: source.outputPath }
}

interface DevEntryPrepareOptions extends DevServerEnsureOptions {
  inspection?: InspectedDevSource
}

/** 显式地址只连接指定服务。打开和重载都在同一次可取消的准备任务里选择入口、补齐产物。 */
export async function resolveDevPluginEntry(
  sourcePath: string,
  options: DevPluginLoadOptions = {},
  request: DevEntryPrepareOptions = {}
): Promise<ResolvedDevEntry> {
  const check = () => {
    if (request.signal?.aborted || request.isCurrent?.() === false) {
      throw Object.assign(new Error('开发插件启动已取消'), { name: 'AbortError' })
    }
  }
  check()
  const { manifest, plan, declaredUrl, outputPath } = request.inspection ?? await inspectDevPluginEntry(sourcePath, options)
  check()
  const target = { id: manifest.id, sourcePath, manifest, plan, outputPath }
  let devUrl = declaredUrl
  if (declaredUrl && options.url === undefined) {
    const readyUrl = options.autoStartServer && plan.start
      ? await ensureDevServer(manifest.id, sourcePath, declaredUrl, plan.start, { ...request, framework: plan.framework })
      : await matchesDevelopmentServer(declaredUrl, manifest.id, request.signal) ? declaredUrl : null
    check()
    if (!readyUrl) return preparePreview(target, options.autoStartServer === true, request, check)
    devUrl = readyUrl
  }
  // 源码页面可独立运行，后端或后台构建失败时仍可打开页面查看日志。
  await ensureDevBuild(target, request)
  check()
  return { rootPath: sourcePath, manifest, devSource: true, devUrl, devKind: devUrl ? plan.framework : 'static', plan, outputPath }
}

async function preparePreview(target: DevBuildTarget, automatic: boolean, request: DevEntryPrepareOptions, check: () => void): Promise<ResolvedDevEntry> {
  const { manifest, plan, outputPath } = target
  let preview = await inspectPreview(target)
  check()
  if (preview.issue && (!automatic || !plan.build)) {
    const hint = plan.build ? '请开启自动启动或连接已有开发服务' : '请在 package.json 声明构建命令后重试'
    const service = plan.start ? `开发服务未启动（${plan.start.label}）` : '开发服务未启动'
    throw new Error(`${manifest.name} 的${service}，${preview.issue}。${hint}`)
  }
  const result = await ensureDevBuild(target, { ...request, fullBuildReason: preview.issue })
  check()
  if (result === 'failed' && preview.issue) {
    throw new Error(`${manifest.name} 的开发服务未启动，自动构建失败（${plan.build?.label}）。请查看运行日志后重试`)
  }
  if (result !== 'skipped') {
    // 构建可能清空并替换整个输出目录，不能沿用构建前读到的清单。
    preview = await inspectPreview(target)
    check()
  }
  if (!preview.built) throw new Error(`${manifest.name} 自动构建后${preview.issue}，请检查构建脚本和输出目录 ${plan.output}`)
  return { rootPath: outputPath, manifest: preview.built, devSource: false, devKind: plan.framework, plan, outputPath }
}

type PreviewInspection = { built: PluginManifest; issue?: never } | { issue: string; built?: never }

/** 只有完整通过发布包校验、且仅去掉 development 的产物才能获得当前源码的运行入口。 */
async function inspectPreview({ outputPath, manifest }: DevBuildTarget): Promise<PreviewInspection> {
  if (!existsSync(join(outputPath, 'plugin.json'))) return { issue: '缺少构建产物' }
  try {
    const built = await installFromDirectory(outputPath)
    if (built.id !== manifest.id) return { issue: '构建产物属于其他插件' }
    if (built.version !== manifest.version) return { issue: `构建产物与源码版本不一致（${built.version} / ${manifest.version}）` }
    const { development: _development, ...published } = manifest
    if (!isDeepStrictEqual(built, published)) return { issue: '构建产物声明与源码不一致' }
    return { built }
  } catch (error) {
    return { issue: `构建产物校验失败（${error instanceof Error ? error.message : String(error)}）` }
  }
}
