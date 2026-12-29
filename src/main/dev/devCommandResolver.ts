/**
 * devCommandResolver — 插件本地开发命令解析。
 * 工程使用 package.json 时按 enest 段、scripts 和锁文件解析。独立工具可只提供
 * enest.dev.json，它仅对用户登记的本地源码生效。静态网页两种配置都能省略。
 */
import { existsSync, readFileSync } from 'node:fs'
import { access, lstat, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { normalizePluginDevUrl } from '@shared/plugin/contract'
import type { DevCommandPlan, DevCommandSpec, DevPackageManager, DevPluginKind, EnestCommandConfig, EnestDevCommandConfig, EnestPackageConfig } from '@shared/types/plugin/development'
import type { PluginManifest } from '@shared/types/plugin/manifest'

const MANAGERS: readonly DevPackageManager[] = ['npm', 'yarn', 'pnpm', 'bun']
/** script 型缺省回退顺序：dev 服务与构建各自约定 */
const DEV_SCRIPT_FALLBACKS = ['dev', 'start'] as const
const BUILD_SCRIPT_FALLBACKS = ['build', 'pack'] as const
/** workspace 根持锁时向上查找锁文件的层级 */
const LOCKFILE_UP_LEVELS = 4
const LOCKFILE_MANAGERS: ReadonlyArray<readonly [string, DevPackageManager]> = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lockb', 'bun'],
  ['bun.lock', 'bun'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
]

interface PackageJsonLike {
  scripts?: Record<string, unknown>
  dependencies?: Record<string, unknown>
  devDependencies?: Record<string, unknown>
  enest?: unknown
}

/** 无 package.json（纯静态插件）或内容损坏一律视为未声明，不抛错。 */
function readPackageJson(sourcePath: string): PackageJsonLike | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(sourcePath, 'package.json'), 'utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    return parsed as PackageJsonLike
  } catch {
    return null
  }
}

function readEnv(value: unknown): Record<string, string> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const env: Record<string, string> = {}
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw === 'string') env[key] = raw
  }
  return Object.keys(env).length ? env : undefined
}

function readPortArgs(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const args = value.filter((arg): arg is string => typeof arg === 'string' && arg.length > 0)
  return args.length ? args : undefined
}

/** 形状不对的字段静默忽略，绝不让畸形 enest 段阻断加载。 */
function readCommandSection(value: unknown): EnestCommandConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const section = value as Record<string, unknown>
  const result: EnestCommandConfig = {}
  if (typeof section.command === 'string' && section.command.trim()) result.command = section.command.trim()
  const manager = MANAGERS.find(candidate => candidate === section.manager)
  if (manager) result.manager = manager
  if (typeof section.script === 'string' && section.script.trim()) result.script = section.script.trim()
  const portArgs = readPortArgs(section.portArgs)
  if (portArgs) result.portArgs = portArgs
  const env = readEnv(section.env)
  if (env) result.env = env
  return result
}

function readDevSection(value: unknown): EnestDevCommandConfig {
  const base: EnestDevCommandConfig = readCommandSection(value)
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    if ('url' in value && typeof value.url === 'string') base.url = value.url
    if ('preview' in value && value.preview === 'build') base.preview = value.preview
  }
  return base
}

function readEnestConfig(pkg: PackageJsonLike): EnestPackageConfig {
  if (typeof pkg.enest !== 'object' || pkg.enest === null || Array.isArray(pkg.enest)) return {}
  const raw = pkg.enest as Record<string, unknown>
  const config: EnestPackageConfig = {}
  if (raw.dev !== undefined) config.dev = readDevSection(raw.dev)
  if (raw.build !== undefined) config.build = readCommandSection(raw.build)
  if (raw.backend !== undefined) config.backend = readCommandSection(raw.backend)
  if (typeof raw.output === 'string' && raw.output.trim()) config.output = raw.output.trim()
  return config
}

