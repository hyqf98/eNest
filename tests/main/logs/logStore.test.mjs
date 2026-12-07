// 日志存储：按天分文件夹、四类各写各的文件、跨天切换、过期清理、大小切分，以及老函数按分类名归类。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const root = new URL('../../../', import.meta.url).pathname
const compile = file => ts.transpileModule(readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText
const storeSource = compile('src/main/logs/logStore.ts')
const serviceSource = compile('src/main/logs/logService.ts')
/** 存储模块在运行时用到共享模块里的常量（文件名与类别表），不只是类型；这个模块自包含，编译后直接注入。 */
const sharedSource = compile('src/shared/types/logging.ts')
const loadShared = () => {
  const module = { exports: {} }
  new Function('require', 'module', 'exports', sharedSource)(require, module, module.exports)
  return module.exports
}

/** 每个用例一套独立的模块实例与临时目录；日期由测试指定，不依赖真实时间。
    时钟只注入到被测模块内部，不改全局的 Date，避免影响同一进程里的其它用例。 */
function fixture() {
  const logsRoot = mkdtempSync(join(tmpdir(), 'enest-log-store-'))
  let now = Date.parse('2026-12-07T10:00:00')
  const RealDate = Date
  class Clock extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])) }
    static now() { return now }
  }
  const paths = { logs: logsRoot }
  /** 加载一个模块：依赖走替换表，时钟注入为模块内的 Date；其余全局名（console、process）由调用方按需追加。 */
  const load = (source, mocks = {}, globals = {}) => {
    const module = { exports: {} }
    const names = ['require', 'module', 'exports', 'Date', ...Object.keys(globals)]
    const values = [name => name in mocks ? mocks[name] : require(name), module, module.exports, Clock, ...Object.values(globals)]
    new Function(...names, source)(...values)
    return module.exports
  }
  const shared = loadShared()
  const pathService = { getAppPaths: () => paths }
  const store = load(storeSource, { '@main/paths/pathsService': pathService, '@shared/types/logging': shared })
  /** 日志入口模块：控制台镜像与进程号都换成固定的，输出不影响测试结果。 */
  const loadService = (globals = {}) => load(serviceSource, { './logStore': store, '@shared/types/logging': shared },
    { console: { log() {}, warn() {}, error() {} }, process: { pid: 4242 }, ...globals })
  return {
    logsRoot, store, load, loadService, shared, pathService,
    /** 模拟时钟的当前时间。用例里给记录填时间必须用它，不能用真实的 Date.now()。 */
    now: () => now,
    advance: ms => { now += ms },
    cleanup() { rmSync(logsRoot, { recursive: true, force: true }) }
  }
}
const names = dir => readdirSync(dir).sort()
const lines = file => readFileSync(file, 'utf8').split('\n').filter(Boolean).map(JSON.parse)

test('each kind writes its own file inside a folder named after the local day', () => {
  const f = fixture()
  try {
    f.store.initLogStore()
    f.store.writeRecord({ time: f.now(), seq: 1, kind: 'runtime', level: 'info', source: 'main', message: 'a' })
    f.store.writeRecord({ time: f.now(), seq: 2, kind: 'crash', level: 'error', source: 'shell-renderer', message: 'b' })
    assert.deepEqual(names(f.logsRoot), ['2026-12-07'])
    assert.deepEqual(names(join(f.logsRoot, '2026-12-07')), ['crash.log', 'runtime.log'])
    const rows = lines(join(f.logsRoot, '2026-12-07', 'crash.log'))
    assert.equal(rows.length, 1)
    assert.equal(rows[0].kind, 'crash')
    assert.equal(rows[0].source, 'shell-renderer')
  } finally { f.cleanup() }
})

