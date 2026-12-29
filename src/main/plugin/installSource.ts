/**
 * installSource — 解析安装入口提交的来源，并把「GitHub 仓库」这种源码来源编排成可安装目录。
 *
 * 信任边界：入口只提交来源种类与来源字符串，路径字符串不充当授权。
 *  - 本地文件夹 / 安装包：路径必须来自宿主打开的系统选择器（选中目标即授权）。
 *  - 仓库：内容只能来自宿主自己 git clone 到的系统临时目录，克隆、安装依赖与构建都在该目录内进行。
 * 构建完成后目录交给 installFromFolder，与拖入安装包走同一个安装器，这里不复制安装逻辑。
 *
 * 失效条件：任务被取消、数据根变化或应用退出都会触发 signal；每一步开始前与每个子进程退出后复核，
 * 复核不通过即抛错，不会把半成品交给安装器。临时目录在 finally 中无条件清理。
 */
import { cp, lstat, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { buildSpawnCandidates } from '@main/dev/devSpawn'
import { detectDevWorkspace, devOutputParts, resolveDevCommandPlan } from '@main/dev/devCommandResolver'
import { logWarn } from '@main/logs/logService'
import { existingOwnedDirectory } from '@main/paths/ownedDirectory'
import { resolveLocalUserPath } from '@main/paths/userPath'
import { killTree, pipeOutput, spawnCommand, type SpawnCandidate } from '@main/process/ownedSpawn'
import { resolveEffectiveProxyUrl } from '@main/proxy/proxyService'
import { installFromFolder, type InstallOperation, type InstallProgress, type InstallPublished, type InstallResult } from './PluginInstaller'

export type InstallSourceKind = 'repository' | 'folder' | 'package' | 'auto'

export type InstallSource =
  | { kind: 'repository'; url: string; ref?: string; subdirectory?: string; label: string }
  | { kind: 'folder'; path: string }
  | { kind: 'package'; path: string }

/** 首页提交的来源字符串长度上限；远超正常地址或路径的长度即可判为滥用。 */
const MAX_SOURCE_LENGTH = 4096
const MAX_URL_LENGTH = 2048
const MAX_REF_LENGTH = 256
const MAX_SUBDIRECTORY_LENGTH = 512
const CLONE_TIMEOUT_MS = 3 * 60_000
const INSTALL_TIMEOUT_MS = 15 * 60_000
const BUILD_TIMEOUT_MS = 10 * 60_000
/**
 * ref 允许 GitHub 分支、标签与提交哈希的常见字符集。禁止空白、控制字符、反斜杠与 `..`，
 * 也禁止以 `-` 开头：ref 会作为独立参数传给 git，不能让它被解析成选项。
 */
const REF_PATTERN = /^(?!.*\.\.(?:\/|$))[A-Za-z0-9][A-Za-z0-9._/+@-]*$/
/** 子目录只接受以 `/` 分隔的相对路径段，逐段校验，拒绝空段与隐藏段。 */
const SUBDIRECTORY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/
const REPOSITORY_NAME_PATTERN = /^[A-Za-z0-9._-]+$/

export interface RepositoryInstallReport {
  /** 进度回调；阶段文字由本模块给出，调用方只负责转发。 */
  progress: InstallProgress
  /** 追加一行输出；换行已拆开，单行长度由调用方裁剪。 */
  log: (level: 'info' | 'warn', line: string) => void
  /** signal 触发后不再启动新的子进程，正在运行的子进程被整树终止。 */
  signal: AbortSignal
  operation: InstallOperation
  onPublished?: InstallPublished
}

/**
 * 解析入口提交的来源。本地来源省略 source 时返回 null，表示由调用方打开系统选择器。
 * 本地路径只做字面解析，不检查存在性——存在性与类型由安装器在真正安装时判断。
 */
export function parseInstallSource(kind: InstallSourceKind, source: string | undefined): InstallSource | null {
  if (source !== undefined && (typeof source !== 'string' || source.length > MAX_SOURCE_LENGTH)) throw new Error('来源字符串过长')
  if (kind === 'folder' || kind === 'package') return source ? { kind, path: localPath(source) } : null
  const input = (source ?? '').trim()
  if (!input) throw new Error(kind === 'repository' ? '请输入仓库地址' : '请输入仓库地址或本地路径')
  if (kind === 'repository' || /^https?:\/\//i.test(input)) return repository(input)
  return { kind: /\.(?:zip|enestplugin)$/i.test(input) ? 'package' : 'folder', path: localPath(input) }
}

function localPath(input: string): string {
  return resolveLocalUserPath(input, { baseDir: process.cwd() })
}

/** 把 `https://github.com/<用户名>/<仓库>#<ref>:<子目录>` 拆成克隆地址、ref 与子目录。 */
function repository(input: string): Extract<InstallSource, { kind: 'repository' }> {
  if (input.length > MAX_URL_LENGTH) throw new Error('仓库地址过长')
  let url: URL
  try { url = new URL(input) } catch { throw new Error('仓库地址格式不正确') }
  // 按 URL 的字段比较，不按字符串前缀：`github.com.evil.example` 这类主机不能蒙混过去。
  if (url.protocol !== 'https:' || url.host !== 'github.com') throw new Error('只支持 https://github.com/<用户名>/<仓库> 形式的地址')
  if (url.username || url.password || url.port || url.search) throw new Error('仓库地址不能包含用户名、密码、端口或查询参数')
  const segments = url.pathname.slice(1).split('/').filter(Boolean)
  if (segments.length !== 2) throw new Error('只支持 https://github.com/<用户名>/<仓库> 形式的地址')
  const [owner, rawName] = segments
  if (!OWNER_PATTERN.test(owner) || !REPOSITORY_NAME_PATTERN.test(rawName)) throw new Error('仓库地址格式不正确')
  const name = rawName.replace(/\.git$/i, '')
  if (!name) throw new Error('仓库地址格式不正确')
  const fragment = url.hash.slice(1)
  const separator = fragment.indexOf(':')
  const ref = separator < 0 ? fragment || undefined : fragment.slice(0, separator) || undefined
  const subdirectory = separator < 0 ? undefined : fragment.slice(separator + 1)
  if (ref !== undefined && (ref.length > MAX_REF_LENGTH || !REF_PATTERN.test(ref))) throw new Error('分支、标签或提交格式不正确')
  if (subdirectory !== undefined && (subdirectory.length > MAX_SUBDIRECTORY_LENGTH || !SUBDIRECTORY_PATTERN.test(subdirectory))) {
    throw new Error('子目录格式不正确')
  }
  return { kind: 'repository', url: `https://github.com/${owner}/${name}`, ref, subdirectory, label: `${owner}/${name}` }
}

function childEnv(buildEnv?: Record<string, string>): NodeJS.ProcessEnv {
  const proxy = resolveEffectiveProxyUrl()
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    // 克隆公开仓库不需要凭据；禁止 git 弹出终端提示，否则无凭据的私有仓库会挂住任务。
    GIT_TERMINAL_PROMPT: '0',
    ...(proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy } : {})
  }
  // 构建参数只用于当前命令。代理由宿主配置，仓库安装始终构建完整发布包。
  for (const [name, value] of Object.entries(buildEnv ?? {})) {
    if (!/^(?:GIT_TERMINAL_PROMPT|(?:HTTPS?|ALL|NO)_PROXY)$/i.test(name)) env[name] = value
  }
  for (const name of Object.keys(env)) {
    if (name.toUpperCase() === 'ENEST_DEV_BACKEND') delete env[name]
  }
  return env
}

