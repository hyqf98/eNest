/**
 * 日志存储：按天建文件夹、每类一个文件，一行一条 JSON。
 * 写入由 logService 调用；读取、清空与导出扫描由设置页的日志通道调用。
 * 写失败只吞掉：日志不能拖垮业务。数据根由 pathsService 决定，迁移后调用 resetLogStore 跟随新根。
 */
import { randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, ftruncateSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, write, writeFileSync, writeSync } from 'node:fs'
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
/** 各文件各自合并短时突发。磁盘积压时限制后续缓冲，避免日志挤占业务内存。 */
const FLUSH_DELAY_MS = 50
const BATCH_BYTES = 128 * 1024
const MAX_WAITING_BYTES = 512 * 1024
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

interface LogBatch {
  data: Buffer
  offset: number
  lines: number
}

/** 字节和行数包含已排队的记录，切分判断不能只看磁盘上已经写完的部分。 */
interface OpenFile {
  handle: ReturnType<typeof openSync>
  bytes: number
  /** 已写入的行数；到阈值时裁剪文件，避免单个文件无限增长。 */
  lines: number
  /** 上一次切分没能把当前文件改名；为真时本次不再重试，跨天后随句柄重建而消失。 */
  rotateFailed: boolean
  pending: string[]
  pendingBytes: number
  active?: LogBatch
  writing?: Promise<void>
}
let root = ''
let currentDay = ''
let open: Partial<Record<LogKind, OpenFile>> = {}
let buffer: LogRecord[] = []
let retentionDays = 7
/** 界面显示行数，同时是内存缓冲与单个文件的行数上限。 */
let bufferLimit = DEFAULT_BUFFER_LIMIT
let lineLimitLoaded = false
let sweptDay = ''
const listeners = new Set<(record: LogRecord) => void>()
let flushTimer: NodeJS.Timeout | undefined

export function getLogsDir(): string {
  return root || getAppPaths().logs
}

/** 初始化：定位目录并准备当天。不清理过期——保留天数要等设置加载后才知道，
    过早清理会按默认值误删用户想留更久的日志；清理由 applyRetention 在设置就绪后触发。 */
export function initLogStore(): void {
  const firstStart = !currentDay
  const nextRoot = getAppPaths().logs
  mkdirSync(nextRoot, { recursive: true })
  closeOpen()
  root = nextRoot
  currentDay = localDay(Date.now())
  // 设置加载前即使跨过午夜，也不能按默认天数清理历史文件。
  sweptDay = firstStart ? '' : currentDay
  // 获得单实例锁并确定数据目录后才开始写文件。换目录时不重复写入旧记录。
  if (firstStart) for (const record of buffer) persistRecord(record, 'immediate')
}

/** 数据根迁移后重新定位；已打开的句柄指向旧目录，先关掉。此时设置已加载，顺手清一次过期。 */
export function resetLogStore(): void {
  initLogStore()
  sweepExpired()
}

/** 应用保留天数并清理过期。设置加载后与用户修改时各调用一次。 */
export function applyRetention(days: number): void {
  retentionDays = Number.isFinite(days) && days > 0 ? Math.floor(days) : 7
  // 启动日志先于设置加载。安装版读取设置后才能确定用户指定的日志目录。
  if (root && root !== getAppPaths().logs) {
    try { initLogStore() } catch { return /* 日志目录不可写时继续启动，避开旧目录的清理。 */ }
  }
  sweepExpired()
  sweptDay = currentDay
}

/** 应用「显示行数」：同时决定内存缓冲上限与每个文件保留的行数。
    调小后立刻把内存缓冲与当天已写文件裁到新上限，不必等下次写入。 */
export function applyLineLimit(lines: number): void {
  const next = Number.isFinite(lines) && lines > 0 ? Math.floor(lines) : DEFAULT_BUFFER_LIMIT
  const shrank = next < bufferLimit
  const firstLoad = !lineLimitLoaded
  lineLimitLoaded = true
  bufferLimit = next
  if (buffer.length > bufferLimit) buffer.splice(0, buffer.length - bufferLimit)
  // 调小时现有文件也要跟着收，否则用户改成 200 行后旧文件仍是 5000 行。
  if (shrank || firstLoad) for (const kind of LOG_KINDS) trimFile(kind, bufferLimit, shrank)
}

