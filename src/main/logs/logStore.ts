/**
 * 日志存储：按天建文件夹、每类一个文件，一行一条 JSON。
 * 写入由 logService 调用；读取、清空与导出扫描由设置页的日志通道调用。
 * 写失败只吞掉：日志不能拖垮业务。数据根由 pathsService 决定，迁移后调用 resetLogStore 跟随新根。
 */
import { appendFileSync, closeSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getAppPaths } from '@main/paths/pathsService'
import { LOG_FILE_NAMES, LOG_KINDS, type LogDaySummary, type LogKind, type LogLevel, type LogQuery, type LogRecord } from '@shared/types/logging'

/** 单个文件的大小上限，超过后切一份带序号的旧文件。 */
const MAX_FILE_BYTES = 20 * 1024 * 1024
/** 每类保留的切分份数；总量封顶为（份数 + 1）× 单文件上限，防止刷屏撑爆磁盘。 */
const MAX_PARTS = 3
/** 单条正文的上限；超长内容截断，避免一条异常把文件撑大。 */
const MAX_MESSAGE_CHARS = 16 * 1024
/** 内存里留给设置页实时查看的条数默认值；applyLineLimit 会按设置改写。 */
const DEFAULT_BUFFER_LIMIT = 500
/** 文件行数达到上限的多少倍时触发裁剪；留出余量，避免每条都读写文件。 */
const TRIM_TRIGGER_FACTOR = 1.5
const DAY_DIR = /^\d{4}-\d{2}-\d{2}$/
const LEGACY_FILE = /^(main|main\.\d{4}-\d{2}-\d{2}_\d{6}\.old)\.log$/
const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }
const DAY_MS = 86_400_000