/** 运行一个子进程到退出；启动失败、非零退出、超时与取消都抛错，调用方据此中止后续步骤。 */
async function runStep(
  cwd: string, candidates: SpawnCandidate[], label: string, timeoutMs: number,
  report: RepositoryInstallReport, buildEnv?: Record<string, string>
): Promise<void> {
  const { signal } = report
  if (signal.aborted) throw new Error('安装已取消')
  let closed: Promise<number | null> | undefined
  const child = await spawnCommand(cwd, candidates, childEnv(buildEnv), warning => report.log('warn', warning), {
    signal,
    // 创建期间也可能取消，等进程关闭后才允许清理克隆目录。
    onChild: started => {
      const abort = () => killTree(started)
      signal.addEventListener('abort', abort, { once: true })
      closed = new Promise(resolve => started.once('close', () => {
        signal.removeEventListener('abort', abort)
        resolve(started.exitCode)
      }))
    }
  })
  if (child) pipeOutput(child, report.log)
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    if (child) killTree(child)
  }, timeoutMs)
  timer.unref?.()
  try {
    const code = await closed
    if (signal.aborted) throw new Error('安装已取消')
    if (!child) throw new Error(`无法启动 ${label}（未安装或不在 PATH）`)
    // 超时后进程被终止，退出码不足以说明原因，这里按超时报错而不是笼统的「失败」。
    if (timedOut) throw new Error(`${label}超时`)
    if (code !== 0) throw new Error(`${label}失败（退出码 ${code ?? 'unknown'}）`)
  } finally {
    clearTimeout(timer)
  }
}