/** 依赖检查、安装目录和命令解析使用同一条路径，Windows 盘符和共享目录按系统规则截断。 */
export function* workspaceDirectories(sourcePath: string): Generator<string> {
  let current = sourcePath
  for (let level = 0; level <= LOCKFILE_UP_LEVELS; level++) {
    yield current
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
}

/** 直接按目录解析命令时使用。批量登记通过 detectDevWorkspace 异步复用锁文件读取。 */
export function detectPackageManager(sourcePath: string): DevPackageManager {
  for (const directory of workspaceDirectories(sourcePath)) {
    for (const [lockfile, manager] of LOCKFILE_MANAGERS) {
      if (existsSync(join(directory, lockfile))) return manager
    }
  }
  return 'npm'
}

/** 只在本次启动恢复期间共享父目录的锁文件检查，手动加载和热更新始终重新读取。 */
export type DevLockfileCache = Map<string, Promise<DevPackageManager | undefined>>

async function readLockfileManager(directory: string): Promise<DevPackageManager | undefined> {
  const managers = await Promise.all(LOCKFILE_MANAGERS.map(([file, manager]) =>
    access(join(directory, file)).then(() => manager, () => undefined)
  ))
  return managers.find(manager => manager !== undefined)
}

export async function detectDevWorkspace(sourcePath: string, cache?: DevLockfileCache) {
  for (const directory of workspaceDirectories(sourcePath)) {
    const pending = cache?.get(directory) ?? readLockfileManager(directory)
    cache?.set(directory, pending)
    const manager = await pending
    if (manager) return { root: directory, manager }
  }
  return { root: sourcePath, manager: 'npm' as const }
}

function hasScript(pkg: PackageJsonLike | null, name: string): boolean {
  return typeof pkg?.scripts?.[name] === 'string'
}

/** 依赖表里的开发框架指纹：命中即对应工具链；顺序即优先级。 */
const FRAMEWORK_DEPS: ReadonlyArray<readonly [DevPluginKind, readonly string[]]> = [
  ['vite', ['vite', '@vitejs/plugin-vue', '@vitejs/plugin-react', 'vitest']],
  ['next', ['next']],
  ['nuxt', ['nuxt', 'nuxt3']],
  ['webpack', ['webpack', 'webpack-cli', 'vue-cli-service', '@angular/cli', 'react-scripts', 'craco']],
]

/**
 * 自动识别开发框架：先读 dependencies/devDependencies 的框架指纹，再看启动命令字符串
 * 里的可执行名（vite/next/nuxt/webpack 及 vue-cli/umi 等经管理脚本调用的工具链）。
 * 有启动/构建命令但不认识时归 'custom'（自定义命令）。本函数不判断是否静态——调用方
 * 在没有可用服务（无 devUrl / 走源码静态预览）时自行落 'static'。
 */
export function detectDevFramework(pkg: PackageJsonLike | null, start?: DevCommandSpec, build?: DevCommandSpec): DevPluginKind {
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies }
  for (const [kind, names] of FRAMEWORK_DEPS) {
    if (names.some(name => name in deps)) return kind
  }
  const text = [start, build].map(spec => spec?.scriptSource ?? spec?.command).join(' ').toLowerCase()
  if (/\b(vite)\b/.test(text)) return 'vite'
  if (/\bnext\b/.test(text)) return 'next'
  if (/\bnuxt\b/.test(text)) return 'nuxt'
  if (/\b(webpack|vue-cli-service|react-scripts|craco|angular|umi)\b/.test(text)) return 'webpack'
  return 'custom'
}

/** 直接命令优先，其余使用显式脚本名或 scripts 中实际存在的约定脚本。 */
function resolveCommand(
  section: EnestCommandConfig | undefined,
  pkg: PackageJsonLike | null,
  detected: DevPackageManager,
  fallbacks: readonly string[]
): DevCommandSpec | undefined {
  if (section?.command) return { kind: 'raw', command: section.command, env: section.env, label: section.command }
  const manager = section?.manager ?? detected
  const script = section?.script ?? fallbacks.find(name => hasScript(pkg, name))
  if (!script) return undefined
  const body = pkg?.scripts?.[script]
  return {
    kind: 'script', command: script, manager, portArgs: section?.portArgs, env: section?.env,
    scriptSource: typeof body === 'string' ? body : undefined, label: `${manager} run ${script}`
  }
}

/**
 * 解析插件的本地开发计划。devUrl 优先级：package.json enest.dev.url > plugin.json development.main。
 * manifest 仅用于 URL 回落，可省略（如仅执行构建时）。
 */
export function resolveDevCommandPlan(
  sourcePath: string, manifest?: Pick<PluginManifest, 'development'>, pkg: PackageJsonLike | null = readPackageJson(sourcePath),
  detected: DevPackageManager = detectPackageManager(sourcePath)
): DevCommandPlan {
  const enest = readEnestConfig(pkg ?? {})
  const devUrl = normalizePluginDevUrl(enest.dev?.url ?? manifest?.development?.main)
  const start = resolveCommand(enest.dev, pkg, detected, DEV_SCRIPT_FALLBACKS)
  const build = resolveCommand(enest.build, pkg, detected, BUILD_SCRIPT_FALLBACKS)
  // 只重建后端的命令是可选的：没有声明就不给，由调用方回退到 build
  const backend = enest.backend ? resolveCommand(enest.backend, pkg, detected, []) : undefined
  return {
    ...(devUrl !== undefined ? { devUrl } : {}),
    ...(enest.dev?.preview ? { preview: enest.dev.preview } : {}),
    ...(start ? { start } : {}),
    ...(build ? { build } : {}),
    ...(backend ? { backend } : {}),
    framework: detectDevFramework(pkg, start, build),
    output: enest.output ?? 'dist',
  }
}

