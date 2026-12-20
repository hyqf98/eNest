import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as files from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const sourceRoot = fileURLToPath(new URL('../../../src/', import.meta.url))

function fixture(root) {
  const state = { events: [], remote: [], fetches: 0, validatorLoads: 0, iconBytes: [], imageBytes: [], resolved: [] }
  const mocks = {
    electron: { app: { getVersion: () => '1.0.0' } },
    '@main/paths/pathsService': { getAppPaths: () => ({ plugins: root }), getAppPathsGeneration: () => 1 },
    '@main/plugin/pluginEnabledStore': { isEnabledSync: () => true, loadDisabledIds: async () => {} },
    '@main/plugin/market/marketClient': { fetchRemoteMarket: async () => { state.fetches++; return structuredClone(state.remote) } },
    '@main/contrib/ContributionRegistry': { contributionRegistry: { listSlot: () => [], registerManifestContributes() {} } },
    '@main/theme/themePacks': {}, '@main/dev/devPluginRuntime': {}, '@main/dev/devPluginsStore': {},
    '@main/logs/logService': { logInfo() {}, logWarn() {} },
    '@main/window/createShellWindow': { sendShellEvent: event => state.events.push(event) },
    './pluginInstallTasks': { readPluginBuildRevision: async path => path },
    'node:fs/promises': {
      ...files,
      realpath(path) { state.resolved.push(basename(path)); return files.realpath(path) },
      async open(...args) {
        const file = await files.open(...args)
        const sizes = args[0].endsWith('.svg') ? state.iconBytes : state.imageBytes
        let total = 0
        return {
          async read(...parameters) {
            const result = await file.read(...parameters)
            total += result.bytesRead
            return result
          },
          stat: () => file.stat(),
          close() { sizes.push(total); return file.close() }
        }
      }
    }
  }
  const modules = new Map()
  function load(name, directory = sourceRoot) {
    if (Object.hasOwn(mocks, name)) return mocks[name]
    if (name === 'ajv/dist/2020.js') state.validatorLoads++
    if (!name.startsWith('@') && !name.startsWith('.')) return require(name)
    const path = name.startsWith('@') ? join(sourceRoot, name.slice(1)) : join(directory, name)
    if (path.endsWith('.json')) return require(path)
    if (modules.has(path)) return modules.get(path)
    const exports = {}
    modules.set(path, exports)
    const script = ts.transpileModule(readFileSync(`${path}.ts`, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
    }).outputText
    new Function('require', 'exports', script)(specifier => load(specifier, dirname(path)), exports)
    return exports
  }
  const registry = new (load('@main/plugin/PluginRegistry').PluginRegistry)()
  return { registry, state, installer: load('@main/plugin/PluginInstaller') }
}

async function writePackage(root, id, version, jpeg = false) {
  const directory = join(root, id, version)
  const image = Buffer.alloc(128 * 1024)
  if (jpeg) {
    image.set([0xff, 0xd8, 0xff, 0xe1, 0xf0, 0])
    image.set([0xff, 0xe2, 0x0f, 0xf8], 0xf004)
    image.set([0xff, 0xc0, 0, 17, 8, 3, 32, 4, 176], 0xf004 + 0x0ffa)
  } else {
    image.set([137, 80, 78, 71, 13, 10, 26, 10])
    image.writeUInt32BE(1200, 16)
    image.writeUInt32BE(800, 20)
  }
  const screenshot = `assets/market/screenshots/main.${jpeg ? 'jpg' : 'png'}`
  const manifest = {
    id, version, name: id, main: 'index.html', description: 'Fixture', icon: 'assets/market/icon.svg',
    market: { readme: 'assets/market/README.md', screenshots: [screenshot] }
  }
  await files.mkdir(join(directory, dirname(screenshot)), { recursive: true })
  await files.writeFile(join(directory, 'plugin.json'), JSON.stringify(manifest))
  await files.writeFile(join(directory, manifest.main), '<html></html>')
  await files.writeFile(join(directory, manifest.icon), '<svg viewBox="0 0 16 16"/>')
  await files.writeFile(join(directory, manifest.market.readme), 'Fixture')
  await files.writeFile(join(directory, screenshot), image)
  return directory
}

