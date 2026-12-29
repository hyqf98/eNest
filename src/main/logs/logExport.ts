/**
 * 导出诊断包：把保留期内的日志（已脱敏）连同环境信息、插件清单、诊断快照压成一个 zip 包。
 * 分两步：先扫描生成预览给用户确认，确认后再落盘，两步之间用一次性凭据对应。
 * 写盘时重新读取、重新脱敏——预览之后日志还在增长，新内容同样要处理，也不能把预览时的旧内容写出去。
 * 不收插件私有数据、剪贴板历史、设置正文、密钥库与崩溃转储：要么隐私太重，要么体积太大。
 */
import { app } from 'electron'
import { cpus, homedir, release, totalmem } from 'node:os'
import { mkdir, open, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { getPluginDiagnostics } from '@main/plugin/diagnostics/pluginDiagnostics'
import { getPluginMemorySnapshot } from '@main/plugin/diagnostics/pluginMemoryMonitor'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { appearanceService } from '@main/theme/appearanceService'
import { settingsStore } from '@main/settings/SettingsStore'
import { redactText } from './logRedact'
import { flushLogs, listLogFiles } from './logStore'
import type { LogExportPreview, LogExportResult, LogSensitiveHit } from '@shared/types/logging'

/** 预览凭据的有效期；超时后需要重新点一次导出。 */
const PREVIEW_TTL_MS = 5 * 60_000
/** 单个文件参与扫描的上限；超大的文件只处理末尾这一段，避免导出时卡住。 */
const MAX_FILE_BYTES = 8 * 1024 * 1024
/**
 * 整包内容上限。压缩在内存里完成，读进来的总量必须有上限，
 * 否则日志积压多时会把主进程的内存和响应一起拖垮。超出后停止加入后续文件。
 */
const MAX_TOTAL_BYTES = 64 * 1024 * 1024
/** 每个文件在预览里最多列出的命中数；预览是让人扫一眼的，列几百处反而看不清。 */
const MAX_HITS_PER_FILE = 50
const EXPORT_DIR_PREFIX = 'eNest-诊断-'

const README = [
  'eNest 诊断包',
  '============',
  '',
  '这个压缩包由 eNest 的「设置 → 开发者 → 运行日志 → 导出诊断包」生成，用于在 GitHub 提交问题时附上。',
  '',
  '包内文件说明：',
  '  logs/             运行日志，已自动替换常见的密钥、邮箱与本机用户目录',
  '  environment.txt   版本、系统与芯片、运行环境',
  '  plugins.txt       已安装插件的 ID、版本与启用状态',
  '  diagnostics.json  导出那一刻的内存与调用统计',
  '',
  '不包含：插件的私有数据、剪贴板历史、设置内容、密钥库、崩溃转储。',
  '',
  '上传前请再检查一遍：自动替换不能保证百分百干净，',
  '尤其是业务日志里自己拼的连接地址、账号或文件名。'
].join('\n') + '\n'

interface PendingExport { createdAt: number; files: Array<{ absolute: string; relative: string }> }
let pending: PendingExport | null = null
let previewSequence = 0

function pad(n: number): string { return String(n).padStart(2, '0') }
function timestamp(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/** 保存对话框里预填的文件名，例如 `eNest-诊断-2026-12-08_143250.zip`。 */
export function defaultArchiveName(): string {
  return `${EXPORT_DIR_PREFIX}${timestamp()}.zip`
}

/** 裁剪、轮转会替换同名文件。大小和正文从同一个打开的文件读取，避免用旧大小定位新文件。 */
async function readForExport(path: string): Promise<{ text: string; bytes: number }> {
  const handle = await open(path, 'r')
  try {
    const { size } = await handle.stat()
    const offset = Math.max(0, size - MAX_FILE_BYTES)
    const data = Buffer.alloc(size - offset)
    let length = 0
    while (length < data.length) {
      const { bytesRead } = await handle.read(data, length, data.length - length, offset + length)
      if (!bytesRead) break
      length += bytesRead
    }
    if (!offset) return { text: data.toString('utf8', 0, length), bytes: size }
    // 从第一个换行处开始，避免开头是半行；短读只导出实际收到的字节。
    const start = data.subarray(0, length).indexOf(10) + 1
    const text = `[文件较大，只保留末尾 ${Math.round(MAX_FILE_BYTES / 1048576)} MiB]\n${data.toString('utf8', start, length)}`
    return { text, bytes: size }
  } finally { await handle.close() }
}

/** 扫描所有日志文件并生成预览：每个文件多少行、多大，以及命中的敏感内容在哪些行。
    异步逐个处理：保留期内可能有上百 MB 日志，同步读会卡住主进程。 */
export async function previewExport(): Promise<LogExportPreview> {
  await flushLogs()
  const files = listLogFiles()
  const sensitive: LogSensitiveHit[] = []
  const entries: LogExportPreview['files'] = []
  for (const { absolute, relative } of files) {
    try {
      const { text, bytes } = await readForExport(absolute)
      const { hits } = redactText(text, homedir())
      for (const hit of hits.slice(0, MAX_HITS_PER_FILE)) sensitive.push({ file: relative, line: hit.line, kind: hit.kind })
      entries.push({ path: relative, lines: text.split('\n').length, bytes })
    } catch { entries.push({ path: relative, lines: 0, bytes: 0 }) }
  }
  pending = { createdAt: Date.now(), files }
  return { files: entries, sensitive, token: ++previewSequence }
}

/** 相对路径只允许「一段日期目录 + 一个文件名」，不允许向上返回或绝对路径，避免写到目标文件夹外面。 */
function safeRelative(relative: string): string | null {
  if (relative.includes('..') || relative.startsWith('/') || /^[A-Za-z]:/.test(relative)) return null
  return /^[\d-]{10}\/[\w.-]+$/.test(relative) || /^legacy\/main(?:\.[\w.-]+)?\.log$/.test(relative) ? relative : null
}

function environment(): string {
  const appearance = appearanceService.getAppearance()
  return [
    `eNest 版本：${app.getVersion()}${app.isPackaged ? '' : '（源码运行）'}`,
    `操作系统：${process.platform} ${process.arch} ${release()}`,
    `逻辑核心：${cpus().length}`,
    `物理内存：${Math.round(totalmem() / 1073741824)} GiB`,
    `Electron：${process.versions.electron}`,
    `Chromium：${process.versions.chrome}`,
    `Node：${process.versions.node}`,
    `当前主题：${appearance.theme.source} / ${appearance.theme.id}（${appearance.mode}）`,
    `语言：${settingsStore.getLocale()}`,
    `日志保留：${settingsStore.getLoggingSettings().retentionDays} 天`,
    `导出时间：${new Date().toLocaleString()}`
  ].join('\n') + '\n'
}

/** 已安装插件的 ID、版本与启用状态；不含任何插件数据。 */
async function pluginList(): Promise<string> {
  const lines = pluginRegistry.list().map(plugin => {
    let enabled = '未知'
    try { enabled = pluginRegistry.isEnabled(plugin.id) ? '启用' : '停用' } catch { /* 读不到状态就标未知 */ }
    return `${plugin.id}\t${plugin.version}\t${enabled}\t${plugin.name}`
  })
  return ['插件 ID\t版本\t状态\t名称', ...lines.sort()].join('\n') + '\n'
}

/** 诊断快照：只读的计数与进程内存，不含业务载荷。任何一项取不到都不影响导出。 */
async function diagnostics(): Promise<string> {
  const read = (get: () => unknown): unknown => { try { return get() } catch (error) { return { unavailable: String(error) } } }
  // 调用跟踪在插件处理器模块里；它依赖很重，导出偶尔才用一次，按需加载。
  const { getPluginCallTrace } = await import('@main/ipc/pluginHandlers')
  return JSON.stringify({
    memory: read(() => getPluginMemorySnapshot(true)),
    pluginCallTrace: read(() => getPluginCallTrace()),
    host: read(() => getPluginDiagnostics())
  }, null, 2) + '\n'
}

/**
 * 执行导出。凭据无效或过期时返回取消，界面提示重新点一次；校验通过后才作废凭据。
 *
 * 输出是一个 zip 包（不再是一个文件夹）：用户在保存对话框里选路径，这里把日志与说明
 * 按目录结构写进包里。压缩用依赖里已有的 adm-zip，不额外引入新库。
 * 内容都是先脱敏再入包，与文件夹导出的处理完全一致，只是写入目标从磁盘目录换成内存里的压缩包。
 */
export async function performExport(token: number, archivePath: string): Promise<LogExportResult> {
  const current = pending
  // 先校验再清空：凭据不对时保留它，用户不必重新预览。
  if (!current || token !== previewSequence || current.createdAt + PREVIEW_TTL_MS < Date.now()) return { cancelled: true }
  pending = null
  const { default: AdmZip } = await import('adm-zip')
  // 保存对话框期间仍可产生日志。重新提交已缓冲的行，导出范围仍以已预览的文件为准。
  await flushLogs()
  const zip = new AdmZip()
  let count = 0
  let totalBytes = 0
  let truncated = false
  for (const { absolute, relative } of current.files) {
    // 相对路径不符合预期形状的直接跳过，不往包外面写。
    const safe = safeRelative(relative)
    if (!safe) continue
    // 已到总量上限：不再读后续文件，包内注明，避免读到一半才发现放不下。
    if (totalBytes >= MAX_TOTAL_BYTES) { truncated = true; break }
    try {
      // 包内按「logs/日期/文件名」还原层级，读的人能对上是哪一天的日志。
      const text = redactText((await readForExport(absolute)).text, homedir()).text
      const buffer = Buffer.from(text, 'utf8')
      // 加入这个文件会超过总量上限时跳过它，并把后面的也一起停掉。
      if (totalBytes + buffer.length > MAX_TOTAL_BYTES) { truncated = true; break }
      zip.addFile(`logs/${safe.replaceAll('\\', '/')}`, buffer)
      totalBytes += buffer.length
      count++
    } catch { /* 单个文件读不到就跳过，不影响其它文件 */ }
  }
  zip.addFile('environment.txt', Buffer.from(redactText(environment(), homedir()).text, 'utf8'))
  zip.addFile('plugins.txt', Buffer.from(redactText(await pluginList(), homedir()).text, 'utf8'))
  zip.addFile('diagnostics.json', Buffer.from(redactText(await diagnostics(), homedir()).text, 'utf8'))
  // 超出总量上限时在说明里写清楚，避免拿包的人以为日志不全是因为程序没写。
  const readme = truncated
    ? `${README}\n注意：日志总量超过 ${Math.round(MAX_TOTAL_BYTES / 1048576)} MiB，包内只包含前 ${count} 个日志文件，其余未导出。\n`
    : README
  zip.addFile('README.txt', Buffer.from(readme, 'utf8'))
  // 确保目标目录存在；用户选的是完整文件路径，上级目录一般已存在，这里兜底。
  await mkdir(dirname(archivePath), { recursive: true })
  await writeFile(archivePath, await zip.toBufferPromise(), { mode: 0o600 })
  return { cancelled: false, archivePath, files: count + 4 }
}
