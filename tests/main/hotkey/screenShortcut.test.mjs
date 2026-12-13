import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { setImmediate as nextTurn } from 'node:timers/promises'
import test from 'node:test'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const adapters = {
  'fixture': `export const state = { actions: [], bindings: [], keys: new Map(), handlers: new Map(), permission: 'granted',
    display: { id: 0, bounds: { x: -1024, y: 100, width: 1024, height: 768 }, rotation: 0, scaleFactor: 2 },
    tick: 0, visible: false, enabled: true, revision: 'build' }`,
  electron: `import { state } from 'fixture'
    export const ipcMain = { handle: (key, fn) => state.handlers.set(key, fn), on: (key, fn) => state.handlers.set(key, fn) }
    export const app = { once() {}, commandLine: { getSwitchValue: () => 'x11' } }
    export const globalShortcut = { register: (key, fn) => !!state.keys.set(key, fn), unregister: key => state.keys.delete(key), isRegistered: key => state.keys.has(key) }
    export const screen = { getCursorScreenPoint: () => ({ x: -200, y: 340 }), getDisplayNearestPoint: () => state.display,
      getPrimaryDisplay: () => ({ ...state.display, id: 2 }), getAllDisplays: () => [state.display, screen.getPrimaryDisplay()] }
    export const systemPreferences = { getMediaAccessStatus: () => state.permission }
    export const dialog = { async showMessageBox(...args) {
      const options = args.at(-1)
      state.guide = { parent: args.length === 2 ? args[0] : undefined, ...options }
      return state.onGuide?.(options) ?? { response: 1 }
    } }
    export const shell = { async openExternal(url) { state.opened = url } }
    export const nativeImage = {}, desktopCapturer = { async getSources({ thumbnailSize }) {
      const stamp = ++state.tick
      state.actions.push(['capture', stamp, thumbnailSize])
      if (state.consent) state.permission = state.consent
      return screen.getAllDisplays().map(display => ({ display_id: String(display.id), thumbnail: { isEmpty: () => false,
        getScaleFactors: () => [1], getSize: () => thumbnailSize, toDataURL: () => 'frame-' + stamp + '-' + display.id } }))
    } }`,
  '@main/clipboard/nativeClipboard': 'export const nativePermissionState = () => {}, requestNativePermission = () => {}',
  '@main/settings/SettingsStore': `import { state } from 'fixture'
    export const defaultQuickHotkeys = () => [], settingsStore = { getPluginShortcuts: () => structuredClone(state.bindings),
      setPluginShortcuts: next => { state.bindings = structuredClone(next) }, onPluginSettingChanged() {} }`,
  '@main/plugin/PluginRegistry': `import { state } from 'fixture'
    export const pluginRegistry = { get: () => ({ installed: true, enabled: state.enabled }), getBuildRevision: () => state.revision,
      isEnabled: () => state.enabled, getManifest: () => state.manifest, onInstalledChanged() {},
      getInstalledDescriptors: () => [{ id: 'screen', enabled: state.enabled, manifest: state.manifest }] }`,
  '@main/plugin/PluginHost': `import { state } from 'fixture'
    export const pluginHost = { getPluginIdByWebContentsId: () => 'screen', getMcpRuntime: () => state.runtime,
      getContainerWindow: () => ({ isDestroyed: () => false, isVisible: () => false, show: () => state.actions.push('show') }),
      acquireWindowInteraction: () => () => {},
      onMcpRuntimeRetired() {}, onPluginUnblocked() {}, isBlockedForOpen: () => false,
      async ensureRunningForActivation() { await state.startup; state.actions.push('ready'); return state.runtime } }`,
  '@main/launcher/pluginLauncher': `import { state } from 'fixture'; export async function launchPlugin(request) { state.actions.push(['view', request]); return { ok: true } }`,
  '@main/window/createQuickWindow': `import { state } from 'fixture'; export const acquireQuickInteraction = () => () => {},
    isQuickVisible = () => state.visible, hideQuickWindow = () => { state.visible = false; state.actions.push('hide') }`,
  '@main/window/createShellWindow': `import { state } from 'fixture'; export const getMainWindow = () => undefined, sendShellEvent = event => { if (event.type === 'plugin-toast') state.toast = event.message }`,
  '@main/logs/logService': 'export const logInfo = () => {}, logWarn = () => {}, logError = () => {}',
  '@main/plugin/pluginSessionPolicy': 'export const isPluginPageUrl = () => true',
  '@main/plugin/activityRegistry': 'export const acquirePluginActivity = () => () => {}',
  '@main/settings/PluginSettingsBridge': 'export const pluginSettingsBridge = {}',
  '@main/ipc/ipcSecurity': 'export const assertSurfaceSender = () => {}',
  './launchIndex': 'export const initializeLaunchIndex = () => {}, onLaunchIndexDirty = () => {}, getLaunchIndexState = () => ({}), replaceLaunchIndex = () => {}',
  './forcedHotkeys': 'export const configuredChordOwner = () => undefined, registerForcedDispatcher = () => {}, syncForcedHotkeys = () => ({ok:true})',
  './forceHotkey': 'export const canForceHotkey = () => ({ok:false})',
  './systemHotkeyOwners': 'export const identifySystemHotkeyOwner = async () => null',
}

