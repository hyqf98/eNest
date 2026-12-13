import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const plugin = join(root, 'eNest_plugin/plugins/screen-assistant')
const require = createRequire(import.meta.url)
const assets = [
  ...['geometry.js', ...['region', 'frame', 'bar'].flatMap(page => ['html', 'js', 'css'].map(ext => `${page}.${ext}`))]
    .map(file => ({ entry: `assets/vendor/screen-assistant/${file}`, source: join(plugin, 'public/assets/vendor/screen-assistant', file) })),
  ...['pin-text.html', 'pin-text.js', 'pin-text.css', 'pin-bar.js', 'image.js']
    .map(file => ({ entry: `assets/vendor/native-surfaces/${file}`, source: join(root, 'eNest_plugin/packages/native-surfaces/assets', file) }))
]

const adapters = {
  '@main/plugin/PluginRegistry': `export const pluginRegistry = {
    get: () => ({ ui: {} }), getBuildRevision: () => 'isolated', isEnabled: () => true,
    getRootPath: () => process.env.ENEST_SCREEN_FIXTURE_DIST
  }`,
  '@main/plugin/PluginHost': 'export const pluginHost = { isPluginForeground: () => false }',
  '@main/logs/logService': 'export const logError = console.error, logWarn = console.warn',
  'fixture:keys': `
    export const keys = new Map()
    export const globalShortcut = {
      register: (key, handler) => key === 'Escape' && !keys.has(key) && !!keys.set(key, handler),
      unregister: key => keys.delete(key)
    }`,
  'fixture:display': `
    export const display = { id: 707, scaleFactor: 2 }
    export const screen = { getAllDisplays: () => [display], getPrimaryDisplay: () => display }
    export const desktopCapturer = { getSources: () => { throw Error('desktop capture forbidden') } }
    export const nativeImage = undefined`,
  '@main/plugin/systemPermissionService': `
    export const assertSystemPermission = () => { throw Error('system permission request forbidden') }
    export const systemPermissionSnapshot = () => { throw Error('system permission lookup forbidden') }`,
  '@main/plugin/pluginProtocol': `
    import { readFile } from 'node:fs/promises'
    import { resolvePluginFile } from '@main/plugin/pluginPaths'
    const allowed = new Set(${JSON.stringify(assets.map(asset => asset.entry))})
    export function registerPluginProtocolForSession(session, pluginId, dist) {
      session.protocol.handle('enest', async request => {
        const url = new URL(request.url)
        const prefix = '/' + pluginId + '/'
        const entry = url.pathname.slice(prefix.length)
        if (url.hostname !== 'plugin' || !url.pathname.startsWith(prefix) || !allowed.has(entry)) return new Response(null, { status: 403 })
        const file = await resolvePluginFile(dist, entry)
        if (!file) return new Response(null, { status: 404 })
        const type = { html: 'text/html', js: 'text/javascript', css: 'text/css' }[entry.split('.').at(-1)]
        return new Response(await readFile(file), { headers: { 'Content-Type': type + '; charset=utf-8' } })
      })
    }`,
  '@main/window/createShellWindow': `import { join } from 'node:path'; export const resolvePreload = () => join(__dirname, 'auxiliary.cjs')`,
  '@main/plugin/localFiles': 'export const localFilesFromDrop = () => { throw Error("file drop forbidden") }',
  '@main/launcher/pluginWidgetPlacement': 'export let placePluginWidget, readWidgetRect, resolveWidgetPlacement',
  '@main/theme/resolveThemeCss': 'export let resolveThemeTokens, themeTokensToInjectScript',
  '@main/paths/pathsService': 'export const getAppPathsGeneration = () => 1',
  './applicationIcon': 'export const resolveWindowIcon = () => undefined',
  './auxiliaryTopEdge': 'export let attachTopEdge, topEdgeBounds',
  './auxiliaryResources': 'export let createAuxiliaryResources',
  '@enest/plugin-kit/log': 'export const logWarn = (_, message) => console.error(message)'
}

test('截图、贴图与录屏范围对齐，贴图初显不抢焦点，录屏只交接一次授权', {
  skip: process.env.ENEST_SCREEN_SHORTCUT_NATIVE !== '1', timeout: 60_000
}, async context => {
  for (const { entry, source } of assets) {
    const built = await readFile(join(plugin, 'dist', entry))
    assert.ok(built.equals(await readFile(source)), `${entry} 已变更，请先重新构建 screen-assistant`)
  }
  const directory = await mkdtemp(join(tmpdir(), 'enest-screen-shortcut-'))
  try {
    await writeFile(join(directory, 'package.json'), JSON.stringify({ name: 'enest-screen-fixture', main: 'main.cjs', private: true }))
    await build({
      absWorkingDir: root, tsconfig: 'tsconfig.node.json', platform: 'node', format: 'cjs', target: 'node22',
      entryPoints: {
        main: 'tests/main/window/screenShortcut.fixture.mjs', owner: 'tests/main/window/screenShortcut.owner.mjs',
        auxiliary: 'src/preload/entries/auxiliaryPreload.ts'
      },
      bundle: true, external: ['electron'], outdir: directory, outExtension: { '.js': '.cjs' },
      plugins: [{ name: 'isolated-screen', setup(builder) {
        builder.onResolve({ filter: /^electron$/ }, ({ importer }) => {
          if (importer.endsWith('/screen/screenService.ts')) return { path: 'fixture:display', namespace: 'fixture' }
          if (importer.endsWith('/hotkey/hotkeyRegistry.ts')) return { path: 'fixture:keys', namespace: 'fixture' }
        })
        builder.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(adapters, path) ? { path, namespace: 'fixture' } : undefined)
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: adapters[path], resolveDir: root }))
      } }]
    })
    const env = { ...process.env, ENEST_TEST_USER_DATA: join(directory, 'profile'), ENEST_TEST_DATA_ROOT: join(directory, 'data'),
      ENEST_SCREEN_FIXTURE_DIST: join(plugin, 'dist') }
    await mkdir(env.ENEST_TEST_USER_DATA)
    await mkdir(env.ENEST_TEST_DATA_ROOT)
    for (const key of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'ENEST_REMOTE_DEBUG', 'NODE_OPTIONS']) delete env[key]
    const child = spawn(require('electron'), [directory], { cwd: directory, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let log = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk).slice(-12000) })
    const timer = setTimeout(() => child.kill('SIGKILL'), 45_000)
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('close', resolve)
    }).finally(() => clearTimeout(timer))
    assert.equal(code, 0, log)
    assert.equal(await readFile(join(directory, 'result'), 'utf8'), 'passed', log)
    const rendering = log.match(/^Rendering: .+$/m)?.[0]
    if (rendering) context.diagnostic(rendering)
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 })
  }
})