/** 配置和入口必须是普通文件。仅文件缺失可回退，符号链接也不能作为构建声明。 */
async function hasRepositoryFile(directory: string, name: string): Promise<boolean> {
  const info = await lstat(join(directory, name)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!info) return false
  if (!info.isFile()) throw new Error(`${name} 必须是普通文件，不能是目录或符号链接`)
  return true
}

/** 从临时目录逐级核对仓库根和插件子目录，防止中间目录被替换成链接。 */
async function pluginRoot(workdir: string, subdirectory: string | undefined): Promise<string> {
  if (subdirectory !== undefined && !SUBDIRECTORY_PATTERN.test(subdirectory)) throw new Error('子目录格式不正确')
  const root = await existingOwnedDirectory(dirname(workdir), basename(workdir), ...(subdirectory?.split('/') ?? []))
  if (!root) throw new Error(subdirectory ? '指定的子目录不存在' : '仓库根目录不存在')
  if (!await hasRepositoryFile(root, 'plugin.json')) throw new Error(subdirectory ? '指定的子目录中没有 plugin.json' : '仓库根目录中没有 plugin.json')
  return root
}

/** 脚本与依赖安装共用同一个包管理器。自定义命令自行准备所需的工具和依赖。 */
async function compileRepository(
  root: string, report: RepositoryInstallReport, workdir: string, subdirectory?: string
): Promise<string> {
  const [pkg, workspace] = await Promise.all([readFile(join(root, 'package.json'), 'utf8'), detectDevWorkspace(root)])
  const { build, output: relative } = resolveDevCommandPlan(root, undefined, JSON.parse(pkg), workspace.manager)
  if (!build) throw new Error('请在 package.json 中声明 enest.build.command、构建脚本或 scripts.build / scripts.pack')
  const parts = devOutputParts(relative)
  if (build.kind === 'script') {
    const command = `${build.manager ?? workspace.manager} install`
    report.progress(25, '安装依赖')
    report.log('info', command)
    await runStep(root, buildSpawnCandidates({ kind: 'raw', command, label: command }, []), command, INSTALL_TIMEOUT_MS, report)
    await pluginRoot(workdir, subdirectory)
    if (!await hasRepositoryFile(root, 'package.json')) throw new Error('安装依赖后缺少 package.json')
  }
  // 构建前拒绝仓库中已有的链接，构建后再核对一次，补写清单只能落在本次克隆目录内。
  await existingOwnedDirectory(root, ...parts)
  if (report.signal.aborted) throw new Error('安装已取消')
  report.progress(65, '构建插件')
  report.log('info', build.label)
  await runStep(root, buildSpawnCandidates(build, []), '构建', BUILD_TIMEOUT_MS, report, build.env)
  await pluginRoot(workdir, subdirectory)
  const output = await existingOwnedDirectory(root, ...parts)
  if (!output) throw new Error(`构建已结束，但没有生成产物目录 ${relative}`)
  if (!await hasRepositoryFile(output, 'index.html')) throw new Error(`构建产物缺少 index.html（${relative}）`)
  await ensurePublishedManifest(root, output)
  return output
}

/**
 * 产物目录缺少发布清单时，从源码根补写一份去掉 development 的清单。
 * 独立工程按官方指南用 `vite build` 构建时不会产出 plugin.json，宿主安装器却要求包根必须有它。
 * 构建脚本自己写了清单时不覆盖。
 */