test('a new day opens a new folder and the previous day keeps its own files', () => {
  const f = fixture()
  try {
    f.store.initLogStore()
    f.store.writeRecord({ time: f.now(), seq: 1, kind: 'runtime', level: 'info', source: 'main', message: 'day one' })
    f.advance(24 * 60 * 60 * 1000)
    f.store.writeRecord({ time: f.now(), seq: 2, kind: 'runtime', level: 'info', source: 'main', message: 'day two' })
    assert.deepEqual(names(f.logsRoot), ['2026-12-07', '2026-12-08'])
    assert.equal(lines(join(f.logsRoot, '2026-12-07', 'runtime.log'))[0].message, 'day one')
    assert.equal(lines(join(f.logsRoot, '2026-12-08', 'runtime.log'))[0].message, 'day two')
  } finally { f.cleanup() }
})

test('retention removes whole day folders that reached the limit and keeps newer ones', () => {
  const f = fixture()
  try {
    f.store.initLogStore()
    for (const day of ['2026-11-30', '2026-12-01', '2026-12-05', '2026-12-07']) {
      mkdirSync(join(f.logsRoot, day), { recursive: true })
      writeFileSync(join(f.logsRoot, day, 'runtime.log'), '')
    }
    // 保留 7 天：12-01 距今 6 天保留，11-30 距今 7 天到期删除。
    f.store.applyRetention(7)
    assert.deepEqual(names(f.logsRoot), ['2026-12-01', '2026-12-05', '2026-12-07'])
    f.store.applyRetention(3)
    assert.deepEqual(names(f.logsRoot), ['2026-12-05', '2026-12-07'])
    // 识别不了的文件夹名不动，避免误删用户放进来的东西。
    mkdirSync(join(f.logsRoot, 'notes'))
    f.store.applyRetention(1)
    assert.ok(names(f.logsRoot).includes('notes'))
  } finally { f.cleanup() }
})

test('legacy single-file logs join the expiry sweep by modification time', () => {
  const f = fixture()
  try {
    f.store.initLogStore()
    const fresh = join(f.logsRoot, 'main.log'), stale = join(f.logsRoot, 'main.2026-11-20_090000.old.log')
    writeFileSync(fresh, 'x')
    writeFileSync(stale, 'x')
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    require('node:fs').utimesSync(stale, old, old)
    f.store.applyRetention(7)
    assert.ok(readdirSync(f.logsRoot).includes('main.log'))
    assert.equal(readdirSync(f.logsRoot).includes('main.2026-11-20_090000.old.log'), false)
  } finally { f.cleanup() }
})

test('a file that reaches the size limit is rotated and the oldest part is dropped beyond the cap', () => {
  const f = fixture()
  try {
    // 把上限调小，才能在不写入几十 MiB 的情况下触发切分。
    const small = storeSource.replace('const MAX_FILE_BYTES = 20 * 1024 * 1024', 'const MAX_FILE_BYTES = 400')
    const store = f.load(small, { '@main/paths/pathsService': { getAppPaths: () => ({ logs: f.logsRoot }) }, '@shared/types/logging': f.shared })
    store.initLogStore()
    for (let index = 1; index <= 60; index++) store.writeRecord({ time: f.now(), seq: index, kind: 'runtime', level: 'info', source: 'main', message: `row ${index} ${'x'.repeat(20)}` })
    const parts = names(join(f.logsRoot, '2026-12-07'))
    // 当前文件加最多 3 份切分；序号越大越旧。
    assert.deepEqual(parts, ['runtime.1.log', 'runtime.2.log', 'runtime.3.log', 'runtime.log'])
    const newest = lines(join(f.logsRoot, '2026-12-07', 'runtime.log'))
    assert.equal(newest.at(-1).seq, 60)
    const oldest = lines(join(f.logsRoot, '2026-12-07', 'runtime.3.log'))
    assert.ok(oldest[0].seq > 1, '最早的若干条已被挤出，说明切分确实有上限')
  } finally { f.cleanup() }
})

