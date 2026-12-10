// 插件调用宿主 API 的边界：身份与运行代次始终校验；会弹系统窗口的操作只认用户亲手操作，
// 其余能力在后台与 MCP 调用中同样可用。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const root = new URL('../../../', import.meta.url)

function fixture() {
  const pluginId = 'com.test.permissions', handlers = new Map(), calls = [], saved = new Map()
  const control = { confirm: true, confirmations: [], closed: 0, sections: [], settings: {}, homeRegistrations: [], homeWait: null }
  const shell = { id: 2 }, sender = { id: 1, mainFrame: { url: `enest://plugin/${pluginId}/index.html` }, isDestroyed: () => false }
  const event = { sender, senderFrame: sender.mainFrame }, shellEvent = { sender: shell }
  const manifest = { id: pluginId, name: 'Boundary fixture', version: '1.0.0', main: 'index.html' }
  const mocks = {
    electron: {
      ipcMain: { handle: (name, fn) => handlers.set(name, fn), on() {} },
      dialog: { showMessageBox: async (_win, options) => {
        control.confirmations.push(options)
        return { response: control.confirm ? 1 : 0 }
      } },
      shell: { openExternal: async url => { calls.push({ method: 'openExternal', url }) } },
      Notification: class { show() {} }
    },
    '@main/ipc/ipcSecurity': { handleShellIpc: (name, fn) => handlers.set(name, fn) },
    '@main/logs/logService': { logInfo() {}, logWarn() {} },
    '@main/plugin/PluginRegistry': { pluginRegistry: { get: () => ({ manifest }), getManifest: () => manifest } },
    '@main/plugin/PluginHost': { pluginHost: {
      getPluginIdByWebContentsId: id => id === sender.id ? pluginId : undefined,
      getManifestForWebContents: id => id === sender.id ? manifest : null,
      getContainerWindow: () => ({ isDestroyed: () => false }),
      acquireWindowInteraction: () => () => {},
      setTitle: (id, title) => { calls.push({ method: 'title', id, title }); return true },
      closePlugin: async () => { control.closed++ }
    } },
    '@main/settings/SettingsStore': { settingsStore: {
      getPluginSettings: () => control.settings,
      setPluginSetting: async (_id, key, value) => { control.settings[key] = value }
    } },
    '@main/plugin/localFiles': {
      readLocalFile: (id, args) => { calls.push({ method: 'readLocalFile', id, args }); return 'selected file' },
      pickLocalFiles: (id, args) => { calls.push({ method: 'pickLocalFiles', id, args }); return [{ handleId: 'selected' }] },
      pickLocalSaveFile: (id, args) => { calls.push({ method: 'pickLocalSaveFile', id, args }); return { handleId: 'save-selected' } }
    },
    '@main/plugin/quickInputService': { bindQuickInputHost: host => { control.quickInputHost = host } },
    '@main/plugin/pluginFiles': {
      savePluginFile: (id, args) => { calls.push({ method: 'savePluginFile', id, args }); return { ok: true, path: '/selected/export.txt' } }
    },
    '@main/plugin/pluginBackendRpc': { callPluginBackend: (id, method, args) => { calls.push({ method: 'backend', id, backendMethod: method, args }); return { done: true } } },
    '@main/db/pluginStorage': {
      initPluginStorage() {},
      setPluginStorageValue: (id, key, value) => saved.set(id + ':' + key, value),
      getPluginStorageValue: (id, key) => saved.get(id + ':' + key)
    },
    '@main/theme/themePacks': { themePackRegistry: { registerPlugin: async (pack, source) => { const record = { ...pack, source }; calls.push({ method: 'theme', pack: record }); return record } } },
    '@main/home/homeRegistry': { registerDeclaredHomeContribution: async (source, input) => {
      control.homeRegistrations.push({ source, input })
      if (control.homeWait) await control.homeWait
      return { ok: true, contribution: { ...input, source } }
    } },
    '@main/settings/PluginSettingsBridge': { pluginSettingsBridge: {
      register: (id, section) => control.sections.push({ ...section, pluginId: id }),
      listAll: () => control.sections,
      get: (_id, key) => control.settings[key],
      set: (_id, key, value) => { control.settings[key] = value }
    } },
    '@main/window/createShellWindow': { getShellWebContents: () => shell, sendShellEvent() {} },
    '@main/window/createQuickWindow': { acquireQuickInteraction: () => () => {} },
    '@main/plugin/systemPermissionService': {
      // 系统层权限在本测试里恒放行；它自身的行为由系统权限服务单独验证。
      assertSystemPermission: async () => {},
      requestSystemPermission: async (_id, kind) => ({ kind, status: 'granted' }),
      systemPermissionSnapshot: async kind => ({ kind, status: 'granted' }),
      SYSTEM_PERMISSION_KINDS: ['screen', 'accessibility', 'microphone', 'camera', 'notification']
    }
  }
  const real = new Map([
    ['@shared/types/plugin/presentation', 'src/shared/types/plugin/presentation.ts'],
    ['@shared/types/ipc', 'src/shared/types/ipc.ts'],
    ['@shared/shell/application', 'src/shared/shell/application.ts'],
    ['@shared/plugin/settingsKeys', 'src/shared/plugin/settingsKeys.ts'],
    ['@main/plugin/PluginRuntimeScope', 'src/main/plugin/PluginRuntimeScope.ts'],
    ['@main/plugin/pluginSessionPolicy', 'src/main/plugin/pluginSessionPolicy.ts'],
    ['@main/plugin/pluginInteractionPolicy', 'src/main/plugin/pluginInteractionPolicy.ts'],
    ['@main/plugin/pluginConfirmation', 'src/main/plugin/pluginConfirmation.ts'],
    ['@main/plugin/externalLinkGate', 'src/main/plugin/externalLinkGate.ts'],
    ['@main/ipc/pluginLifecycleHandlers', 'src/main/ipc/pluginLifecycleHandlers.ts'],
    ['@main/ipc/pluginToolsHandlers', 'src/main/ipc/pluginToolsHandlers.ts']
  ])
  const cache = new Map()
  function load(path) {
    if (cache.has(path)) return cache.get(path)
    const source = ts.transpileModule(readFileSync(new URL(path, root), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText
    const module = { exports: {} }
    cache.set(path, module.exports)
    new Function('require', 'module', 'exports', source)(name => {
      if (name in mocks) return mocks[name]
      if (real.has(name)) return load(real.get(name))
      if (name.startsWith('@main/')) return {}
      return require(name)
    }, module, module.exports)
    return module.exports
  }
  const scopes = load(real.get('@main/plugin/PluginRuntimeScope'))
  const scope = scopes.createRuntimeScope({ pluginId, generation: 1, wcId: sender.id })
  const interaction = load(real.get('@main/plugin/pluginInteractionPolicy'))
  const channels = load(real.get('@shared/types/ipc')).IpcChannels
  load('src/main/ipc/pluginHandlers.ts').registerPluginHandlers()
  return {
    pluginId, manifest, calls, control, scope, interaction, event,
    call: (method, args = [], ev = event, requestedId) => handlers.get(channels.PluginCall)(ev, { method, args, pluginId: requestedId }),
    registerHome: (input, ev = event) => handlers.get(channels.PluginHomeRegister)(ev, input),
    // 模拟后台运行或 MCP 工具调用：这些上下文不能弹任何系统窗口。
    background: () => interaction.acquireNonInteractive(scope, 'test background')
  }
}

test('basic capabilities work without any declaration or consent', async () => {
  const f = fixture()
  try {
    assert.deepEqual(await f.call('storage.set', ['draft', 'local data']), { ok: true, data: true })
    assert.deepEqual(await f.call('storage.get', ['draft']), { ok: true, data: 'local data' })
    assert.equal((await f.call('ui.setTitle', ['Draft'])).ok, true)
    const result = await f.call('theme.register', [{ id: 'fixture', source: 'forged-source', tokens: { '--accent': '#eee' } }])
    assert.equal(result.data.source, f.pluginId)
    assert.deepEqual(f.control.confirmations, [])
  } finally { await f.scope.dispose() }
})

test('home registration is source-bound, frame-verified and invalidated when its plugin runtime closes', async () => {
  const f = fixture()
  try {
    const home = { source: 'com.forged.source', id: 'dashboard', version: 1, entry: 'homes/dashboard.html', variants: ['ink'] }
    const registered = await f.registerHome(home)
    assert.equal(registered.ok, true)
    assert.equal(registered.contribution.source, f.pluginId)
    assert.deepEqual(f.control.homeRegistrations, [{ source: f.pluginId, input: home }])
    assert.equal((await f.registerHome(home, { ...f.event, senderFrame: { url: f.event.sender.mainFrame.url } })).error, 'unauthorized sender')
    assert.equal((await f.registerHome(home, { ...f.event, sender: { ...f.event.sender, id: 10 } })).error, 'unauthorized sender')
    let release
    f.control.homeWait = new Promise(resolve => { release = resolve })
    const pending = f.registerHome(home)
    f.scope.markClosing()
    release()
    assert.match((await pending).error, /closing or stale/)
    assert.match((await f.registerHome(home)).error, /closing or stale/)
    assert.equal(f.control.homeRegistrations.length, 2)
  } finally { await f.scope.dispose() }
})

test('user-selected file routes keep the verified owner and never ask for consent', async () => {
  const f = fixture()
  try {
    const routes = [
      ['localFiles.read', { handleId: 'selected', encoding: 'text' }, 'readLocalFile', 'selected file'],
      ['localFiles.pick', { access: 'read' }, 'pickLocalFiles', [{ handleId: 'selected' }]],
      ['localFiles.pick', { access: 'write' }, 'pickLocalFiles', [{ handleId: 'selected' }]],
      ['localFiles.pickSave', { defaultName: 'draft.txt' }, 'pickLocalSaveFile', { handleId: 'save-selected' }],
      ['shell.saveFile', { filename: 'export.txt', content: 'export' }, 'savePluginFile', { ok: true, path: '/selected/export.txt' }],
      ['shell.saveTextFile', { defaultName: 'notes.txt', content: 'notes' }, 'savePluginFile', { ok: true, path: '/selected/export.txt' }]
    ]
    for (const [method, args, service, data] of routes) {
      assert.deepEqual(await f.call(method, [args]), { ok: true, data }, method)
      assert.deepEqual(f.calls.at(-1), { method: service, id: f.pluginId, args }, method)
    }
    assert.equal('permissions' in f.manifest, false)
    assert.deepEqual(f.control.confirmations, [])
    const count = f.calls.length
    assert.equal((await f.call('localFiles.read', [{ handleId: 'selected' }], f.event, 'com.other.plugin')).error, 'plugin id mismatch')
    assert.equal((await f.call('shell.saveFile', [routes[4][1]], { ...f.event, senderFrame: { url: f.event.sender.mainFrame.url } })).error, 'unauthorized sender')
    f.scope.markClosing()
    assert.match((await f.call('localFiles.pickSave', [{}])).error, /closing or stale/)
    assert.equal(f.calls.length, count, 'identity and runtime checks run before file services')
  } finally { await f.scope.dispose() }
})

test('window-opening capabilities are rejected for background and MCP callers', async () => {
  const f = fixture()
  try {
    const release = f.background()
    // 会弹系统窗口的操作：后台调用一律拒绝，并说明需要用户亲手操作。
    for (const method of ['localFiles.pick', 'localFiles.reveal', 'shell.openExternal', 'ui.openInShell', 'launcher.authorizeSession']) {
      const result = await f.call(method, ['https://example.invalid'])
      assert.equal(result.ok, false, method)
      assert.match(result.error, /需要你在插件里亲手操作/, method)
      assert.equal(result.errorCode, 'interaction-required', method)
    }
    // 不弹窗口的能力在后台放行。
    for (const method of ['storage.get', 'clipboard.readText', 'screen.capture']) {
      const result = await f.call(method, ['draft'])
      assert.notEqual(result.errorCode, 'interaction-required', method)
    }
    release()
  } finally { await f.scope.dispose() }
})

test('built-in settings cannot read or overwrite host reserved keys', async () => {
  const f = fixture()
  try {
    f.control.settings.permissionGrants = { 'config.agent.read': 'deny' }
    const items = ['permissionGrants', '__proto__', 'constructor', 'prototype', '', 'density'].map(key => ({ key, type: 'text', label: key }))
    assert.equal((await f.call('settings.register', [{ id: 'display', title: 'Display', items }])).ok, true)
    assert.deepEqual(f.control.sections[0].items.map(item => item.key), ['density'])
    f.control.sections[0].items.push({ key: 'permissionGrants', type: 'text' })
    for (const key of ['permissionGrants', '__proto__', 'constructor', 'prototype', '']) {
      assert.deepEqual(await f.call('settings.get', [key]), { ok: false, error: 'reserved plugin settings key' })
      assert.deepEqual(await f.call('settings.set', [key, { 'config.agent.read': 'allow' }]), { ok: false, error: 'reserved plugin settings key' })
    }
    assert.deepEqual(f.control.settings.permissionGrants, { 'config.agent.read': 'deny' })
  } finally { await f.scope.dispose() }
})

test('generic backend IPC rejects forged and stale callers before dispatch', async () => {
  const f = fixture()
  try {
    assert.deepEqual(await f.call('backend.call', ['echo', [1]]), { ok: true, data: { done: true } })
    assert.deepEqual(f.calls, [{ method: 'backend', id: f.pluginId, backendMethod: 'echo', args: [1] }])
    assert.equal((await f.call('backend.call', ['echo', []], f.event, 'com.other')).error, 'plugin id mismatch')
    assert.equal((await f.call('backend.call', ['echo', []], { ...f.event, senderFrame: { url: f.event.sender.mainFrame.url } })).error, 'unauthorized sender')
    let resolve; f.control.wait = new Promise(r => { resolve = r })
    const late = f.call('backend.call', ['echo', []]); await Promise.resolve(); f.scope.markClosing(); resolve()
    assert.match((await late).error, /closing or stale/); assert.equal(f.calls.length, 1)
  } finally { await f.scope.dispose() }
})

test('basic capabilities retain sender/runtime ownership', async () => {
  const f = fixture()
  try {
    assert.equal((await f.call('storage.get', ['draft'], { ...f.event, senderFrame: { url: f.event.sender.mainFrame.url } })).error, 'unauthorized sender')
    assert.equal((await f.call('storage.get', ['draft'], f.event, 'com.other.plugin')).error, 'plugin id mismatch')
    assert.equal(f.calls.length, 0)
  } finally { await f.scope.dispose() }
})

test('system permission methods validate the kind and never open a window for background callers', async () => {
  const f = fixture()
  try {
    assert.equal((await f.call('system.permission.status', ['screen'])).ok, true)
    assert.equal((await f.call('system.permission.status', ['not-a-kind'])).ok, false)
    const release = f.background()
    const requested = await f.call('system.permission.request', ['screen'])
    assert.equal(requested.ok, false)
    assert.equal(requested.errorCode, 'interaction-required')
    release()
    assert.equal((await f.call('system.permission.request', ['camera'])).ok, true)
  } finally { await f.scope.dispose() }
})