async function ensurePublishedManifest(sourceRoot: string, output: string): Promise<void> {
  const target = join(output, 'plugin.json')
  if (await hasRepositoryFile(output, 'plugin.json')) return
  const manifest = JSON.parse(await readFile(join(sourceRoot, 'plugin.json'), 'utf8')) as Record<string, unknown>
  delete manifest.development
  await writeFile(target, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
}

/**
 * 纯静态仓库没有构建步骤，仓库根就是插件目录；但克隆目录里还有 .git 与其它非发布内容，
 * 安装器会按发布包契约拒绝它们。这里把仓库自带的文件原样复制到一个干净目录作为安装源。
 */
async function staticInstallable(root: string, report: RepositoryInstallReport): Promise<string> {
  const target = await mkdtemp(join(tmpdir(), 'enest-git-static-'))
  try {
    await cp(root, target, { recursive: true, dereference: false,
      filter: source => !['.git', 'node_modules'].includes(basename(source)) })
    // 复制之后再判断清单：源目录有清单不代表复制成功，缺失时由安装器给出统一报错。
    if (!await hasRepositoryFile(target, 'plugin.json')) throw new Error('仓库根目录中没有 plugin.json')
    return target
  } catch (error) {
    await rm(target, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

/** 本模块创建的临时目录都用这个前缀；清理遗留时只认它，不碰系统临时目录里的其它内容。 */
const TEMP_PREFIX = 'enest-git-'
/** 正在使用的临时目录：启动清理要跳过它们，避免删掉进行中的任务。 */
const activeTempDirs = new Set<string>()

/**
 * 清理上一次运行遗留的克隆目录。进程被强制结束或崩溃时 finally 来不及执行，
 * 含依赖与产物的目录会一直留在系统临时目录里。只在本模块首次被使用时清理一次。
 */
let sweptLeftovers = false
async function sweepLeftoverTempDirs(): Promise<void> {
  if (sweptLeftovers) return
  sweptLeftovers = true
  const entries = await readdir(tmpdir()).catch(() => [] as string[])
  for (const name of entries) {
    if (!name.startsWith(TEMP_PREFIX)) continue
    const directory = join(tmpdir(), name)
    if (activeTempDirs.has(directory)) continue
    await rm(directory, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }).catch(() => undefined)
  }
}

/** 从 GitHub 仓库安装：克隆 → 安装依赖 → 构建 → 交给安装器。克隆目录只在本次任务内有效。 */
export async function runRepositoryInstall(
  source: Extract<InstallSource, { kind: 'repository' }>,
  destRoot: string,
  report: RepositoryInstallReport
): Promise<InstallResult> {
  await sweepLeftoverTempDirs()
  const workdir = await mkdtemp(join(tmpdir(), TEMP_PREFIX))
  activeTempDirs.add(workdir)
  // 纯静态仓库的干净副本在克隆目录之外，需要单独清理。
  let staticCopy: string | undefined
  try {
    report.progress(2, '拉取仓库')
    // 关掉 git 自带的进度条：它按回车刷新同一行，进不了日志，只会把输出刷满。
    // 克隆是否在推进由这里的首尾两行与耗时来说明。
    report.log('info', `git clone --depth 1 ${source.url}`)
    const startedAt = Date.now()
    await runStep(tmpdir(), [{ command: 'git', args: ['clone', '--quiet', '--no-progress', '--depth', '1', '--single-branch',
      ...(source.ref ? ['--branch', source.ref] : []), '--', source.url, workdir] }], 'git', CLONE_TIMEOUT_MS, report)
    report.log('info', `克隆完成，用时 ${((Date.now() - startedAt) / 1000).toFixed(1)} 秒`)
    const root = await pluginRoot(workdir, source.subdirectory)
    const buildable = await hasRepositoryFile(root, 'package.json')
    report.log('info', buildable ? `插件目录 ${source.label}${source.subdirectory ? `/${source.subdirectory}` : ''}` : '仓库没有 package.json，按纯静态插件安装')
    const output = buildable ? await compileRepository(root, report, workdir, source.subdirectory) : await staticInstallable(root, report)
    if (!buildable) staticCopy = output
    if (report.signal.aborted) throw new Error('安装已取消')
    report.progress(85, '安装插件')
    return await installFromFolder(output, destRoot, (percent, step) => {
      report.progress(85 + Math.round(percent * 0.15), step)
    }, report.operation, report.onPublished, undefined,
    // 记住仓库地址（含 ref 与子目录）：同步恢复时本机若没装这个插件，可以照这个地址重装。
    { kind: 'repository', url: source.url, ...(source.ref ? { ref: source.ref } : {}), ...(source.subdirectory ? { subdirectory: source.subdirectory } : {}) })
  } finally {
    // 克隆目录含依赖与产物，可能很大；清理失败只记录，不影响已完成的安装。
    for (const directory of [workdir, staticCopy]) {
      if (!directory) continue
      activeTempDirs.delete(directory)
      await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(error => {
        logWarn('install', `cleanup install directory failed: ${directory}: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
  }
}