/** 仓库安装与本地调试共用相对于插件根的目录约束，逐级核对链接时使用同一组路径段。 */
export function devOutputParts(relative: string): string[] {
  const parts = relative.split(/[\\/]/).filter(part => part && part !== '.')
  if (!parts.length || /^[\\/]/.test(relative) || /[:\0]/.test(relative) || parts.includes('..')) {
    throw new Error('output 必须指向插件目录内的产物子目录')
  }
  return parts
}

/** 只有配置确实缺失时才能改用其他入口。链接、读取失败和错误的文件格式都直接报错。 */
async function readProjectFile(sourcePath: string, name: string): Promise<Record<string, unknown> | null> {
  const file = join(sourcePath, name)
  const info = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!info) return null
  if (!info.isFile()) throw new Error(`源码 ${name} 必须是普通文件，不能是目录或符号链接`)
  const raw = await readFile(file, 'utf8')
  let value: unknown
  try { value = JSON.parse(raw) }
  catch { throw new Error(`请检查 ${name} 的 JSON 格式`) }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} 根节点必须是对象`)
  return value as Record<string, unknown>
}

/** 独立工具只接受直接命令，避免拼错字段后误走包管理器，或悄悄预览旧页面。 */
function standaloneConfig(config: Record<string, unknown>): PackageJsonLike {
  const allowed = ['dev', 'build', 'backend', 'output']
  for (const key of Object.keys(config)) {
    if (!allowed.includes(key)) throw new Error(`enest.dev.json 不支持字段 ${key}，请直接填写 dev、build、backend 或 output`)
  }
  if (config.output !== undefined && (typeof config.output !== 'string' || !config.output.trim())) {
    throw new Error('请在 enest.dev.json 的 output 填写产物子目录')
  }
  for (const key of ['dev', 'build', 'backend']) {
    const section = config[key]
    if (section === undefined) continue
    const fields = key === 'dev' ? ['url', 'preview', 'command', 'env'] : ['command', 'env']
    if (!section || typeof section !== 'object' || Array.isArray(section) || Object.keys(section).some(field => !fields.includes(field))) {
      throw new Error(`enest.dev.json 的 ${key} 只支持 ${fields.join('、')}，包管理器脚本请在 package.json 中配置`)
    }
    const { command, env, preview, url } = section as Record<string, unknown>
    if ((key !== 'dev' || command !== undefined) && (typeof command !== 'string' || !command.trim())) {
      throw new Error(`请在 enest.dev.json 的 ${key}.command 中填写可执行的命令`)
    }
    if (env !== undefined && (!env || typeof env !== 'object' || Array.isArray(env) || Object.values(env).some(value => typeof value !== 'string'))) {
      throw new Error(`enest.dev.json 的 ${key}.env 必须是字符串键值对`)
    }
    if (preview !== undefined && preview !== 'build') throw new Error('enest.dev.json 的 dev.preview 仅支持 build')
    if (url !== undefined) normalizePluginDevUrl(url)
  }
  return { enest: config }
}

/** 只读解析用户选中的源码，仓库安装和正式运行不会加载本机命令文件。 */
export async function readDevSourcePlan(sourcePath: string, manifest: PluginManifest, cache?: DevLockfileCache): Promise<DevCommandPlan> {
  const pkg = await readProjectFile(sourcePath, 'package.json')
  if (pkg) {
    if (pkg.name !== manifest.id.split('.').pop() || pkg.version !== manifest.version || pkg.type !== 'module') {
      throw new Error('package.json name（id 末段）/version/type 必须与插件工程契约一致')
    }
    const workspace = await detectDevWorkspace(sourcePath, cache)
    return resolveDevCommandPlan(sourcePath, manifest, pkg, workspace.manager)
  }
  const local = await readProjectFile(sourcePath, 'enest.dev.json')
  const plan = resolveDevCommandPlan(sourcePath, manifest, local ? standaloneConfig(local) : null, 'npm')
  if (plan.start && !plan.devUrl) throw new Error('请在 enest.dev.json 的 dev.url 或 plugin.json 的 development.main 填写开发服务地址')
  return plan
}
