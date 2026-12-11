/**
 * macUpdateInstaller — macOS 上不经过 Squirrel 的自更新实现。
 *
 * 为什么需要它：没有 Apple 开发者证书时只能打 ad-hoc 签名，而系统更新器
 * （Squirrel.Mac）在替换应用前会校验新包签名，ad-hoc 没有可信证书链必然失败，
 * 报「Code signature ... did not pass validation」。这个校验在 Squirrel 内部
 * 没有开关。Tauri 那类方案之所以能用，是因为它自己下载、自己解压、自己替换
 * 应用包，从不调用 Apple 的签名校验。
 *
 * 这里照同样的思路：下载官方 zip → 校验 sha512 → 用 ditto 解压到同分区的临时
 * 目录 → 旧包改名备份 → 新包就位 → 清理备份。任何一步失败都回滚并如实报错。
 * 完整性靠 GitHub Release 里的 latest-mac.yml 提供的 sha512（与更新器同源）。
 *
 * 用户操作只有一次：点「立即更新」。之后下载、替换、重启都由这里完成。
 */
import { app, shell } from 'electron'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { access, chmod, mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { logError, logInfo, logWarn } from '@main/logs/logService'

const run = promisify(execFile)

/** GitHub Release 里与更新器同源的清单；zip 的 sha512 以此为准。 */
export const MAC_MANIFEST_URL = 'https://github.com/hyqf98/eNest/releases/latest/download/latest-mac.yml'

/**
 * 清单与更新包的镜像前缀，与插件市场用同一批（实测国内直连可用）。
 * 只镜像 GitHub 地址；下载到的内容仍按清单里的 sha512 校验，镜像被篡改会导致校验失败。
 */
const MANIFEST_MIRRORS = ['https://gh-proxy.com/', 'https://ghproxy.net/']

export interface MacUpdateFile { url: string; sha512: string; size: number }
export interface MacManifest { version: string; files: MacUpdateFile[] }

/**
 * 解析 latest-mac.yml 的极小子集：只取 version 与 files 里的 url/sha512/size。
 *
 * `url` 在 electron-builder 生成的清单里是**相对文件名**（`eNest-0.0.4-mac-arm64.zip`），
 * 直接 fetch 会报 `Failed to parse URL`。这里用清单所在的 release 目录补成绝对地址；
 * 清单里本来就是绝对地址时原样保留。镜像前缀是「前缀 + 完整 URL」的形式，不能当 base，
 * 所以 base 固定取官方清单地址的目录部分。
 */
export function parseMacManifest(source: string, baseUrl: string = MAC_MANIFEST_URL): MacManifest {
  const version = /^version:\s*(\S+)\s*$/m.exec(source)?.[1]
  if (!version) throw new Error('更新清单缺少 version')
  const base = new URL('.', baseUrl).href
  const absolute = (value: string): string => {
    try { return new URL(value).href } catch { /* 相对路径，按 release 目录补全 */ }
    return new URL(value, base).href
  }
  const files: MacUpdateFile[] = []
  const lines = source.split(/\r?\n/)
  let current: Partial<MacUpdateFile> | null = null
  for (const line of lines) {
    const url = /^\s*-\s*url:\s*(\S+)\s*$/.exec(line) ?? /^\s*url:\s*(\S+)\s*$/.exec(line)
    if (url) {
      if (current?.url && current.sha512) files.push(current as MacUpdateFile)
      current = { url: absolute(url[1]) }
      continue
    }
    const sha = /^\s*sha512:\s*(\S+)\s*$/.exec(line)
    if (sha && current) { current.sha512 = sha[1]; continue }
    const size = /^\s*size:\s*(\d+)\s*$/.exec(line)
    if (size && current) current.size = Number(size[1])
  }
  if (current?.url && current.sha512) files.push(current as MacUpdateFile)
  if (!files.length) throw new Error('更新清单里没有可下载的包')
  return { version, files }
}

/** 按当前架构选 zip；只接受 Universal 需要的 arm64 / x64 两种。 */
export function pickMacFile(manifest: MacManifest, arch = process.arch): MacUpdateFile {
  const want = arch === 'arm64' ? 'arm64' : 'x64'
  const match = manifest.files.find(file => file.url.includes(`-mac-${want}.zip`))
  if (!match) throw new Error(`更新清单里没有 ${want} 架构的 zip`)
  return match
}

/** 下载到目标路径，边下边算 sha512；大小不符或摘要不符都拒绝。 */
/** 单个来源的下载尝试：边写边算 sha512，大小或摘要不符都算失败。 */
async function downloadFrom(url: string, dest: string, expected: MacUpdateFile, onProgress?: (percent: number) => void): Promise<void> {
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10 * 60_000) })
  if (!response.ok || !response.body) throw new Error(`下载失败：HTTP ${response.status}`)
  const total = expected.size || Number(response.headers.get('content-length') ?? 0)
  const hash = createHash('sha512')
  const sink = createWriteStream(dest)
  let received = 0
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      hash.update(chunk)
      if (!sink.write(chunk)) await new Promise<void>(resolve => sink.once('drain', resolve))
      received += chunk.length
      if (total > 0 && onProgress) onProgress(Math.min(99, Math.round((received / total) * 100)))
    }
  } finally {
    await new Promise<void>(resolve => sink.end(resolve))
  }
  if (expected.size && received !== expected.size) throw new Error(`下载大小不符：期望 ${expected.size}，实际 ${received}`)
  const digest = hash.digest('base64')
  if (digest !== expected.sha512) throw new Error('下载内容校验失败，已放弃本次更新')
}