const bundle = await build({
  stdin: { resolveDir: root, contents: `export * from 'fixture'; export * from '@main/hotkey/pluginShortcuts';
    export { getHotkeyRegistration } from '@main/hotkey/hotkeyRegistry'; export * from '@main/launcher/pluginActivation';
    export * from '@main/settings/pluginShortcutMigration'; export * from '@main/plugin/PluginRuntimeScope';
    export * from '@main/plugin/pluginInteractionPolicy'; export * from '@main/screen/screenService';
    export * from '@shared/plugin/commands'; export { IpcChannels } from '@shared/types/ipc'` },
  tsconfig: root + 'tsconfig.node.json', platform: 'node', bundle: true, write: false, format: 'esm',
  define: { 'process.platform': '"darwin"' },
  plugins: [{ name: 'screen-shortcut', setup(builder) {
    builder.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(adapters, path) ? { path, namespace: 'stub' } : undefined)
    builder.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: adapters[path] }))
  } }]
})

async function fixture(context, stored = []) {
  const api = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}#${encodeURIComponent(context.name)}`)
  const { state, IpcChannels } = api
  const scope = api.createRuntimeScope({ pluginId: 'screen', generation: 1, wcId: 1 })
  api.setBackgroundNonInteractive(scope, true)
  state.bindings = api.migratePluginShortcuts({}, stored).pluginShortcuts
  const capture = { id: 'shot', label: '区域截图', accelerator: 'Alt+Shift+A', mode: 'quick', code: 'capture', activation: 'command', screen: 'snapshot' }
  const stream = { ...capture, id: 'record', accelerator: 'Alt+Shift+R', code: 'record', screen: 'select-stream', enabled: false }
  state.manifest = { features: [{ code: 'capture' }, { code: 'record' }], contributes: { shortcuts: [capture, stream] } }
  const frame = { url: 'enest://plugin/screen/index.html' }
  const contents = { id: 1, isDestroyed: () => false, mainFrame: frame, send(channel, request) {
    if (channel !== IpcChannels.PluginActivationDispatch) return
    state.actions.push(['dispatch', request.reason, request.code, request.shortcutDisplayId])
    const respond = result => state.handlers.get(IpcChannels.PluginActivationResult)(event, {
      registrationId: request.registrationId, requestId: request.requestId, ...result
    })
    Promise.resolve().then(() => state.command(request)).then(value => respond({ ok: true, value }), error => respond({ ok: false, error: error.message }))
  } }
  const event = { sender: contents, senderFrame: frame }
  state.runtime = { scope, contents, documentEpoch: 1, buildRevision: state.revision }
  api.registerPluginActivationHandlers()
  state.handlers.get(IpcChannels.PluginActivationRegister)(event, ['command'])
  api.initPluginShortcuts()
  context.after(() => api.disposePluginShortcuts())
  return { api, state, scope, press: accelerator => api.getHotkeyRegistration(accelerator).onFire() }
}

