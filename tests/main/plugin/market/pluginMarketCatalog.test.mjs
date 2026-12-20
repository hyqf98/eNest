// 市场目录：验证「启动只拉一次、手动刷新才再联网、并发共用请求」。
// 复用 pluginStartup.test.mjs 的加载器做法，给 sqlite 换成内存假实现。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const sourceRoot = fileURLToPath(new URL('../../../../src/', import.meta.url))

function fixture() {
  const state = { fetches: 0, remote: [], changes: 0, settled: [], kv: new Map() }
  const mocks = {
    '@main/plugin/market/marketClient': { fetchRemoteMarket: async () => {
      state.fetches++
      return state.fetch ? await state.fetch() : structuredClone(state.remote)
    } },
    '@main/db/sqliteService': { kvGet: k => state.kv.get(k) ?? null, kvSet: (k, v) => state.kv.set(k, v) },
    '@main/logs/logService': { logInfo() {}, logWarn() {} },
  }
  function load(name) {
    if (Object.hasOwn(mocks, name)) return mocks[name]
    if (!name.startsWith('@') && !name.startsWith('.')) return require(name)
    const path = join(sourceRoot, name.slice(1))
    const exports = {}
    const script = ts.transpileModule(readFileSync(`${path}.ts`, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
    }).outputText
    new Function('require', 'exports', script)(specifier => load(specifier), exports)
    return exports
  }
  const { PluginMarketCatalog } = load('@main/plugin/market/pluginMarketCatalog')
  return { state, catalog: new PluginMarketCatalog(() => { state.changes++ }, changed => { state.settled.push(changed) }) }
}

test('启动路径只联网一次，之后读缓存；手动刷新才重新联网', async () => {
  const { state, catalog } = fixture()
  state.remote = [{ id: 'a', name: 'A', version: '1.0.0' }]
  await catalog.refreshRemoteMarket()   // 启动那次
  await catalog.refreshRemoteMarket()   // 之后的扫描
  await catalog.getMarketStatus()       // 状态查询（不刷新）
  assert.equal(state.fetches, 1, '启动之后不应再联网')
  assert.equal(catalog.getRemoteMarket().length, 1)
  assert.equal(state.changes, 1, '内容有变才通知一次')
  state.remote = [{ id: 'a', name: 'A', version: '2.0.0' }]
  await catalog.refreshRemoteMarket(true)  // 手动刷新
  assert.equal(state.fetches, 2, '手动刷新要重新联网')
  assert.equal(catalog.getRemoteEntry('a').version, '2.0.0')
  assert.equal(state.changes, 2)
})

test('内容没变时不通知首页；手动刷新与进行中的请求共用', async () => {
  const { state, catalog } = fixture()
  state.remote = [{ id: 'a', name: 'A', version: '1.0.0' }]
  await catalog.refreshRemoteMarket(true)
  await catalog.refreshRemoteMarket(true)
  assert.equal(state.changes, 1, '同样的内容不应重复通知')
  await Promise.all([catalog.refreshRemoteMarket(true), catalog.refreshRemoteMarket(true), catalog.getMarketStatus(true)])
  assert.equal(state.fetches, 3, '前面串行两次各发一次，并发的三个共用一次')
})

test('加载阶段区分 loading、ready、error，并在每次请求结束时通知一次', async () => {
  const gate = Promise.withResolvers()
  const { state, catalog } = fixture()
  state.fetch = () => gate.promise
  assert.equal(catalog.getMarketLoadState(), 'idle')
  const loading = catalog.refreshRemoteMarket(true)
  assert.equal(catalog.getMarketLoadState(), 'loading')
  gate.resolve([{ id: 'a', name: 'A', version: '1.0.0' }])
  await loading
  assert.equal(catalog.getMarketLoadState(), 'ready')
  assert.deepEqual(state.settled, [true])

  state.fetch = async () => [{ id: 'a', name: 'A', version: '1.0.0' }]
  await catalog.refreshRemoteMarket(true)
  assert.equal(catalog.getMarketLoadState(), 'ready')
  assert.deepEqual(state.settled, [true, false], '内容没变也要通知加载完成')

  state.fetch = async () => []
  await catalog.refreshRemoteMarket(true)
  assert.equal(catalog.getMarketLoadState(), 'error')
  assert.deepEqual(state.settled, [true, false, false], '加载失败也要通知完成')
})

test('磁盘缓存：启动读回上次结果，联网失败时目录仍可用', async () => {
  const first = fixture()
  first.state.remote = [{ id: 'a', name: 'A', version: '1.0.0' }]
  await first.catalog.refreshRemoteMarket(true)
  assert.ok(first.state.kv.has('market:cache:v1'), '成功拉取后要落盘')

  const second = fixture()
  second.state.kv = first.state.kv
  second.catalog.loadCachedMarket()
  assert.equal(second.catalog.getRemoteEntry('a').version, '1.0.0', '启动应直接读到磁盘缓存')
  assert.equal(second.state.changes, 0, '读缓存不通知首页')
  second.state.remote = []
  const status = await second.catalog.getMarketStatus(true)
  assert.equal(status.state, 'offline')
  assert.equal(second.catalog.getRemoteMarket().length, 1, '离线保留上次目录')
})

test('磁盘缓存损坏时按无缓存处理，不影响之后的联网拉取', async () => {
  const { state, catalog } = fixture()
  state.kv.set('market:cache:v1', '{not json')
  catalog.loadCachedMarket()
  assert.equal(catalog.getRemoteMarket().length, 0)
  state.remote = [{ id: 'a', name: 'A', version: '1.0.0' }]
  await catalog.refreshRemoteMarket(true)
  assert.equal(catalog.getRemoteMarket().length, 1, '缓存损坏不影响之后拉取')
})

test('磁盘缓存里的条目要逐条校验形状：坏的滤掉，好的保留', () => {
  const good = { id: 'good', name: 'Good', version: '1.0.0' }
  const { state, catalog } = fixture()
  state.kv.set('market:cache:v1', JSON.stringify({ plugins: [good, { id: 'no-name', version: '1.0.0' }, null, 'junk', { id: '', name: 'Empty', version: '1' }] }))
  catalog.loadCachedMarket()
  // 好条目夹在坏条目中间：既不能全丢（太严），也不能把坏条目带进来（没校验）
  assert.deepEqual(catalog.getRemoteMarket().map(entry => entry.id), ['good'], '只保留形状完整的条目')
  assert.deepEqual({ ...catalog.getRemoteEntry('good') }, good, '保留的条目内容不变')
  assert.equal(catalog.getRemoteEntry('no-name'), undefined)
})