function takeBatch(file: OpenFile): LogBatch {
  const batch = { data: Buffer.from(file.pending.join('')), offset: file.bytes - file.pendingBytes, lines: file.pending.length }
  file.pending = []
  file.pendingBytes = 0
  return batch
}

/** 短写只补余下的字节。持续失败时尽力退回完整行边界，给下一批重新使用这个位置。 */
function finishBatchSync(file: OpenFile, batch: LogBatch, written = 0): boolean {
  try {
    while (written < batch.data.length) {
      const count = writeSync(file.handle, batch.data, written, batch.data.length - written, batch.offset + written)
      if (count === 0) throw new Error('日志文件无法继续写入')
      written += count
    }
    return true
  } catch {
    // 原异步请求仍在途时由它的回调决定成败，提前截断或退回偏移会覆盖后续记录。
    if (file.active === batch) return false
    // 磁盘在一批中途写满时保留已写完的整行，仅撤销最后的半行和未写入部分。
    const completeBytes = batch.data.subarray(0, written).lastIndexOf(10) + 1
    try { ftruncateSync(file.handle, batch.offset + completeBytes) } catch { /* 磁盘不可写 */ }
    file.bytes -= batch.data.length - completeBytes
    file.lines -= batch.lines
    for (let index = 0; index < completeBytes; index++) if (batch.data[index] === 10) file.lines++
    return false
  }
}

/** 每个文件最多一笔异步写。已被强退等同步路径接管的写入只负责通知句柄可关闭。 */
async function flushFile(file: OpenFile): Promise<void> {
  if (file.writing) await file.writing
  if (file.writing) return file.writing
  if (!file.pendingBytes) return
  const batch = takeBatch(file)
  file.active = batch
  file.writing = new Promise<void>(resolve => {
    const finish = (written: number) => {
      if (file.active === batch) {
        file.active = undefined
        if (written < batch.data.length) finishBatchSync(file, batch, written)
      }
      resolve()
    }
    try {
      write(file.handle, batch.data, 0, batch.data.length, batch.offset, (error, count) => finish(error ? 0 : count))
    } catch { finish(0) }
  }).finally(() => { file.writing = undefined })
  await file.writing
}

/** 紧急写入不能等主线程回调。同一批固定写到同一偏移，迟到的完成事件不会二次追加。 */
function flushFileSync(file: OpenFile): void {
  if (file.active) {
    if (!finishBatchSync(file, file.active)) {
      // 磁盘写失败时按原有策略舍弃本次无法提交的记录，保持在途批次的偏移和队列上限。
      file.bytes -= file.pendingBytes
      file.lines -= file.pending.length
      file.pending = []
      file.pendingBytes = 0
      return
    }
    file.active = undefined
  }
  if (file.pendingBytes) finishBatchSync(file, takeBatch(file))
}

/** 导出、迁移与正常退出等待调用前已入队的记录。 */
export async function flushLogs(): Promise<void> {
  clearTimeout(flushTimer)
  flushTimer = undefined
  await Promise.all(Object.values(open).map(flushFile))
}

/** 信号退出和无法继续等待的终止路径。 */
export function flushLogsSync(): void {
  clearTimeout(flushTimer)
  flushTimer = undefined
  for (const file of Object.values(open)) flushFileSync(file)
}

function closeFile(file: OpenFile): void {
  flushFileSync(file)
  // 接管失败也不能让旧回调在文件重新打开后再截断它。
  file.active = undefined
  const close = () => { try { closeSync(file.handle) } catch { /* 已关闭 */ } }
  // 系统仍可能持有旧描述符。等写入回调后再关闭，避免新文件复用同一个编号。
  if (file.writing) void file.writing.then(close)
  else close()
}

function closeOpen(): void {
  clearTimeout(flushTimer)
  flushTimer = undefined
  for (const file of Object.values(open)) closeFile(file)
  open = {}
}

function filePath(day: string, kind: LogKind, part: number): string {
  const name = LOG_FILE_NAMES[kind]
  return part === 0 ? join(root, day, name) : join(root, day, name.replace(/\.log$/, `.${part}.log`))
}