test('扫描按插件加锁，最多两个并发，坏版本回退并按目录顺序整批发布', { timeout: 10000 }, async context => {
  const root = await files.mkdtemp(join(tmpdir(), 'enest-plugin-scan-'))
  context.after(() => files.rm(root, { recursive: true, force: true }))
  const { registry, state, installer } = fixture(root)
  assert.equal(state.validatorLoads, 0)
  for (const id of ['com.test.first', 'com.test.second', 'com.test.third']) await writePackage(root, id, '1.0.0', id === 'com.test.second')
  const ids = await files.readdir(root)
  const invalid = await writePackage(root, ids[0], '2.0.0')
  await files.writeFile(join(invalid, 'assets/market/icon.svg'), '<svg viewBox="0 0 16 16"/>' + ' '.repeat(128 * 1024))
  const original = installer.withInstallLock
  const gate = Promise.withResolvers()
  let active = 0, peak = 0
  installer.withInstallLock = (id, action) => original(id, async () => {
    active++
    peak = Math.max(peak, active)
    try {
      if (id === ids[0]) await gate.promise
      return await action()
    } finally {
      active--
      if (id === ids[2]) gate.resolve()
    }
  })
  const scan = registry.scan()
  await gate.promise
  assert.equal(registry.getInstalledDescriptors().length, 0)
  await scan
  assert.equal(peak, 2)
  assert.equal(state.validatorLoads, 1)
  assert.deepEqual(registry.getInstalledDescriptors().map(item => item.id), ids)
  assert.equal(registry.getManifest(ids[0]).version, '1.0.0')
  assert.equal(state.resolved.filter(name => name === 'icon.svg').length, 4)
  assert.equal(Math.max(...state.iconBytes), 64 * 1024 + 1)
  assert.equal(state.imageBytes.length, 4)
  assert.ok(state.imageBytes.every(bytes => bytes <= 3 * 4096))
  assert.ok(state.imageBytes.some(bytes => bytes > 4096))
  assert.equal(registry.getCatalogRevision(), registry.getInstalledRevision())
})

test('市场状态和刷新共享一次提交，同版本元数据变化不使本地缓存失效，离线保留目录', async () => {
  const { registry, state } = fixture()
  const descriptors = registry.getInstalledDescriptors()
  let installedNotifications = 0
  registry.onInstalledChanged(() => { installedNotifications++ })
  const plugin = { id: 'com.test.market', version: '1.0.0', name: 'Market', tags: ['old'] }
  state.remote = [plugin]
  await registry.getMarketStatus(true)
  assert.equal(registry.getCatalogRevision(), 1)
  state.remote = [{ ...plugin, tags: ['new'] }]
  await Promise.all([registry.refreshRemoteMarket(true), registry.getMarketStatus(true), registry.refreshRemoteMarket(true)])
  assert.equal(state.fetches, 2)
  await registry.refreshRemoteMarket(true)
  state.remote = []
  assert.equal((await registry.getMarketStatus(true)).state, 'offline')
  assert.equal(registry.getMarketLoadState(), 'error')
  assert.deepEqual(registry.getRemoteEntry(plugin.id).tags, ['new'])
  assert.equal(registry.getCatalogRevision(), 2)
  assert.deepEqual(state.events, [
    { type: 'market-changed' }, { type: 'market-changed' },
    { type: 'market-settled' }, { type: 'market-settled' }
  ])
  assert.equal(registry.getInstalledRevision(), 0)
  assert.equal(installedNotifications, 0)
  assert.equal(registry.getInstalledDescriptors(), descriptors)
  assert.equal(state.validatorLoads, 0)
})