test('a failed rotation is not retried on every write and no record is lost', () => {
  const f = fixture()
  try {
    const small = storeSource.replace('const MAX_FILE_BYTES = 20 * 1024 * 1024', 'const MAX_FILE_BYTES = 400')
    // 文件系统不让改名（例如文件被占用）。计数器用来确认切分没有在每条日志上重试。
    let renameAttempts = 0
    const realFs = require('node:fs')
    const fs = { ...realFs, renameSync: () => { renameAttempts++; throw new Error('EBUSY') } }
    const store = f.load(small, {
      '@main/paths/pathsService': { getAppPaths: () => ({ logs: f.logsRoot }) },
      '@shared/types/logging': f.shared,
      'node:fs': fs
    })
    store.initLogStore()
    for (let index = 1; index <= 40; index++) store.writeRecord({ time: f.now(), seq: index, kind: 'runtime', level: 'info', source: 'main', message: `row ${index} ${'x'.repeat(20)}` })
    // 只有真正走到改名那一步才算一次尝试；切分失败后不再重试，所以次数远小于写入条数。
    assert.ok(renameAttempts >= 1 && renameAttempts <= 4, `切分尝试了 ${renameAttempts} 次，不应该随写入条数增长`)
    const written = lines(join(f.logsRoot, '2026-12-07', 'runtime.log'))
    assert.equal(written.length, 40, '切分失败期间日志一条不丢，继续追加到当前文件')
    assert.deepEqual(names(join(f.logsRoot, '2026-12-07')), ['runtime.log'])
  } finally { f.cleanup() }
})

test('rotation resumes on a new day after a failed rotation', () => {
  const f = fixture()
  try {
    const small = storeSource.replace('const MAX_FILE_BYTES = 20 * 1024 * 1024', 'const MAX_FILE_BYTES = 400')
    let blocked = true
    const realFs = require('node:fs')
    const fs = { ...realFs, renameSync: (...args) => { if (blocked) throw new Error('EBUSY'); return realFs.renameSync(...args) } }
    const store = f.load(small, {
      '@main/paths/pathsService': { getAppPaths: () => ({ logs: f.logsRoot }) },
      '@shared/types/logging': f.shared,
      'node:fs': fs
    })
    store.initLogStore()
    for (let index = 1; index <= 20; index++) store.writeRecord({ time: f.now(), seq: index, kind: 'runtime', level: 'info', source: 'main', message: `row ${index} ${'x'.repeat(20)}` })
    assert.deepEqual(names(join(f.logsRoot, '2026-12-07')), ['runtime.log'], '第一天切分失败，文件保持原名')
    // 第二天文件系统恢复：切分重新生效，不会因为前一天失败而永久停用。
    blocked = false
    f.advance(24 * 60 * 60 * 1000)
    for (let index = 21; index <= 60; index++) store.writeRecord({ time: f.now(), seq: index, kind: 'runtime', level: 'info', source: 'main', message: `row ${index} ${'x'.repeat(20)}` })
    assert.ok(names(join(f.logsRoot, '2026-12-08')).includes('runtime.1.log'), '第二天切分恢复')
  } finally { f.cleanup() }
})

test('the in-memory buffer keeps the newest records and filters by kind, level and keyword', () => {
  const f = fixture()
  try {
    f.store.initLogStore()
    for (let index = 1; index <= 520; index++) {
      const kind = index % 2 ? 'plugin' : 'performance'
      f.store.writeRecord({ time: f.now(), seq: index, kind, level: index % 10 ? 'info' : 'error', source: 'unit', message: `entry ${index}` })
    }
    const all = f.store.readRecent({})
    assert.equal(all.length, 500)
    assert.equal(all[0].seq, 21, '只保留最近 500 条')
    assert.equal(f.store.readRecent({ kinds: ['performance'] }).every(record => record.kind === 'performance'), true)
    assert.equal(f.store.readRecent({ minLevel: 'error' }).every(record => record.level === 'error'), true)
    const searched = f.store.readRecent({ search: 'ENTRY 510' })
    assert.deepEqual(searched.map(record => record.seq), [510])
    assert.equal(f.store.readRecent({ limit: 5 }).length, 5)
  } finally { f.cleanup() }
})

test('subscribers receive each record once and stop after unsubscribing', () => {
  const f = fixture()
  try {
    f.store.initLogStore()
    const seen = []
    const off = f.store.onLogRecord(record => seen.push(record.seq))
    f.store.writeRecord({ time: f.now(), seq: 1, kind: 'runtime', level: 'info', source: 'main', message: 'a' })
    off()
    f.store.writeRecord({ time: f.now(), seq: 2, kind: 'runtime', level: 'info', source: 'main', message: 'b' })
    assert.deepEqual(seen, [1])
  } finally { f.cleanup() }
})

