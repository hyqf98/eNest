import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = readFileSync(new URL('../../../src/main/proxy/proxyService.ts', import.meta.url), 'utf8')
const script = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText

function fixture(env = {}) {
  const probes = [], partitions = [], dispatchers = [], settings = []
  const target = id => ({ setProxy: async options => { settings.push({ id, ...options }) } })
  const mocks = {
    'node:child_process': {
      execFile(command, args, options, callback) { probes.push({ command, args, options, callback }) }
    },
    electron: { session: {
      defaultSession: target('default'),
      fromPartition(id) { partitions.push(id); return target(id) }
    } },
    undici: {
      Agent: class {}, ProxyAgent: class {}, EnvHttpProxyAgent: class {},
      setGlobalDispatcher() { dispatchers.push(env.HTTPS_PROXY) }
    },
    '@shared/shell/application': { SHELL_PARTITION: 'shell' },
    '@main/logs/logService': { logInfo() {}, logWarn() {} },
    '@main/settings/SettingsStore': { settingsStore: { getAll: () => ({ general: { proxy: { type: 'system' } } }) } }
  }
  const api = {}
  new Function('require', 'exports', 'process', script)(name => mocks[name] ?? require(name), api, { platform: 'darwin', env })
  return { api, probes, dispatchers, settings, partitions, target, env }
}

test('启动等待一次异步系统代理读取，首批请求与后台进程共用解析结果', async () => {
  const { api, probes, dispatchers, settings, env } = fixture()
  const startup = api.applyProxyFromSettings()
  const concurrent = api.applyProxy({ type: 'system' })
  assert.equal(probes.length, 1)
  assert.equal(probes[0].command, 'scutil')
  assert.deepEqual(probes[0].args, ['--proxy'])
  assert.equal(probes[0].options.timeout, 1500)
  assert.equal(dispatchers.length, 0)
  probes[0].callback(null, 'HTTPSEnable : 1\nHTTPSProxy : 127.0.0.1\nHTTPSPort : 7888')
  await Promise.all([startup, concurrent])
  assert.deepEqual(dispatchers, ['http://127.0.0.1:7888'])
  assert.equal(api.resolveEffectiveProxyUrl(), env.HTTPS_PROXY)
  assert.equal(api.resolveEffectiveProxyUrl(), env.HTTP_PROXY)
  assert.equal(probes.length, 1)
  assert.deepEqual(settings.map(item => item.mode), ['system', 'system'])
})

test('迟到的系统代理结果不覆盖手动配置，切换只触及已创建的插件会话', async () => {
  const { api, probes, partitions, settings, target } = fixture()
  const early = api.applyProxy({ type: 'system' })
  const plugin = target('opened')
  await api.applyProxyToPluginPartition('com.test.opened', plugin)
  await api.applyProxy({ type: 'http', host: 'localhost', port: 8123 })
  probes[0].callback(null, 'HTTPEnable : 1\nHTTPProxy : localhost\nHTTPPort : 9999')
  await early
  assert.equal(api.resolveEffectiveProxyUrl(), 'http://localhost:8123')
  assert.deepEqual(partitions, ['shell'])
  assert.deepEqual(settings.map(item => item.id), ['default', 'shell', 'opened'])
  await api.applyProxyToPluginPartition('com.test.later', target('later'))
  assert.equal(settings.at(-1).proxyRules, 'http://localhost:8123')
  const restore = api.applyProxy({ type: 'system' })
  assert.equal(probes.length, 2)
  probes[1].callback(new Error('timeout'))
  await restore
  assert.equal(api.resolveEffectiveProxyUrl(), '')
  assert.deepEqual(settings.slice(-4).map(item => item.mode), ['system', 'system', 'system', 'system'])
})

test('系统模式恢复继承的代理地址，不重复探测或沿用手动地址', async () => {
  const { api, probes, env } = fixture({ HTTPS_PROXY: 'http://localhost:8123', NO_PROXY: 'localhost' })
  await api.applyProxy({ type: 'http', host: 'localhost', port: 9000 })
  await api.applyProxy({ type: 'system' })
  assert.equal(api.resolveEffectiveProxyUrl(), 'http://localhost:8123')
  assert.equal(probes.length, 0)
  await api.applyProxy({ type: 'none' })
  assert.equal(api.resolveEffectiveProxyUrl(), '')
  assert.deepEqual(env, { HTTPS_PROXY: 'http://localhost:8123', NO_PROXY: 'localhost' })
})
