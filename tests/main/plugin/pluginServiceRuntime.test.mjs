// 常驻服务的声明解析、期望状态与监听地址边界；服务进程的拉起依赖 Electron，这里只测纯逻辑部分。
import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { resolve } from 'node:path'

const load = async (entry, stubs = {}) => {
  // 源码用 @shared 等别名做跨目录导入；裸 esbuild 不读 electron.vite.config，这里显式给出绝对路径。
  const result = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'node',
    alias: { '@shared': resolve('src/shared'), '@main': resolve('src/main') }, plugins: stubs.plugin ? [stubs.plugin] : [] })
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'))
}
const declaration = await load('src/main/plugin/pluginServiceDeclaration.ts')

/** 运行时模块只取地址校验；把 Electron 与宿主服务替换成空桩，避免加载真实主进程依赖。 */
const hollow = {
  name: 'hollow-host-modules',
  setup(builder) {
    builder.onResolve({ filter: /^(electron|@main\/.*)$/ }, args => ({ path: args.path, namespace: 'hollow' }))
    builder.onLoad({ filter: /.*/, namespace: 'hollow' }, args => {
      if (args.path === 'electron') return { contents: 'export const utilityProcess = { fork() { throw new Error("not in tests") } }; export const session = {};' }
      if (args.path.endsWith('logService')) return { contents: 'export const logInfo = () => {}; export const logWarn = () => {};' }
      return { contents: 'export const pluginRegistry = { getManifest: () => null }; export const pluginHost = { sendEvent() {} }; export const settingsStore = { getPluginSettings: () => ({}) }; export const allowPluginEndpoint = () => () => {}; export const registerPluginProcess = () => () => {}; export const resolveEffectiveProxyUrl = () => ""; export const ensurePluginExtensionRoot = () => ""; export const getAppPaths = () => ({}); export const retainAppPaths = () => () => {}; export const getFixedDataRoot = () => undefined; export const resolveBackendFile = () => "";' }
    })
  }
}
const runtime = await load('src/main/plugin/pluginServiceRuntime.ts', { plugin: hollow })

test('service declaration requires a setting key so residency is always an explicit user choice', () => {
  assert.deepEqual(declaration.parseServiceDeclaration({ name: 'upload', setting: 'serviceEnabled', defaultPort: 36677 }),
    { name: 'upload', setting: 'serviceEnabled', loopbackOnly: true, defaultPort: 36677 })
  // 没有 setting、名字非法、端口越界、键为宿主保留键：都按不合法处理
  for (const bad of [
    { name: 'upload' }, { name: '', setting: 'on' }, { name: 'a b', setting: 'on' },
    { name: 'upload', setting: 'permissionGrants' }, { name: 'upload', setting: '__proto__' },
    { name: 'upload', setting: 'on', defaultPort: 0 }, { name: 'upload', setting: 'on', defaultPort: 65536 },
    { name: 'upload', setting: 'on', defaultPort: 1.5 }, { name: 'upload', setting: 'on', loopbackOnly: 'yes' }, null, [], 'x'
  ]) assert.equal(declaration.parseServiceDeclaration(bad), null, JSON.stringify(bad))
})

test('desired state follows the declared setting and never defaults to running', () => {
  const manifest = { backend: { entry: 'backend/index.cjs', service: { name: 'upload', setting: 'serviceEnabled' } }, permissions: ['backend.node', 'service.listen'] }
  assert.equal(declaration.serviceDeclarationOf(manifest).name, 'upload')
  assert.equal(declaration.desiredServiceSetting(manifest, {}), false)
  assert.equal(declaration.desiredServiceSetting(manifest, { serviceEnabled: false }), false)
  assert.equal(declaration.desiredServiceSetting(manifest, { serviceEnabled: true }), true)
  // 只认严格的 true：字符串、数字 1 都不能开启一个常驻进程
  for (const value of ['true', 1, 'yes', null]) assert.equal(declaration.desiredServiceSetting(manifest, { serviceEnabled: value }), false)
  assert.equal(declaration.desiredServiceSetting({ backend: { entry: 'backend/index.cjs' } }, { serviceEnabled: true }), false)
  assert.equal(declaration.desiredServiceSetting(null, { serviceEnabled: true }), false)
})

test('declaring a service requires both permissions', () => {
  const withPermissions = permissions => ({ permissions })
  assert.equal(declaration.declaresServicePermissions(withPermissions(['backend.node', 'service.listen'])), true)
  assert.equal(declaration.declaresServicePermissions(withPermissions(['service.listen'])), false)
  assert.equal(declaration.declaresServicePermissions(withPermissions(['backend.node'])), false)
  assert.equal(declaration.declaresServicePermissions(null), false)
})

test('only the declared service setting key is writable by the plugin page', () => {
  const manifest = { backend: { entry: 'backend/index.cjs', service: { name: 'upload', setting: 'serviceEnabled' } } }
  assert.equal(declaration.isServiceSettingKey(manifest, 'serviceEnabled'), true)
  assert.equal(declaration.isServiceSettingKey(manifest, 'other'), false)
  assert.equal(declaration.isServiceSettingKey(manifest, 42), false)
  assert.equal(declaration.isServiceSettingKey({ backend: { entry: 'backend/index.cjs' } }, 'serviceEnabled'), false)
})

test('reported listen address must be a bare http origin on loopback unless wider access is declared', () => {
  const loopback = runtime.sanitizeServiceAddress
  for (const ok of ['http://127.0.0.1:36677', 'http://127.0.0.1:36677/', 'http://localhost:8080', 'http://[::1]:9000']) {
    assert.equal(loopback(ok, true), new URL(ok).origin, ok)
  }
  // 非回环主机只有在 loopbackOnly 为 false 时才接受
  assert.equal(loopback('http://192.168.1.5:36677', true), '')
  assert.equal(loopback('http://192.168.1.5:36677', false), 'http://192.168.1.5:36677')
  // 带凭据、路径、查询、片段、非 http、畸形值：一律拒绝
  for (const bad of [
    'https://127.0.0.1:36677', 'http://user:pass@127.0.0.1:36677', 'http://127.0.0.1:36677/upload',
    'http://127.0.0.1:36677?key=x', 'http://127.0.0.1:36677#x', 'ftp://127.0.0.1', 'not a url', '', 42, null, undefined
  ]) assert.equal(loopback(bad, false), '', String(bad))
})

test('service status reports enabled separately from the process state', () => {
  // 没有声明服务的插件：stopped 且 enabled 为 false（settingsStore 桩返回空设置）
  const status = runtime.serviceStatus('com.example.none')
  assert.equal(status.state, 'stopped')
  assert.equal(status.enabled, false)
  assert.equal(status.address, '')
})
