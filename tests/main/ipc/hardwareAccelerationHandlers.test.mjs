// 用隔离的壳窗口与保存回执检查重启门禁；不会退出或拉起本机 Electron。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = readFileSync(new URL('../../../src/main/ipc/hardwareAccelerationHandlers.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText

function fixture({ startup = true, packaged = true, choose = () => 0, save = async () => ({ timedOut: 0 }), writable = true } = {}) {
  const handlers = new Map(), calls = [], dialogs = []
  const owner = { isDestroyed: () => false, isVisible: () => true }
  const sender = { id: 1, isDestroyed: () => false, mainFrame: {} }
  const event = { sender, senderFrame: sender.mainFrame }
  let enabled = startup
  const adapters = {
    electron: {
      app: { isPackaged: packaged, relaunch: () => calls.push('relaunch'), quit: () => calls.push('quit') },
      dialog: { showMessageBox: async (parent, options) => {
        assert.equal(parent, owner); dialogs.push(options); calls.push('prompt')
        return { response: await choose() }
      } }
    },
    '@main/ipc/ipcSecurity': { getTrustedSurfaceRole: () => 'shell', handleShellIpc: (key, handler) => handlers.set(key, handler) },
    '@main/logs/logService': { logWarn() {} },
    '@main/paths/pathsService': { getAppPathsGeneration: () => 1 },
    '@main/plugin/PluginHost': { pluginHost: { requestSaveAll: reason => { calls.push(reason); return save() } } },
    '@main/plugin/pluginInteractionPolicy': { trackNativeInteraction: pending => pending },
    '@main/settings/SettingsStore': { settingsStore: {
      getLocale: () => 'zh-CN', getHardwareAccelerationPreference: () => enabled,
      commitGeneralPreferences(patch) { if (!writable) throw new Error('read only'); enabled = patch.hardwareAcceleration; calls.push('commit') }
    } },
    '@main/window/createShellWindow': { getMainWindow: () => owner, getShellWebContents: () => sender },
    '@shared/types/ipc': { IpcChannels: { ShellGetHardwareAccel: 'get', ShellSetHardwareAccel: 'set' } }
  }
  const module = { exports: {} }
  new Function('require', 'module', 'exports', 'process', compiled)(name => adapters[name] ?? require(name), module, module.exports,
    { platform: 'darwin', argv: ['eNest'], env: {} })
  module.exports.registerHardwareAccelerationHandlers(startup)
  return { calls, dialogs, sender, get: () => handlers.get('get')(event), set: next => handlers.get('set')(event, next) }
}

test('defer retains the saved value without quitting; restoring the startup value clears the hint without another dialog', async () => {
  for (const startup of [true, false]) {
    const context = fixture({ startup })
    assert.equal(context.get().needRestart, false)
    assert.deepEqual(await context.set(!startup), { enabled: !startup, needRestart: true })
    assert.deepEqual(context.get(), await context.set(!startup))
    assert.equal(context.dialogs[0].buttons[context.dialogs[0].cancelId], '稍后')
    assert.equal(context.dialogs[0].defaultId, context.dialogs[0].cancelId)
    assert.deepEqual(await context.set(startup), { enabled: startup, needRestart: false })
    assert.deepEqual(context.calls, ['commit', 'prompt', 'commit'])
  }
})

test('restart now saves plugins before a single relaunch; failed or timed out saves keep the session open', async () => {
  const confirmed = fixture({ choose: () => 1 })
  await confirmed.set(false)
  await confirmed.set(false)
  assert.deepEqual(confirmed.calls, ['commit', 'prompt', 'app-quit', 'relaunch', 'quit'])
  for (const save of [async () => ({ timedOut: 1 }), async () => { throw new Error('save failed') }]) {
    const failed = fixture({ choose: () => 1, save })
    assert.deepEqual(await failed.set(false), { enabled: false, needRestart: true, restartIssue: 'plugin-save' })
    assert.deepEqual(failed.calls, ['commit', 'prompt', 'app-quit'])
  }
})

test('superseded preferences or shell frames invalidate an outstanding restart confirmation', async () => {
  for (const replaceFrame of [true, false]) {
    let confirm
    const context = fixture({ choose: () => new Promise(resolve => { confirm = resolve }) })
    const change = context.set(false)
    if (replaceFrame) context.sender.mainFrame = {}
    else await context.set(true)
    confirm(1)
    assert.equal((await change).needRestart, replaceFrame)
    assert.ok(!context.calls.includes('app-quit') && !context.calls.includes('relaunch'))
  }
})

test('a failed preference write never prompts; the development launcher only gets manual restart instructions', async () => {
  const failed = fixture({ writable: false })
  await assert.rejects(failed.set(false), /read only/)
  assert.deepEqual(failed.get(), { enabled: true, needRestart: false })
  assert.deepEqual(failed.calls, [])
  const dev = fixture({ packaged: false })
  assert.equal((await dev.set(false)).needRestart, true)
  assert.match(dev.dialogs[0].detail, /开发命令/)
  assert.deepEqual(dev.calls, ['commit', 'prompt'])
})
