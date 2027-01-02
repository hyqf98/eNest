/**
 * PluginInstaller — 插件包安装器
 * 职责：从目录 / .enestplugin(zip) 读取并校验 plugin.json，复制到
 *       {plugins}/{id}/{version}/，通过进度回调上报 0–100。
 * 被 PluginRegistry（scan）、DevConsole、installQueue 调用。
 * 校验使用插件仓库同步的 JSON Schema，并补充引擎版本与真实文件布局检查；
 * 校验暂存副本后才原子发布，不接受旧嵌套包格式。
 * 关键依赖：adm-zip（解压）、pathsService 由调用方传入 destRoot、logService。
 */
import { cp, lstat, mkdir, mkdtemp, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { extractPluginArchive, writePluginBuildRevision } from './pluginInstallTasks'
import type { PluginManifest } from '@shared/types/plugin/manifest'
import type { DevCommandPlan } from '@shared/types/plugin/development'
import { readDevSourcePlan, type DevLockfileCache } from '@main/dev/devCommandResolver'
import { collectPluginActivationIssues, collectPluginFeatureIssues, collectPluginTrayIssues } from '@shared/plugin/commands'
import { collectMcpToolDeclarationIssues } from '@shared/mcp/tools'
import { marketImageSize, PLUGIN_ICON_MAX_BYTES, pluginIconIssues, pluginScreenshotIssues, type MarketAssetIssue } from '@shared/plugin/marketAssets'
import { isPluginAssetPath, isPluginBackendPath, normalizePluginDevUrl, PLUGIN_ENTRY, PLUGIN_ICON, PLUGIN_README, PLUGIN_SCREENSHOTS } from '@shared/plugin/contract'
import { createPluginFileResolver } from './pluginPaths'
import { resolveBackendFile } from './pluginBackendPath'
import { validatePluginDistribution } from './pluginDistribution'
import { isPackageId, isPackageVersion } from './packageIdentity'
import { existingOwnedDirectory } from '@main/paths/ownedDirectory'
import { getAppPathsGeneration } from '@main/paths/pathsService'
import { logInfo, logWarn } from '@main/logs/logService'
import { recordPluginSource } from './pluginSourceStore'
import type { PluginSourceInput } from '@shared/types/githubSync'
import type { ValidateFunction } from 'ajv/dist/2020.js'
import manifestSchema from '@shared/plugin/schemas/plugin-manifest.schema.json'

declare const __ENEST_MANIFEST_VALIDATOR__: string | undefined
let manifestValidator: ValidateFunction | undefined

function getManifestValidator(): ValidateFunction {
  if (manifestValidator) return manifestValidator
  if (typeof __ENEST_MANIFEST_VALIDATOR__ === 'string') {
    const { app } = require('electron') as typeof import('electron')
    manifestValidator = require(join(app.getAppPath(), __ENEST_MANIFEST_VALIDATOR__)) as ValidateFunction
  } else {
    const { default: Ajv2020 } = require('ajv/dist/2020.js') as typeof import('ajv/dist/2020.js')
    manifestValidator = new Ajv2020({ allErrors: true, strict: false }).compile(manifestSchema)
  }
  return manifestValidator
}

/** 安装进度回调：percent 0–100，step 为当前步骤中文描述 */
export type InstallProgress = (percent: number, step: string) => void

export interface InstallResult {
  manifest: PluginManifest
  dest: string
  buildRevision: string
}
/** Runs while the package lock is still held, so registry publication precedes later mutations. */
export type InstallPublished = (result: InstallResult) => void

export interface PluginInstallLifecycleHooks {
  beforeReplace?: (pluginId: string, dest: string, source?: PluginSourceInput['kind']) => Promise<void | ((restorable: boolean) => void)>
  afterReplace?: (pluginId: string, dest: string) => Promise<void>
}
let lifecycleHooks: PluginInstallLifecycleHooks = {}
const installLocks = new Map<string, Promise<unknown>>()
let installSequence = 0
const cancelledBefore = new Map<string, number>()
export interface InstallOperation { sequence: number; pathsGeneration: number }
export function beginPluginInstall(): InstallOperation { return { sequence: ++installSequence, pathsGeneration: getAppPathsGeneration() } }
/** Uninstall supersedes preparations/downloads that started before it. */
export function cancelPluginInstalls(id: string): void { cancelledBefore.set(id, ++installSequence) }
function assertInstallCurrent(id: string, operation: InstallOperation): void {
  if (operation.pathsGeneration !== getAppPathsGeneration()) throw new Error('Plugin installation data root changed')
  if ((cancelledBefore.get(id) ?? 0) > operation.sequence) throw new Error('插件安装已被卸载操作取消')
}

/** Host supplies close/block hooks without introducing a Registry → Host import cycle. */
export function setPluginInstallLifecycleHooks(hooks: PluginInstallLifecycleHooks): void {
  lifecycleHooks = hooks
}

export async function withInstallLock<T>(id: string, action: () => Promise<T>): Promise<T> {
  const previous = installLocks.get(id)
  const task = (previous ?? Promise.resolve()).catch(() => {}).then(action)
  installLocks.set(id, task)
  try { return await task } finally { if (installLocks.get(id) === task) installLocks.delete(id) }
}

/** engines.enest 支持的范围语法：* / ^x.y.z / >=x.y.z / 精确 x.y.z（* 需独立分支） */
const ENGINE_RANGE_PATTERN = /^(\*|(\^|>=)?\d+\.\d+\.\d+)$/
/** web.login 允许的站点：只接受 https origin（主机 + 可选端口，不带路径、查询串或凭据） */
const LOGIN_ORIGIN_PATTERN = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?$/

function pushError(errors: string[], rawId: unknown, msg: string): void {
  errors.push(typeof rawId === 'string' && rawId ? `${rawId}: ${msg}` : `(unknown id): ${msg}`)
}

/**
 * 程序化完整校验 manifest。
 * 与 eNest_plugin/docs/plugin-manifest.schema.json 的差异：
 * - 此处额外校验 schema 做不到的：engines.enest 与壳子版本匹配、main 文件存在。
 * 返回全部错误列表；空数组 = 通过。
 */
export function collectManifestIssues(
  value: unknown,
  pluginDir: string,
  appVersion: string,
  source = false
): string[] {
  const errors = validateManifest(value, appVersion, source)
  const manifest = value as Partial<PluginManifest> | null
  if (manifest && typeof manifest === 'object' && !(source && manifest.development?.main) && !existsSync(join(pluginDir, PLUGIN_ENTRY))) {
    pushError(errors, manifest.id, `入口文件 ${PLUGIN_ENTRY} 不存在`)
  }
  return errors
}

function validateManifest(
  value: unknown,
  appVersion: string,
  source: boolean,
  allowEmptyScreenshots = source
): string[] {
  const errors: string[] = []
  if (!value || typeof value !== 'object') {
    return ['(unknown id): plugin.json 根节点必须是对象']
  }
  const m = value as Record<string, unknown>
  const validateManifestSchema = getManifestValidator()
  if (!validateManifestSchema(value)) {
    for (const issue of (validateManifestSchema.errors ?? []).slice(0, 50)) pushError(errors, m.id, `${issue.instancePath || 'plugin.json'} ${issue.message}`)
  }

  if (typeof m.id !== 'string' || !m.id) {
    pushError(errors, m.id, '字段 id 缺失或不是字符串（必填，反向域名）')
  } else if (!isPackageId(m.id)) {
    pushError(errors, m.id, `字段 id "${m.id}" 不是合法反向域名（形如 com.github.eNest.plugin）`)
  }

  if (typeof m.name !== 'string' || !m.name.trim()) {
    pushError(errors, m.id, '字段 name 缺失或为空（必填）')
  }

  if (!isPackageVersion(m.version)) {
    pushError(errors, m.id, `字段 version "${String(m.version)}" 不是 semver（x.y.z）`)
  }

  if (typeof m.main !== 'string' || !m.main) {
    pushError(errors, m.id, '字段 main 缺失或不是字符串（必填，HTML 入口相对路径）')
  }

  // Keep source, distribution and installation contracts aligned.
  if (typeof m.description !== 'string' || !m.description.trim()) {
    pushError(errors, m.id, '字段 description 必须为非空字符串')
  }

  for (const issue of collectPluginFeatureIssues(m.features)) pushError(errors, m.id, issue)
  for (const issue of collectPluginActivationIssues(m)) pushError(errors, m.id, issue)
  for (const issue of collectPluginTrayIssues(m)) pushError(errors, m.id, issue)
  for (const issue of collectMcpToolDeclarationIssues((m.contributes as Record<string, unknown> | undefined)?.mcpTools)) pushError(errors, m.id, issue)

  // net.allowInsecure：只影响宿主 net.fetch，页面直连仍受 session 策略约束。
  // net.loginOrigins：web.login 登录窗口允许加载的站点；格式与去重在这里校验。
  if (m.net !== undefined) {
    const netCfg = m.net as { allowInsecure?: unknown; loginOrigins?: unknown }
    if (typeof netCfg !== 'object' || netCfg === null || Array.isArray(netCfg)) {
      pushError(errors, m.id, '字段 net 若存在必须是对象 { allowInsecure?: boolean; loginOrigins?: string[] }')
    } else {
      if (netCfg.allowInsecure !== undefined && typeof netCfg.allowInsecure !== 'boolean') {
        pushError(errors, m.id, '字段 net.allowInsecure 若存在必须是 boolean')
      }
      const origins = netCfg.loginOrigins
      if (origins !== undefined) {
        if (!Array.isArray(origins) || origins.length > 16 || !origins.every(item => typeof item === 'string' && LOGIN_ORIGIN_PATTERN.test(item))) {
          pushError(errors, m.id, '字段 net.loginOrigins 必须是最多 16 个 https origin 的数组（如 https://cloud.189.cn，不含路径）')
        } else if (new Set(origins).size !== origins.length) {
          pushError(errors, m.id, '字段 net.loginOrigins 不能有重复项')
        }
      }
    }
  }

  // engines.enest：支持 * / ^x.y.z / >=x.y.z / 精确；复杂范围直接拒绝安装
  const enestRange = (m.engines as { enest?: unknown } | undefined)?.enest
  if (enestRange !== undefined) {
    if (typeof enestRange !== 'string' || !ENGINE_RANGE_PATTERN.test(enestRange.trim())) {
      pushError(
        errors,
        m.id,
        `字段 engines.enest "${String(enestRange)}" 不支持（仅允许 * / ^x.y.z / >=x.y.z / 精确 x.y.z）`
      )
    } else if (!engineSatisfies(appVersion, enestRange.trim())) {
      pushError(
        errors,
        m.id,
        `字段 engines.enest "${enestRange}" 不满足当前壳子版本 ${appVersion}`
      )
    }
  }

  if (m.main !== PLUGIN_ENTRY) pushError(errors, m.id, `main 必须为 ${PLUGIN_ENTRY}`)
  if ('logo' in m) pushError(errors, m.id, 'logo 已移除，请使用 icon')
  if (m.icon !== PLUGIN_ICON) pushError(errors, m.id, `icon 必须为 ${PLUGIN_ICON}`)
  const market = m.market as { readme?: unknown; screenshots?: unknown } | undefined
  if (market?.readme !== PLUGIN_README) pushError(errors, m.id, `market.readme 必须为 ${PLUGIN_README}`)
  if (!Array.isArray(market?.screenshots) || (!allowEmptyScreenshots && !market.screenshots.length) || market.screenshots.length > 8) {
    pushError(errors, m.id, 'market.screenshots 必须为数组，发布时需要 1–8 张截图')
  } else for (const path of market.screenshots) {
    if (!isPluginAssetPath(path) || !path.startsWith(PLUGIN_SCREENSHOTS) || !/\.(png|webp|jpe?g)$/i.test(path)) {
      pushError(errors, m.id, '截图必须位于 assets/market/screenshots，使用 PNG/WebP/JPEG')
    }
  }
  if (m.settings !== undefined) pushError(errors, m.id, 'settings HTML 入口已移除，请使用 contributes.settings 或入口内设置页面')
  if (!source && m.development !== undefined) pushError(errors, m.id, '发布包不得包含 development')
  try { normalizePluginDevUrl((m.development as { main?: unknown } | undefined)?.main) }
  catch { pushError(errors, m.id, 'development.main 必须为无凭据的 HTTP(S) URL') }
  return errors
}

/**
 * 最小 semver 范围匹配（主次版本比较即可，与 compareVersions 同粒度）。
 * 支持：* 任意 / ^x.y.z / >=x.y.z / x.y.z 精确。
 * caret 语义对齐 npm：主版本 >0 时同主版本；主版本 0 时同次版本（^0.2.z 只允许 0.2.*），
 * ^0.0.z 再收紧到补丁位。预发布后缀忽略（市场包以稳定版为主）。
 */
export function engineSatisfies(appVersion: string, range: string): boolean {
  const parse = (v: string): [number, number, number] | null => {
    const m = /^\D*(\d+)\.(\d+)\.(\d+)/.exec(v.trim())
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
  }
  const app = parse(appVersion)
  if (!app) return true // 壳子版本解析失败时不因 engines 拦截安装
  if (range === '*') return true
  const req = parse(range.replace(/^(\^|>=)/, ''))
  if (!req) return false
  const cmp = (a: [number, number, number], b: [number, number, number]): number => {
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
    return 0
  }
  if (range.startsWith('^')) {
    if (cmp(app, req) < 0) return false
    if (req[0] > 0) return app[0] === req[0]
    if (req[1] > 0) return app[0] === 0 && app[1] === req[1]
    return app[0] === 0 && app[1] === 0 && app[2] === req[2]
  }
  if (range.startsWith('>=')) {
    return cmp(app, req) >= 0
  }
  return cmp(app, req) === 0
}

interface DirectoryOptions {
  source?: boolean
  metadataOnly?: boolean
  sourceUrl?: string
  lockfiles?: DevLockfileCache
  /** 源码登记和入口校验使用同一份开发命令。 */
  onSourcePlan?: (plan: DevCommandPlan) => void
  /** 仅本地构建调试可复用去掉 development 的源码清单，允许开发期尚未拍摄截图。 */
  previewManifest?: PluginManifest
}

async function readDirectoryManifest(dir: string, previewManifest?: PluginManifest): Promise<unknown> {
  const manifestPath = join(dir, 'plugin.json')
  let raw: string
  try {
    const info = await lstat(manifestPath).catch((error: NodeJS.ErrnoException) => {
      if (previewManifest && error.code === 'ENOENT') return null
      throw error
    })
    if (!info) return previewManifest
    // 分开报错：权限不足、包格式不对、文件过大需要完全不同的排查方向。
    // 以前一律报「找不到 plugin.json」，用户去确认文件是否存在，方向就错了。
    if (!info.isFile()) throw new Error(`plugin.json 不是普通文件：${manifestPath}`)
    if (info.isSymbolicLink()) throw new Error(`plugin.json 不能是符号链接：${manifestPath}`)
    if (info.size > 256 * 1024) throw new Error(`plugin.json 超过 256KB 上限（${info.size} 字节）：${manifestPath}`)
    raw = await readFile(manifestPath, 'utf-8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    // 只有真的不存在才报 not found；权限与 I/O 错误带上 errno。
    if (code === 'ENOENT') throw new Error(`plugin.json not found in ${dir}`)
    throw new Error(`读取 plugin.json 失败（${code ?? (error as Error).message}）：${manifestPath}`)
  }
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('invalid plugin.json: not valid JSON')
  }
}

/** 从目录读取 plugin.json 并完整校验（收集全部错误后一次抛出），返回类型安全的 manifest */
export async function installFromDirectory(dir: string, options: DirectoryOptions = {}): Promise<PluginManifest> {
  let parsed = await readDirectoryManifest(dir, options.previewManifest)
  // 旧版清单里的 permissions 字段已被移除（权限改由宿主统一管理）。
  // 已安装的包要能继续用：扫盘时丢掉这个废弃字段并告警，不让整份清单校验失败。
  // 新安装的包仍然严格校验，带了就拒，避免新包继续沿用旧字段。
  if (options.metadataOnly && parsed && typeof parsed === 'object' && 'permissions' in parsed) {
    const { permissions: retired, ...current } = parsed as Record<string, unknown>
    logWarn('install', `${String((parsed as Record<string, unknown>).id)} 清单含已废弃字段 permissions，读取时已忽略；请升级插件`)
    void retired
    parsed = current
  }
  if (parsed && typeof parsed === 'object' && 'views' in parsed && parsed.views && typeof parsed.views === 'object') {
    const views = parsed.views as Record<string, unknown>
    if (Array.isArray(views.layouts) && views.layouts.includes('panel')) {
      const layouts = views.layouts.filter(layout => layout !== 'panel')
      if (!layouts.length) throw new Error('此插件仅提供已停用的 panel 布局，请升级到提供 shell 或 quick 入口的版本。')
      const { panel: _retired, ...current } = views
      parsed = { ...parsed, views: { ...current, layouts,
        ...(views.default === 'panel' ? { default: layouts.includes('shell') ? 'shell' : layouts[0] } : {}) } }
    }
  }
  const { app } = await import('electron')
  const source = options.source === true
  const errors = validateManifest(parsed, app.getVersion(), source, source || !!options.previewManifest)
  if (errors.length > 0) {
    throw new Error(`invalid plugin.json:\n  - ${errors.join('\n  - ')}`)
  }
  const manifest = parsed as PluginManifest
  const resolveFile = createPluginFileResolver(dir, source)
  let requireEntry = true
  if (source) {
    if (basename(dir) !== manifest.id.split('.').pop()) throw new Error('源码目录名必须等于 plugin.json.id 的末段')
    const plan = await readDevSourcePlan(dir, manifest, options.lockfiles)
    if (options.sourceUrl !== undefined) {
      plan.devUrl = normalizePluginDevUrl(options.sourceUrl)
      delete plan.preview
    } else if (!plan.devUrl && plan.build && !plan.preview) {
      // 只有入口确实缺失时才能自动选择编译。已有的链接或无效文件仍由资源校验拒绝。
      const entry = await lstat(join(dir, PLUGIN_ENTRY)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      if (!entry) plan.preview = 'build'
    }
    if (plan.preview && plan.devUrl) throw new Error('请在开发服务地址和 dev.preview 构建预览中选择一种入口')
    if (plan.preview && !plan.build) throw new Error('构建预览需要 build.command 或 package.json 构建脚本')
    requireEntry = !plan.devUrl && !plan.preview
    options.onSourcePlan?.(plan)
  }
  const requireFile = async (path: string): Promise<string> => {
    const file = await resolveFile(path)
    if (!file) throw new Error(`插件资源缺失或越界: ${path}`)
    return file
  }
  // 素材标准（图标结构、截图 1200×800）：发布包不合规直接拒绝安装；
  // 源码态只告警，开发中的素材不该让插件加载不了。
  const [assets] = await Promise.all([
    validateMarketAssets(manifest, requireFile),
    requireEntry ? requireFile(PLUGIN_ENTRY) : undefined,
    requireFile(manifest.market.readme),
    source ? undefined : validatePluginDistribution(dir)
  ])
  const assetIssues = assets.map(issue => `${issue.path}: ${issue.message}`)
  if (assetIssues.length) {
    if (source) for (const issue of assetIssues) logWarn('install', `${manifest.id} ${issue}`)
    else throw new Error(`invalid market assets:\n  - ${assetIssues.join('\n  - ')}`)
  }
  if (!source && manifest.backend) resolveBackendFile(dir, manifest.backend.entry)
  if (!source && !options.metadataOnly) await validatePublishedFiles(dir, manifest)
  return manifest
}

function nextJpegSegment(header: Buffer): number | undefined {
  let cursor = 2
  while (cursor + 9 <= header.length) {
    const marker = header[cursor + 1]
    if (header[cursor] !== 0xff || marker === 0xff) { cursor++; continue }
    if (marker === 0xd9 || marker === 0xda) return undefined
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { cursor += 2; continue }
    const length = header.readUInt16BE(cursor + 2)
    if (length < 2) return undefined
    cursor += 2 + length
  }
  return cursor
}

async function readMarketAssetForValidation(path: string, kind: 'icon' | 'screenshot'): Promise<Buffer> {
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.allocUnsafe(kind === 'icon' ? PLUGIN_ICON_MAX_BYTES + 1 : 4096)
    let used = 0
    let blockStart = 0
    let fileSize: number | undefined
    for (;;) {
      const position = blockStart + used
      const available = Math.min(buffer.length - used, (fileSize ?? Infinity) - position)
      if (available <= 0) return buffer.subarray(0, used)
      const { bytesRead } = await file.read(buffer, used, available, position)
      if (!bytesRead) return buffer.subarray(0, used)
      used += bytesRead
      if (used < buffer.length) continue
      if (kind === 'icon' || buffer[0] !== 0xff || buffer[1] !== 0xd8 || marketImageSize(buffer)) return buffer
      const next = nextJpegSegment(buffer)
      if (next === undefined) return buffer
      fileSize ??= (await file.stat()).size
      blockStart += next - 2
      used = 2
    }
  } finally { await file.close() }
}

/** 图标与截图的内容校验，读取的是与资源存在性检查相同的文件。 */
async function validateMarketAssets(manifest: PluginManifest, requireFile: (path: string) => Promise<string>): Promise<MarketAssetIssue[]> {
  // 清单限制为最多八张截图，只读各自的文件头，合并时仍按清单顺序报告问题。
  const [icon, ...screenshots] = await Promise.all([
    requireFile(manifest.icon).then(path => readMarketAssetForValidation(path, 'icon')),
    ...manifest.market.screenshots.map(async path => readMarketAssetForValidation(await requireFile(path), 'screenshot'))
  ])
  return [
    ...pluginIconIssues(icon.toString('utf8')).map(message => ({ path: manifest.icon, message })),
    ...screenshots.flatMap((header, index) => pluginScreenshotIssues(header, manifest.market.screenshots[index]))
  ]
}

/**
 * 统一入口：按源路径类型分发到文件夹安装或 zip 安装。
 * 支持：本地发布目录、.enestplugin / .zip（根直接包含 plugin.json）。
 */
export async function installPluginFromPath(
  sourcePath: string,
  destRoot: string,
  onProgress?: InstallProgress,
  operation = beginPluginInstall(),
  onPublished?: InstallPublished,
  /** 安装来源；本地安装传 { kind: 'local' }，市场下载传 { kind: 'market' }。 */
  source?: PluginSourceInput
): Promise<InstallResult> {
  onProgress?.(2, '检查源路径')
  if (!sourcePath || !existsSync(sourcePath)) {
    throw new Error(`路径不存在: ${sourcePath || '(空)'}`)
  }
  const st = await stat(sourcePath)
  if (st.isDirectory()) {
    logInfo('install', `folder install ← ${sourcePath}`)
    return installFromFolder(sourcePath, destRoot, onProgress, operation, onPublished, undefined, source)
  }
  const ext = extname(sourcePath).toLowerCase()
  if (ext === '.enestplugin' || ext === '.zip') {
    logInfo('install', `zip install ← ${sourcePath}`)
    return installFromZip(sourcePath, destRoot, onProgress, operation, onPublished, undefined, source)
  }
  throw new Error(`不支持的安装包类型: ${basename(sourcePath)}（需要 .zip、.enestplugin 或发布目录）`)
}

/** 从本地文件夹安装：校验 manifest 后递归复制到 destRoot/{id}/{version} */
export async function installFromFolder(
  srcDir: string,
  destRoot: string,
  onProgress?: InstallProgress,
  operation = beginPluginInstall(),
  onPublished?: InstallPublished,
  expectedIdentity?: { id: string; version?: string },
  /** 安装来源；传入时安装成功后记到 sources.json，供同步恢复时判断能否装回来。 */
  source?: PluginSourceInput
): Promise<InstallResult> {
  onProgress?.(8, '读取 plugin.json')
  const manifest = await installFromDirectory(srcDir)
  if (expectedIdentity && (manifest.id !== expectedIdentity.id ||
    expectedIdentity.version !== undefined && manifest.version !== expectedIdentity.version)) {
    throw new Error('安装包身份与预期插件不一致')
  }
  return withInstallLock(manifest.id, async () => {
    assertInstallCurrent(manifest.id, operation)
    const version = manifest.version || '0.0.0'
    const dest = join(destRoot, manifest.id, version)
    await mkdir(destRoot, { recursive: true })
    await existingOwnedDirectory(dirname(destRoot), basename(destRoot))
    const stage = await mkdtemp(join(destRoot, '.staging-'))
    const backup = join(destRoot, `.backup-${randomUUID()}`)
    let movedOld = false
    let committed = false
    let replaced = false, restorable = true
    let release: void | ((restorable: boolean) => void) = undefined
    try {
      onProgress?.(35, '准备插件文件')
      await cp(srcDir, stage, { recursive: true, force: true, dereference: false })
      // The selected directory may still be rebuilt while copying. Validate the private
      // snapshot that will actually be published, and never pair it with stale metadata.
      const stagedManifest = await installFromDirectory(stage)
      if (JSON.stringify(stagedManifest) !== JSON.stringify(manifest)) {
        throw new Error('安装期间 plugin.json 已变化，请在构建完成后重试')
      }
      const buildRevision = await writePluginBuildRevision(stage)
      assertInstallCurrent(manifest.id, operation)
      await existingOwnedDirectory(destRoot, manifest.id, version)
      // The old renderer must release files before Windows can replace an installed build.
      release = await lifecycleHooks.beforeReplace?.(manifest.id, dest, source?.kind)
      assertInstallCurrent(manifest.id, operation)
      await mkdir(join(destRoot, manifest.id), { recursive: true })
      if (await existingOwnedDirectory(destRoot, manifest.id, version)) {
        await rename(dest, backup)
        movedOld = true
      }
      try {
        await rename(stage, dest)
        replaced = true
        await lifecycleHooks.afterReplace?.(manifest.id, dest)
        assertInstallCurrent(manifest.id, operation)
        const result = { manifest, dest, buildRevision }
        onPublished?.(result)
        committed = true
        onProgress?.(90, '写入完成')
        // 记录来源：同步恢复时据此判断本机缺插件能不能装回来。
        // 写失败不影响安装本身，只留一条日志。
        if (source) {
          await recordPluginSource(manifest.id, source).catch(error => {
            logWarn('install', `record source for ${manifest.id} failed: ${error instanceof Error ? error.message : String(error)}`)
          })
        }
        logInfo('install', `installed ${manifest.id}@${version} → ${dest}`)
        return result
      } catch (error) {
        if (!committed) {
          restorable = false
          if (replaced) await rename(dest, stage)
          if (movedOld) await rename(backup, dest)
          restorable = true
        }
        throw error
      }
    } finally {
      try {
        await rm(stage, { recursive: true, force: true }).catch(() => {})
        if (committed && movedOld) {
          await rm(backup, { recursive: true, force: true }).catch((error: Error) => {
            logWarn('install', `cleanup previous build failed: ${error.message}`)
          })
        }
      } finally { if (typeof release === 'function') release(restorable) }
    }
  })
}

/**
 * 从 .enestplugin ZIP 内容安装：
 * 1. 解压到系统临时目录
 * 2. 校验根目录 plugin.json 与预期市场身份
 * 3. 复制到 destRoot/{id}/{version}
 */
export async function installFromZip(
  zipPath: string,
  destRoot: string,
  onProgress?: InstallProgress,
  operation = beginPluginInstall(),
  onPublished?: InstallPublished,
  expected?: { id: string; version: string },
  /** 安装来源；市场下载的包传 { kind: 'market' }，本地选的包传 { kind: 'local' }。 */
  source?: PluginSourceInput
): Promise<InstallResult> {
  onProgress?.(5, '解压安装包')
  const tmp = await mkdtemp(join(tmpdir(), 'enest-plugin-'))
  try {
    await extractPluginArchive(zipPath, tmp)
    onProgress?.(40, '定位 plugin.json')
    const pluginRoot = await findPluginRoot(tmp)
    if (expected) {
      const manifest = await installFromDirectory(pluginRoot, { metadataOnly: true })
      if (manifest.id !== expected.id || manifest.version !== expected.version) throw new Error('安装包身份与市场版本不一致')
    }
    return await installFromFolder(pluginRoot, destRoot, (percent, step) => {
      onProgress?.(40 + Math.round(percent * 0.55), step)
    }, operation, onPublished, expected, source)
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {
      logWarn('install', `cleanup temp failed: ${tmp}`)
    })
  }
}