test('重启后恢复功能归属，保留自定义键位，冷启动前冻结指针屏且不呈现插件', async context => {
  const saved = { id: 'screen:shot', pluginId: 'screen', mode: 'shell', accelerator: 'Control+8', enabled: true }
  const { api, state, scope, press } = await fixture(context, [saved])
  const { bindings, states } = api.getPluginShortcuts()
  assert.deepEqual(bindings[0], { ...saved, origin: 'manifest', code: 'capture' })
  assert.deepEqual(api.migratePluginShortcuts({}, bindings).pluginShortcuts, bindings)
  assert.equal(states[0].direct, true)
  assert.equal(states[0].label, '区域截图')
  assert.equal(states[1].status, 'disabled')
  assert.deepEqual([...state.keys.keys()], ['Control+8'])
  const startup = Promise.withResolvers()
  state.startup = startup.promise
  state.visible = true
  state.command = async request => {
    assert.equal(api.claimShortcutScreen(scope, 0, 'snapshot'), undefined)
    state.shot = await api.captureScreen('screen', { displayId: request.shortcutDisplayId })
    assert.equal(api.claimShortcutScreen(scope, 0, 'snapshot')?.aborted, false)
    assert.equal(api.claimShortcutScreen(scope, 0, 'snapshot'), undefined)
    return { type: 'done' }
  }
  const done = press(saved.accelerator)
  await nextTurn()
  assert.deepEqual(state.actions, ['hide', ['capture', 1, { width: 2048, height: 1536 }]])
  state.tick = 10
  startup.resolve()
  assert.deepEqual(await done, { ok: true })
  assert.deepEqual(state.actions.slice(2), ['ready', ['dispatch', 'shortcut', 'capture', 0]])
  assert.equal(state.shot.dataUrl, 'frame-1-0')
  assert.equal(api.isNonInteractive(scope), true)
  assert.equal(scope.activityCount, 0)
  assert.equal((await api.captureScreen('screen', { displayId: 0 })).dataUrl, 'frame-11-0')
})

test('普通入口、设置试开与后台租约不能冒充原生按键', async context => {
  const { api, state, scope, press } = await fixture(context)
  await api.launchPluginShortcut('screen:shot')
  assert.equal(state.actions[0][0], 'view')
  assert.equal(state.actions[0][1].source, 'settings')
  assert.equal(state.actions[0][1].enter.reason, 'settings')
  const release = api.acquireNonInteractive(scope, 'background')
  assert.equal((await press('Alt+Shift+A')).ok, false)
  release()
  assert.equal(state.tick, 0)
  await assert.rejects(api.invokePluginActivation('screen', 'command', {
    reason: 'mcp', shortcut: { mode: 'snapshot', display: state.display }, guard: () => true
  }), /Invalid screen shortcut/)
  const result = await api.savePluginShortcut({ pluginId: 'screen', accelerator: 'Control+9', mode: 'quick', enabled: true, code: 'capture', origin: 'manifest' })
  assert.equal(result.binding.code, undefined)
  await press('Control+9')
  assert.equal(state.actions.at(-1)[0], 'view')
  assert.equal(state.tick, 0)
})

test('拒绝屏幕授权时不预取、不回退小窗，错误返回用户', async context => {
  const { api, state, press } = await fixture(context)
  state.permission = 'denied'
  state.command = request => api.captureScreen('screen', { displayId: request.shortcutDisplayId })
  assert.equal((await press('Alt+Shift+A')).ok, false)
  assert.match(state.toast, /区域截图.*屏幕录制/)
  assert.equal(state.guide.parent, undefined)
  assert.equal(state.opened, undefined)
  assert.deepEqual(state.actions, ['ready', ['dispatch', 'shortcut', 'capture', 0]])
})

test('首次截图不抢先抓屏，后台不能触发授权，确认后只读取一次', async context => {
  const { api, state, press } = await fixture(context)
  state.permission = 'not-determined'
  await assert.rejects(api.captureScreen('screen', { displayId: 0 }), { code: 'interaction-required' })
  assert.equal(state.guide, undefined)
  state.onGuide = () => {
    assert.equal(state.tick, 0)
    state.consent = 'granted'
    return { response: 0 }
  }
  state.command = async request => {
    state.shot = await api.captureScreen('screen', { displayId: request.shortcutDisplayId })
    return { type: 'done' }
  }
  assert.equal((await press('Alt+Shift+A')).ok, true)
  assert.deepEqual(state.guide.buttons, ['继续', '暂不'])
  assert.equal(state.opened, undefined)
  assert.equal(state.shot.dataUrl, 'frame-1-0')
  assert.deepEqual(state.actions, ['ready', ['dispatch', 'shortcut', 'capture', 0], ['capture', 1, { width: 2048, height: 1536 }]])
})