/** 文件由宿主独占，按偏移续写。追加模式在部分平台会忽略指定偏移，导致强退时重复写入。 */
function openHandle(path: string, knownLines?: number, rotateFailed = false): OpenFile {
  const handle = openSync(path, constants.O_WRONLY | constants.O_CREAT)
  try {
    // 必须以实际打开的文件为准。取不到大小时放弃本次写入，避免从头覆盖已有记录。
    const bytes = fstatSync(handle).size
    const lines = knownLines ?? (bytes ? countFileLines(path) : 0)
    return { handle, bytes, lines, rotateFailed, pending: [], pendingBytes: 0 }
  } catch (error) {
    closeSync(handle)
    throw error
  }
}

function openFile(day: string, kind: LogKind): void {
  mkdirSync(join(root, day), { recursive: true })
  open[kind] = openHandle(filePath(day, kind, 0))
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
  closeFile(current)
  delete open[kind]
  try {
    const text = readFileSync(path, 'utf8')
    const rows = text.split('\n')
    if (rows.length && rows[rows.length - 1] === '') rows.pop()
    if (rows.length <= limit) {
      open[kind] = openHandle(path, rows.length, current.rotateFailed)
      return
    }
    const kept = rows.slice(-limit)
    const content = kept.join('\n') + '\n'
    // 旧描述符上的异步写可能尚未返回。换文件而非原地截断，旧写入碰不到裁剪后的内容。
    const temporary = path + '.' + randomUUID() + '.tmp'
    const temporaryHandle = openSync(temporary, 'wx', 0o600)
    try {
      try { writeFileSync(temporaryHandle, content) } finally { closeSync(temporaryHandle) }
      renameSync(temporary, path)
    } catch (error) {
      try { unlinkSync(temporary) } catch { /* 未创建 */ }
      throw error
    }
    open[kind] = openHandle(path, kept.length, current.rotateFailed)
  } catch {
    try { open[kind] = openHandle(path, undefined, current.rotateFailed) } catch { /* 下次写入时再开 */ }
  }
}

/** 当前文件写满：整体后移一位，最旧的一份被覆盖；随后当前文件从空开始。
    序号越大越旧，1 号是最近写满的那份。
    每一步单独容错：头几次切分时多数序号的文件还不存在，删除或改名会抛错；
    若把它们放在同一个 try 里，第一步失败后面的改名全不执行，切分就永远不会成功。 */
function rotateFile(kind: LogKind): void {
  const day = currentDay
  const current = open[kind]
  if (current) closeFile(current)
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
  if (sweptDay && sweptDay !== day) { sweptDay = day; sweepExpired() }
}

/** 内存与订阅即时更新。常规记录按类别合并，错误与崩溃直接提交。 */
export function writeRecord(record: LogRecord, mode: 'immediate' | 'buffered' = 'immediate'): void {
  buffer.push(record)
  if (buffer.length > bufferLimit) buffer.splice(0, buffer.length - bufferLimit)
  for (const listener of listeners) { try { listener(record) } catch { /* 订阅方出错不影响写入 */ } }
  if (currentDay) persistRecord(record, mode)
}

function persistRecord(record: LogRecord, mode: 'immediate' | 'buffered'): void {
  try {
    const line = JSON.stringify(record) + '\n'
    const bytes = Buffer.byteLength(line)
    const day = localDay(record.time)
    if (day !== currentDay) enterDay(day)
    if (!open[record.kind]) openFile(day, record.kind)
    const file = open[record.kind]!
    // 启动时先按实际行数续写。读到用户设置后再裁剪，避免用默认 500 行截断旧文件。
    if (lineLimitLoaded && file.lines + 1 > bufferLimit * TRIM_TRIGGER_FACTOR) trimFile(record.kind)
    if (!open[record.kind]) openFile(day, record.kind)
    const target = open[record.kind]!
    if (!target.rotateFailed && target.bytes + bytes > MAX_FILE_BYTES) rotateFile(record.kind)
    const written = open[record.kind]!
    written.pending.push(line)
    written.pendingBytes += bytes
    written.bytes += bytes
    written.lines += 1
    if (mode === 'immediate' || written.pendingBytes >= MAX_WAITING_BYTES) flushFileSync(written)
    else if (written.pendingBytes >= BATCH_BYTES && !written.writing) void flushFile(written)
    else if (!flushTimer) {
      flushTimer = setTimeout(() => { void flushLogs() }, FLUSH_DELAY_MS)
      flushTimer.unref()
    }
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