/** Archives have one unambiguous root; wrapping folders are not a package format. */
async function findPluginRoot(dir: string): Promise<string> {
  if (!existsSync(join(dir, 'plugin.json'))) throw new Error('安装包根目录必须包含 plugin.json，不支持外层目录')
  return dir
}

async function validatePublishedFiles(root: string, manifest: PluginManifest): Promise<void> {
  const htmlEntries = new Set(['index.html', ...(manifest.background ? [manifest.background.entry] : []), ...(manifest.contributes?.homePages ?? []).map(home => home.entry),
    ...(manifest.contributes?.themePacks ?? []).flatMap(pack => {
      const { quick, chrome, settingsPage } = pack as import('@shared/types/appearance').ThemePackV2
      return [...(quick ? [quick.entry] : []), ...(settingsPage ? [settingsPage.entry] : []), ...(['classic', 'rail', 'dock'] as const).flatMap(part => chrome?.[part] ? [chrome[part]!.entry] : [])]
    })])
  for (const entry of htmlEntries) {
    if (!isPluginAssetPath(entry) || !/\.html$/.test(entry) || /(?:^|\/)(?:backend|runtime|node_modules|src|tests?)(?:\/|$)/.test(entry)) throw new Error('非法主题页面入口')
    const info = await lstat(join(root, entry))
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('主题页面入口不存在')
  }
  async function visit(dir: string, prefix = ''): Promise<void> {
    for (const name of await readdir(dir)) {
      const rel = prefix + name
      const info = await lstat(join(dir, name))
      if (info.isSymbolicLink()) throw new Error(`插件包不允许符号链接: ${rel}`)
      if (!prefix && name === '.enest-build.json' && info.isFile()) continue // host-owned revision metadata
      const declaredHtml = htmlEntries.has(rel) || (info.isDirectory() && [...htmlEntries].some(entry => entry.startsWith(`${rel}/`)))
      if (!declaredHtml && !rel.startsWith('assets/') && rel !== 'assets' && rel !== 'plugin.json'
        && !(manifest.backend && (rel === 'backend' || rel.startsWith('backend/')))
        && !(manifest.backend && (rel === 'runtime' || rel.startsWith('runtime/')))) {
        throw new Error(`非标准发布内容: ${rel}`)
      }
      const runtime = !!manifest.backend && (rel === 'runtime' || rel.startsWith('runtime/'))
      const backend = !!manifest.backend && (rel === 'backend' || rel.startsWith('backend/'))
      if (!runtime && (!(backend ? isPluginBackendPath(rel) : isPluginAssetPath(rel)) || (!backend && /(?:^|\/)(?:node_modules|tests?|src)(?:\/|$)/.test(rel)) || /\.(?:map|tsx?|vue)$/i.test(rel))) {
        throw new Error(`发布包包含源码或私有文件: ${rel}`)
      }
      if (info.isDirectory()) await visit(join(dir, name), rel + '/')
      else if (!info.isFile()) throw new Error(`插件包包含非普通文件: ${rel}`)
    }
  }
  await visit(root)
}