function pad(n: number): string { return String(n).padStart(2, '0') }
/** 本地日期；日志按用户所在时区分天，而不是统一用世界时。 */
export function localDay(timestamp: number): string {
  const d = new Date(timestamp)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 每类文件当前打开的句柄与已写字节数。 */
interface OpenFile {
  handle: ReturnType<typeof openSync>
  bytes: number
  /** 已写入的行数；到阈值时裁剪文件，避免单个文件无限增长。 */
  lines: number
  /** 上一次切分没能把当前文件改名；为真时本次不再重试，跨天后随句柄重建而消失。 */
  rotateFailed: boolean
}
let root = ''
let currentDay = ''
let open: Partial<Record<LogKind, OpenFile>> = {}
let buffer: LogRecord[] = []
let retentionDays = 7
/** 界面显示行数，同时是内存缓冲与单个文件的行数上限。 */
let bufferLimit = DEFAULT_BUFFER_LIMIT
let sweptDay = ''
const listeners = new Set<(record: LogRecord) => void>()

export function getLogsDir(): string {
  if (!root) root = getAppPaths().logs
  return root
}

/** 初始化：定位目录并准备当天。不清理过期——保留天数要等设置加载后才知道，
    过早清理会按默认值误删用户想留更久的日志；清理由 applyRetention 在设置就绪后触发。 */
export function initLogStore(): void {
  closeOpen()
  root = getAppPaths().logs
  mkdirSync(root, { recursive: true })
  currentDay = localDay(Date.now())
  sweptDay = currentDay
}

/** 数据根迁移后重新定位；已打开的句柄指向旧目录，先关掉。此时设置已加载，顺手清一次过期。 */
export function resetLogStore(): void {
  initLogStore()
  sweepExpired()
}

/** 应用保留天数并清理过期。设置加载后与用户修改时各调用一次。 */
export function applyRetention(days: number): void {
  retentionDays = Number.isFinite(days) && days > 0 ? Math.floor(days) : 7
  sweepExpired()
  sweptDay = currentDay
}

/** 应用「显示行数」：同时决定内存缓冲上限与每个文件保留的行数。
    调小后立刻把内存缓冲与当天已写文件裁到新上限，不必等下次写入。 */
export function applyLineLimit(lines: number): void {
  const next = Number.isFinite(lines) && lines > 0 ? Math.floor(lines) : DEFAULT_BUFFER_LIMIT
  const shrank = next < bufferLimit
  bufferLimit = next
  if (buffer.length > bufferLimit) buffer.splice(0, buffer.length - bufferLimit)
  // 调小时现有文件也要跟着收，否则用户改成 200 行后旧文件仍是 5000 行。
  if (shrank) for (const kind of LOG_KINDS) trimFile(kind, bufferLimit, true)
}

function closeOpen(): void {
  for (const file of Object.values(open)) if (file) { try { closeSync(file.handle) } catch { /* 已关闭 */ } }
  open = {}
}

function filePath(day: string, kind: LogKind, part: number): string {
  const name = LOG_FILE_NAMES[kind]
  return part === 0 ? join(root, day, name) : join(root, day, name.replace(/\.log$/, `.${part}.log`))
}

/** 打开某类文件；已有文件按追加写续上，并记下当前大小与行数。 */
function openFile(day: string, kind: LogKind): void {
  mkdirSync(join(root, day), { recursive: true })
  const path = filePath(day, kind, 0)
  let bytes = 0
  let lines = 0
  try {
    const stat = statSync(path)
    bytes = stat.size
    lines = countFileLines(path)
  } catch { /* 新文件 */ }
  open[kind] = { handle: openSync(path, 'a'), bytes, lines, rotateFailed: false }
}

/** 数一个文件有多少行（一行一条 JSON）。读不到就当 0，下次写入重新累计。 */
function countFileLines(path: string): number {
  try {
    const text = readFileSync(path, 'utf8')
    if (!text) return 0
    let count = 0
    for (let index = 0; index < text.length; index++) if (text.charCodeAt(index) === 10) count++
    // 末行没有换行符时也算一行。
    return text.charCodeAt(text.length - 1) === 10 ? count : count + 1
  } catch { return 0 }
}

/** 把某类文件裁到只剩最后 limit 行；行数没超过阈值就跳过，避免每条日志都读写整个文件。
    裁剪失败时恢复追加句柄继续写：宁可文件偏大，也不能丢日志或让写入中断。 */
function trimFile(kind: LogKind, limit = bufferLimit, force = false): void {
  const day = currentDay
  const current = open[kind]
  if (!current) return
  if (!force && current.lines <= limit * TRIM_TRIGGER_FACTOR) return
  const path = filePath(day, kind, 0)
  try { closeSync(current.handle) } catch { /* 已关闭 */ }
  delete open[kind]
  try {
    const text = readFileSync(path, 'utf8')
    const rows = text.split('\n')
    if (rows.length && rows[rows.length - 1] === '') rows.pop()
    if (rows.length <= limit) {
      open[kind] = { handle: openSync(path, 'a'), bytes: current.bytes, lines: rows.length, rotateFailed: current.rotateFailed }
      return
    }
    const kept = rows.slice(-limit)
    const content = kept.join('\n') + '\n'
    writeFileSync(path, content)
    open[kind] = { handle: openSync(path, 'a'), bytes: Buffer.byteLength(content), lines: kept.length, rotateFailed: current.rotateFailed }
  } catch {
    try { open[kind] = { handle: openSync(path, 'a'), bytes: current.bytes, lines: current.lines, rotateFailed: current.rotateFailed } } catch { /* 下次写入时再开 */ }
  }
}

/** 当前文件写满：整体后移一位，最旧的一份被覆盖；随后当前文件从空开始。
    序号越大越旧，1 号是最近写满的那份。
    每一步单独容错：头几次切分时多数序号的文件还不存在，删除或改名会抛错；
    若把它们放在同一个 try 里，第一步失败后面的改名全不执行，切分就永远不会成功。 */
function rotateFile(kind: LogKind): void {
  const day = currentDay
  const current = open[kind]
  if (current) { try { closeSync(current.handle) } catch { /* 已关闭 */ } }
  delete open[kind]
  // 最旧的一份直接丢弃，给后面的腾出序号。
  try { unlinkSync(filePath(day, kind, MAX_PARTS)) } catch { /* 还没有这一份 */ }
  for (let part = MAX_PARTS - 1; part >= 1; part--) {
    try { renameSync(filePath(day, kind, part), filePath(day, kind, part + 1)) } catch { /* 这一份还不存在 */ }
  }
  let rotated = false
  try { renameSync(filePath(day, kind, 0), filePath(day, kind, 1)); rotated = true } catch { /* 改名失败：当前文件保持原名 */ }
  openFile(day, kind)
  // 当前文件没能改名时它仍然是满的。记下失败，本次不再重试，否则每写一条都会白做一轮文件操作；
  // 文件继续以追加模式写入，宁可超大也不丢日志。跨天后标记自动失效。
  open[kind]!.rotateFailed = !rotated
}

/** 跨天：关掉昨天的句柄，今天重新开；每天第一次写入时顺带清一次过期文件夹。 */
function enterDay(day: string): void {
  closeOpen()
  currentDay = day
  if (sweptDay !== day) { sweptDay = day; sweepExpired() }
}

/** 写一条。先更新内存缓冲与订阅者，再落盘；两者互不影响。 */
export function writeRecord(record: LogRecord): void {
  buffer.push(record)
  if (buffer.length > bufferLimit) buffer.splice(0, buffer.length - bufferLimit)
  for (const listener of listeners) { try { listener(record) } catch { /* 订阅方出错不影响写入 */ } }
  try {
    const line = JSON.stringify(record) + '\n'
    const bytes = Buffer.byteLength(line)
    const day = localDay(record.time)
    if (day !== currentDay) enterDay(day)
    if (!open[record.kind]) openFile(day, record.kind)
    const file = open[record.kind]!
    // 行数到达阈值时裁掉最早的记录；先裁再写，保证文件不会长期超出上限。
    if (file.lines + 1 > bufferLimit * TRIM_TRIGGER_FACTOR) trimFile(record.kind)
    if (!open[record.kind]) openFile(day, record.kind)
    const target = open[record.kind]!
    if (!target.rotateFailed && target.bytes + bytes > MAX_FILE_BYTES) rotateFile(record.kind)
    appendFileSync(open[record.kind]!.handle, line)
    const written = open[record.kind]!
    written.bytes += bytes
    written.lines += 1
  } catch { /* 写失败静默：日志不能拖垮业务 */ }
}

export function onLogRecord(listener: (record: LogRecord) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** 最近写入的记录里，符合查询条件的最后若干条，按时间正序。 */
export function readRecent(query: LogQuery): LogRecord[] {
  const limit = typeof query.limit === 'number' && Number.isFinite(query.limit) ? Math.max(1, Math.min(bufferLimit, Math.floor(query.limit))) : bufferLimit
  const kinds = query.kinds?.length ? new Set(query.kinds) : undefined
  const minLevel = LEVEL_ORDER[query.minLevel ?? 'debug'] ?? 0
  const search = query.search?.trim().toLowerCase() || undefined
  const matched = buffer.filter(record => (!kinds || kinds.has(record.kind))
    && LEVEL_ORDER[record.level] >= minLevel
    && (!search || `${record.source} ${record.message}`.toLowerCase().includes(search)))
  return matched.slice(-limit)
}

/** 文件夹名到「几天前」；按本地日历日计算，当天为 0。 */
function ageInDays(day: string, now: number): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return 0
  const midnight = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime()
  return Math.floor((now - midnight) / DAY_MS)
}

/** 清掉超过保留天数的整天文件夹，以及旧版留下的单文件日志。失败只跳过该项。 */
export function sweepExpired(): void {
  let names: string[]
  try { names = readdirSync(root) } catch { return }
  const now = Date.now()
  for (const name of names) {
    try {
      if (DAY_DIR.test(name)) {
        if (ageInDays(name, now) >= retentionDays) rmSync(join(root, name), { recursive: true, force: true })
      } else if (LEGACY_FILE.test(name) && now - statSync(join(root, name)).mtimeMs >= retentionDays * DAY_MS) {
        unlinkSync(join(root, name))
      }
    } catch { /* 读不到或正被占用就留着，下次再清 */ }
  }
}

/** 目录概况：现有的每一天，各有多少文件、多大。 */
export function listDays(): LogDaySummary[] {
  let names: string[]
  try { names = readdirSync(root) } catch { return [] }
  const out: LogDaySummary[] = []
  for (const name of names) {
    if (!DAY_DIR.test(name)) continue
    const dir = join(root, name)
    let files = 0, bytes = 0
    try {
      for (const file of readdirSync(dir)) { files++; bytes += statSync(join(dir, file)).size }
    } catch { /* 目录被并发移走 */ }
    out.push({ day: name, files, bytes })
  }
  return out.sort((a, b) => a.day.localeCompare(b.day))
}

/** 清空全部日志：其它天的文件夹整个删掉，今天的文件清零。随后重新打开今天的四类文件，
    已持有的旧描述符随之作废，下一条日志能正常落盘。 */
export function clearLogs(): { removedFiles: number } {
  buffer = []
  closeOpen()
  let removedFiles = 0
  try {
    for (const name of readdirSync(root)) {
      if (!DAY_DIR.test(name)) continue
      const dir = join(root, name)
      if (name !== currentDay) { rmSync(dir, { recursive: true, force: true }); continue }
      for (const file of readdirSync(dir)) { unlinkSync(join(dir, file)); removedFiles++ }
    }
  } catch { /* 尽力而为 */ }
  // 今天被清空的文件要立刻重新打开，否则下一条写入会落到已删除的旧描述符上。
  for (const kind of LOG_KINDS) { try { openFile(currentDay, kind) } catch { /* 下次写入时再开 */ } }
  return { removedFiles }
}

/** 给导出用：保留期内所有日志文件的绝对路径，按天与文件名排序。旧版单文件日志一并带上。
    同时给出相对日志根目录的路径，导出时按它还原「日期/文件名」的层级。 */
export function listLogFiles(): Array<{ absolute: string; relative: string }> {
  let names: string[]
  try { names = readdirSync(root) } catch { return [] }
  const now = Date.now()
  const files: Array<{ absolute: string; relative: string }> = []
  for (const name of names) {
    const full = join(root, name)
    if (DAY_DIR.test(name)) {
      if (ageInDays(name, now) >= retentionDays) continue
      try {
        for (const file of readdirSync(full)) files.push({ absolute: join(full, file), relative: `${name}/${file}` })
      } catch { /* 已被清理 */ }
    } else if (LEGACY_FILE.test(name)) files.push({ absolute: full, relative: `legacy/${name}` })
  }
  return files.sort((a, b) => a.relative.localeCompare(b.relative))
}

/** 把一条日志正文截到上限，保留结尾的省略标记。 */
export function clipMessage(message: string): string {
  return message.length > MAX_MESSAGE_CHARS ? message.slice(0, MAX_MESSAGE_CHARS) + '…[截断]' : message
}
