/**
 * devPluginEntry — 开发注册入口解析（唯一形态：开发态，自动识别）。
 * 有服务声明时优先连接开发服务，离线时校验完整发布包。其余工程预览静态源码或本地构建产物。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { installFromDirectory } from '@main/plugin/PluginInstaller'
import { existingOwnedDirectory } from '@main/paths/ownedDirectory'
import { ensureDevServer, matchesDevelopmentServer, type DevServerEnsureOptions } from '@main/dev/devServerManager'
import { devOutputParts, type DevLockfileCache } from './devCommandResolver'
import { ensureDevBuild, type DevBuildTarget } from './devBuildManager'
import { inspectDevThemeRoot } from './devThemeAssets'
import type { DevCommandPlan, DevPluginKind, DevPluginLoadOptions } from '@shared/types/plugin/development'
import type { PluginManifest } from '@shared/types/plugin/manifest'

export interface ResolvedDevEntry {
  rootPath: string
  manifest: PluginManifest
  devSource: boolean
  devUrl?: string
  /** 开发服务对应的框架、静态源码或构建产物。 */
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
  let plan: DevCommandPlan | undefined
  const manifest = await installFromDirectory(sourcePath, {
    source: true, sourceUrl: options.url, lockfiles, onSourcePlan: resolved => { plan = resolved }
  })
  if (!plan) throw new Error('未能读取插件开发配置，请重新加载源码目录')
  const declaredUrl = plan.devUrl
  const parts = devOutputParts(plan.output)
  const outputPath = join(sourcePath, ...parts)
  plan.output = parts.join('/')
  if (plan.preview || manifest.backend || manifest.background || manifest.contributes?.themePacks?.length || manifest.contributes?.homePages?.length) {
    await existingOwnedDirectory(sourcePath, ...parts)
  }
  const themeRootPath = await inspectDevThemeRoot(sourcePath, manifest, plan.output)
  return { sourcePath, manifest, plan, outputPath, declaredUrl, options: { ...options }, themeRootPath }
}

export function devRegistrationEntry(source: InspectedDevSource): ResolvedDevEntry {
  return { rootPath: source.sourcePath, manifest: source.manifest, devSource: true,
    devKind: source.declaredUrl ? source.plan.framework : source.plan.preview ?? 'static', plan: source.plan, outputPath: source.outputPath }
}

interface DevEntryPrepareOptions extends DevServerEnsureOptions {
  inspection?: InspectedDevSource
  /** 同一次源码登记已经构建成功。重新打开时仍校验产物，避免重复执行编译器。 */
  buildReady?: boolean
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
  if (plan.preview === 'build') return prepareBuildPreview(target, request, check)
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
  await ensureDevBuild(target, { ...request, liveFrontend: !!devUrl })
  check()
  return { rootPath: sourcePath, manifest, devSource: true, devUrl, devKind: devUrl ? plan.framework : 'static', plan, outputPath }
}

/** 无服务的编译型项目只在首次使用、保存或手动重载时构建。构建失败时不能悄悄打开上一次的页面。 */
async function prepareBuildPreview(target: DevBuildTarget, request: DevEntryPrepareOptions, check: () => void): Promise<ResolvedDevEntry> {
  const { manifest, plan, outputPath } = target
  let preview = request.buildReady ? await inspectPreview(target) : undefined
  check()
  if (!preview?.built) {
    const result = await ensureDevBuild(target, { ...request, fullBuildReason: preview?.issue ?? '准备本次调试页面' })
    check()
    if (result !== 'built') throw new Error(`${manifest.name} 构建失败（${plan.build?.label}），请检查运行日志后重试`)
    preview = await inspectPreview(target)
    check()
  }
  if (!preview.built) throw new Error(`${manifest.name} ${preview.issue}，请检查产物目录 ${plan.output}`)
  return { rootPath: outputPath, manifest: preview.built, devSource: false, devKind: 'build', plan, outputPath }
}

async function preparePreview(target: DevBuildTarget, automatic: boolean, request: DevEntryPrepareOptions, check: () => void): Promise<ResolvedDevEntry> {
  const { manifest, plan, outputPath } = target
  let preview = await inspectPreview(target)
  check()
  if (preview.issue && (!automatic || !plan.build)) {
    const hint = plan.build ? '请开启自动启动或连接已有开发服务' : '请启动开发服务或声明构建命令后重试'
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

/** 始终核对产物归属。仅主动选择的构建调试可在内存中复用源码清单，服务离线回退仍要求完整发布包。 */
async function inspectPreview({ sourcePath, outputPath, manifest, plan }: DevBuildTarget): Promise<PreviewInspection> {
  const { development: _development, ...published } = manifest
  if (!await existingOwnedDirectory(sourcePath, ...devOutputParts(plan.output))) return { issue: '缺少构建产物' }
  if (!plan.preview && !existsSync(join(outputPath, 'plugin.json'))) return { issue: '缺少构建产物' }
  try {
    const built = await installFromDirectory(outputPath, { previewManifest: plan.preview ? published : undefined })
    if (built.id !== manifest.id) return { issue: '构建产物属于其他插件' }
    if (built.version !== manifest.version) return { issue: `构建产物与源码版本不一致（${built.version} / ${manifest.version}）` }
    if (!isDeepStrictEqual(built, published)) return { issue: '构建产物声明与源码不一致' }
    return { built }
  } catch (error) {
    return { issue: `构建产物校验失败（${error instanceof Error ? error.message : String(error)}）` }
  }
}