test('首次采集被系统拒绝时不交付空白画面或局部画面', async context => {
  const { api, state, press } = await fixture(context)
  state.permission = 'not-determined'
  state.onGuide = () => ({ response: 0 })
  state.consent = 'denied'
  state.command = async request => {
    state.shot = await api.captureScreen('screen', { displayId: request.shortcutDisplayId })
    return { type: 'done' }
  }
  assert.equal((await press('Alt+Shift+A')).ok, false)
  assert.equal(state.tick, 1)
  assert.equal(state.shot, undefined)
  assert.match(state.toast, /屏幕录制/)
})

test('录屏确认期间关闭控制条，不再查询屏幕来源或打开系统设置', async context => {
  const { api, state, scope } = await fixture(context)
  context.after(api.grantAuxiliaryInteraction(scope))
  const controller = new AbortController()
  const bar = { isVisible: () => true, isDestroyed: () => false, isMinimized: () => false }
  state.permission = 'not-determined'
  state.onGuide = () => { controller.abort(); return { response: 0 } }
  await assert.rejects(api.captureDisplaySource('screen', 0, bar, controller.signal), { name: 'AbortError' })
  assert.equal(state.guide.parent, bar)
  assert.equal(state.guide.signal.aborted, true)
  assert.equal(state.opened, undefined)
  assert.equal(state.tick, 0)
})

test('录屏转去系统设置后结束本次请求，不能偷偷录下设置页', async context => {
  const { api, state, scope } = await fixture(context)
  context.after(api.grantAuxiliaryInteraction(scope))
  const bar = { isVisible: () => true, isDestroyed: () => false, isMinimized: () => false }
  state.permission = 'denied'
  state.onGuide = () => { state.permission = 'granted'; return { response: 0 } }
  await assert.rejects(api.captureDisplaySource('screen', 0, bar, new AbortController().signal), /完成授权后请重试/)
  assert.match(state.opened, /Privacy_ScreenCapture/)
  assert.equal(state.tick, 0)
})

test('冷启动中停用键位会作废预取，不投递旧命令', async context => {
  const { api, state, press } = await fixture(context)
  const startup = Promise.withResolvers()
  state.startup = startup.promise
  const pending = press('Alt+Shift+A')
  await nextTurn()
  assert.equal(state.tick, 1)
  assert.equal((await api.savePluginShortcut({ ...state.bindings[0], enabled: false })).ok, true)
  startup.resolve()
  assert.equal((await pending).cancelled, true)
  assert.equal(state.actions.some(action => action[0] === 'dispatch'), false)
  assert.equal((await api.captureScreen('screen', { displayId: 0 })).dataUrl, 'frame-2-0')
})

test('录制命令必须手动启用，限本屏单次交接，改变取流方式需重新确认', async context => {
  const { api, state, scope, press } = await fixture(context)
  assert.deepEqual(api.collectPluginActivationIssues(state.manifest), [])
  assert.equal((await api.savePluginShortcut({ ...state.bindings[1], enabled: true })).ok, true)
  state.command = request => {
    state.claims = [api.claimShortcutScreen(scope, 2, 'select-stream'), api.claimShortcutScreen(scope, 0, 'stream'),
      api.claimShortcutScreen(scope, request.shortcutDisplayId, 'select-stream')?.aborted, api.claimShortcutScreen(scope, 0, 'select-stream')]
    return { type: 'done' }
  }
  assert.equal((await press('Alt+Shift+R')).ok, true)
  assert.deepEqual(state.claims, [undefined, undefined, false, undefined])
  assert.equal(state.tick, 0)
  const item = state.manifest.contributes.shortcuts[1]
  item.screen = 'stream'
  api.reconcilePluginShortcuts()
  assert.equal(state.bindings[1].enabled, false)
  assert.equal(api.getHotkeyRegistration('Alt+Shift+R'), undefined)
  item.enabled = true
  assert.match(api.collectPluginActivationIssues(state.manifest).join(), /默认停用/)
})