test('clearing keeps today open and removes every other day', () => {
  const f = fixture()
  try {
    f.store.initLogStore()
    mkdirSync(join(f.logsRoot, '2026-12-01'))
    writeFileSync(join(f.logsRoot, '2026-12-01', 'runtime.log'), '')
    f.store.writeRecord({ time: f.now(), seq: 1, kind: 'runtime', level: 'info', source: 'main', message: 'old' })
    const result = f.store.clearLogs()
    assert.deepEqual(names(f.logsRoot), ['2026-12-07'])
    assert.equal(names(join(f.logsRoot, '2026-12-07')).length, 4, '今天的四类文件立刻重新打开')
    assert.equal(f.store.readRecent({}).length, 0)
    // 清空后仍能继续写入，不会落到已删除的旧文件上。
    f.store.writeRecord({ time: f.now(), seq: 2, kind: 'runtime', level: 'info', source: 'main', message: 'new' })
    assert.deepEqual(lines(join(f.logsRoot, '2026-12-07', 'runtime.log')).map(row => row.message), ['new'])
    assert.equal(typeof result.removedFiles, 'number')
  } finally { f.cleanup() }
})

test('the four legacy text functions keep their signatures and route by source name', () => {
  const f = fixture()
  try {
    f.store.initLogStore()
    const service = f.loadService()
    service.logInfo('main', 'plain runtime message')
    service.logWarn('performance-capture', 'sample 1')
    service.logError('plugin-memory', 'plugin using too much memory')
    service.logDebug('plugin:com.github.eNest.demo:sync', 'from a plugin')
    const rows = f.store.readRecent({})
    const kindOf = source => rows.find(row => row.source === source).kind
    assert.equal(kindOf('main'), 'runtime')
    assert.equal(kindOf('performance-capture'), 'performance')
    assert.equal(kindOf('plugin-memory'), 'performance')
    // 插件上报的来源被拆开：类别是插件，分类名只留插件自己给的那一段，并带上归属。
    const plugin = rows.find(row => row.pluginId === 'com.github.eNest.demo')
    assert.equal(plugin.kind, 'plugin')
    assert.equal(plugin.source, 'plugin:com.github.eNest.demo:sync')
    assert.equal(rows.find(row => row.source === 'performance-capture').level, 'warn')
    assert.equal(rows.find(row => row.source === 'plugin-memory').level, 'error')
  } finally { f.cleanup() }
})

test('writeLog adds time, sequence and pid, clips long messages and never throws', () => {
  const f = fixture()
  try {
    f.store.initLogStore()
    const service = f.loadService()
    service.writeLog({ kind: 'plugin', level: 'warn', source: 'x'.repeat(100), pluginId: 'p', message: 'y'.repeat(20 * 1024) })
    const [row] = f.store.readRecent({})
    assert.equal(row.pid, 4242)
    assert.equal(row.seq, 1)
    assert.equal(typeof row.time, 'number')
    assert.equal(row.source.length, 64)
    assert.ok(row.message.endsWith('[截断]'))
    assert.ok(row.message.length < 20 * 1024)
    assert.doesNotThrow(() => service.writeLog({ kind: 'runtime', level: 'info', source: 'main', message: undefined }))
  } finally { f.cleanup() }
})

test('listLogFiles returns retained files with paths relative to the log root', () => {
  const f = fixture()
  try {
    f.store.initLogStore()
    f.store.writeRecord({ time: f.now(), seq: 1, kind: 'runtime', level: 'info', source: 'main', message: 'a' })
    mkdirSync(join(f.logsRoot, '2026-11-01'))
    writeFileSync(join(f.logsRoot, '2026-11-01', 'runtime.log'), '')
    writeFileSync(join(f.logsRoot, 'main.log'), '')
    const files = f.store.listLogFiles().map(file => file.relative)
    assert.deepEqual(files, ['2026-12-07/runtime.log', 'legacy/main.log'], '超过保留期的那一天不参与导出')
  } finally { f.cleanup() }
})