/**
 * 下载更新包。直连 GitHub 失败时按序试镜像；每个来源都要过 size + sha512 校验，
 * 镜像返回错误内容会被拒绝，不会拿去替换应用。
 */
export async function downloadZip(url: string, dest: string, expected: MacUpdateFile, onProgress?: (percent: number) => void): Promise<void> {
  const sources = [url, ...MANIFEST_MIRRORS.map(prefix => `${prefix}${url}`)]
  let lastError: unknown = null
  for (const [index, source] of sources.entries()) {
    try {
      await downloadFrom(source, dest, expected, onProgress)
      if (onProgress) onProgress(100)
      return
    } catch (error) {
      lastError = error
      // 摘要不符说明内容有问题，换镜像重下；半截文件要先删掉再重写。
      await rm(dest, { force: true }).catch(() => undefined)
      if (index < sources.length - 1) logWarn('update', `download from ${source} failed: ${(error as Error).message}; trying mirror`)
    }
  }
  throw lastError ?? new Error('下载失败')
}

/**
 * 替换正在运行的应用包。用户只点一次，之后全自动。
 *
 * 步骤：解压到与目标同分区的临时目录 → 旧包改名备份 → 新包改名就位 → 删备份。
 * 第二步成功后若第三步失败，把备份改回原名恢复原状；两步都成功后才删备份，
 * 所以任何时刻磁盘上都存在一份可用的 app。
 *
 * 目标不可写时（例如装在全机只读目录）如实抛错，由上层提示用户手动安装，
 * 不静默失败也不擅自提权。
 */
export async function replaceRunningApp(zipPath: string): Promise<void> {
  const bundle = app.getAppPath().replace(/\/Contents\/Resources\/app\.asar$/, '')
  const target = bundle.endsWith('.app') ? bundle : null
  if (!target) throw new Error('无法定位当前应用包')
  const parent = dirname(target)
  try { await access(parent, constants.W_OK) } catch { throw new Error(`没有写入权限：${parent}，请从发布页手动安装`) }

  // 同分区才能 rename；放到目标同级临时目录，失败也不会留下碎片。
  const staging = await mkdtemp(join(parent, '.enest-update-'))
  const extracted = join(staging, 'app')
  try {
    // ditto 保留符号链接、权限位与扩展属性，是 macOS 上解压 app 包的标准做法。
    await run('/usr/bin/ditto', ['-x', '-k', zipPath, extracted], { timeout: 180_000 }).catch(error => {
      throw new Error(`解压失败：${(error as Error).message}`)
    })
    /*
     * 包里应用本体的名字取自包里，不假设与当前安装一致：用户可能把 eNest.app 改过名，
     * 而 zip 里始终是构建时的 productName。取解压根目录下第一个 .app 即应用本体。
     */
    const entries = await readdir(extracted, { withFileTypes: true })
    const bundleName = entries.find(entry => entry.isDirectory() && entry.name.endsWith('.app'))?.name
    if (!bundleName) throw new Error('更新包里没有找到应用本体')
    const inner = join(extracted, bundleName)
    await chmod(inner, 0o755).catch(() => undefined)

    const backup = `${target}.enest-old-${Date.now()}`
    await rename(target, backup)
    try {
      await rename(inner, target)
    } catch (error) {
      // 新包就位失败：把旧包改回去，保持应用可用。
      await rename(backup, target).catch(() => logError('update', '回滚旧版本失败，备份仍在磁盘上'))
      throw error
    }
    // 旧包只在新包确定就位后删除；删不掉也不影响运行。
    await rm(backup, { recursive: true, force: true }).catch(error => logWarn('update', `删除备份失败：${String(error)}`))
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
  }
  logInfo('update', `replaced running app at ${target}`)
}

/** 拉取清单。直连失败时按序试镜像；全部失败如实抛出最后一个错误。 */
export async function fetchMacManifest(): Promise<MacManifest> {
  const sources = [MAC_MANIFEST_URL, ...MANIFEST_MIRRORS.map(prefix => `${prefix}${MAC_MANIFEST_URL}`)]
  let lastError: unknown = null
  for (const [index, source] of sources.entries()) {
    try {
      const response = await fetch(source, { redirect: 'follow', signal: AbortSignal.timeout(20_000) })
      if (!response.ok) throw new Error(`获取更新清单失败：HTTP ${response.status}`)
      return parseMacManifest(await response.text())
    } catch (error) {
      lastError = error
      if (index < sources.length - 1) logWarn('update', `manifest from ${source} failed: ${(error as Error).message}; trying mirror`)
    }
  }
  throw lastError ?? new Error('获取更新清单失败')
}

/** 完整流程：拉清单 → 比对版本 → 下载 → 校验 → 替换。返回安装后的版本号。 */
export async function installMacUpdate(currentVersion: string, onProgress?: (percent: number) => void): Promise<string> {
  const manifest = await fetchMacManifest()
  if (compareVersions(manifest.version, currentVersion) <= 0) return currentVersion
  const file = pickMacFile(manifest)
  const work = await mkdtemp(join(tmpdir(), 'enest-mac-update-'))
  const zip = join(work, basename(file.url))
  try {
    await downloadZip(file.url, zip, file, onProgress)
    await replaceRunningApp(zip)
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => undefined)
  }
  return manifest.version
}

/** 语义化版本比较：返回 >0 表示 left 更新。 */
export function compareVersions(left: string, right: string): number {
  const parse = (value: string) => value.replace(/^v/, '').split('.').map(part => Number.parseInt(part, 10) || 0)
  const a = parse(left), b = parse(right)
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/** 应用退出后由系统重新拉起；用于替换完成后的自动重启。 */
export function relaunchAfterUpdate(): void {
  app.relaunch()
  app.exit(0)
}
