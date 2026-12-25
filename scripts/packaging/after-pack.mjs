import { access, copyFile, readdir, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, normalize, posix, relative } from 'node:path'
import { extractFile, listPackage, uncache } from '@electron/asar'
import { Arch } from 'builder-util'
import ts from 'typescript'
import { verifyPackagedNative } from './native-release.mjs'

// 插件协议及驱动应随对应插件交付；检查实际 ASAR，不能仅凭构建配置断言包内没有它们。
const pluginPackages = new Set([
  '@clickhouse/client', '@duckdb/node-api', '@duckdb/node-bindings', '@tdengine/websocket',
  'amqplib', 'cassandra-driver', 'csv-parse', 'kafkajs', 'lossless-json', 'mongodb',
  'mqtt', 'mssql', 'mysql2', 'neo4j-driver', 'oracledb', 'pg', 'pg-query-stream',
  'redis', 'ssh2', 'undici'
])
const retiredPluginIpc = [
  'plugin:pin-close', 'plugin:region-confirm', 'plugin:region-cancel',
  'plugin:recorder-started', 'plugin:recorder-failed', 'plugin:recorder-audio-unavailable',
  'plugin:recorder-chunk', 'plugin:recorder-stopped'
]
const macElectronLicenses = [['LICENSE', 'LICENSE.electron.txt'], ['LICENSES.chromium.html', 'LICENSES.chromium.html']]
const transportPackages = new Set(['@modelcontextprotocol/node', '@modelcontextprotocol/server', '@modelcontextprotocol/core', '@hono/node-server', 'hono', 'zod'])
const noticeRoot = 'out/licenses/bundled-ui'

export function verifyShellArchiveEntries(entries) {
  const paths = entries.map(path => path.replaceAll('\\', '/').replace(/^\//, ''))
  for (const path of paths) {
    if (path !== 'package.json' && !/^(?:out|node_modules)(?:\/|$)/.test(path)) throw new Error(`Unexpected shell archive path: ${path}`)
    if (/(?:^|\/)node_modules\/(?:js-yaml\/(?:bin|dist)|argparse\/(?:argparse\.js|lib)|semver\/bin|fast-uri\/(?:benchmark|types))(?:\/|$)/.test(path)) {
      throw new Error(`Redundant dependency files in release: ${path}`)
    }
    if (path.endsWith('.map')) throw new Error(`Source map leaked into release: ${path}`)
    if (/^out\/renderer\/assets\/(?:mockShellApi|MarketPage)-[^/]+\.js$/.test(path)) throw new Error(`Development preview chunk leaked into release: ${path}`)
    if (/(?:^|\/)node_modules\/json-schema-traverse\/spec(?:\/|$)/.test(path)) throw new Error(`Dependency test fixture leaked into release: ${path}`)
    if (/(?:^|\/)node_modules\/ajv\/lib(?:\/|$)/.test(path) || /(?:^|\/)node_modules\/.*\.d\.[cm]ts$/.test(path)) throw new Error(`Development dependency files leaked into release: ${path}`)
    for (const match of path.matchAll(/(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)/g)) {
      if (pluginPackages.has(match[1]) || match[1].startsWith('@duckdb/')) throw new Error(`Plugin driver leaked into shell: ${match[1]}`)
      if (transportPackages.has(match[1]) || match[1] === 'electron-log') throw new Error(`Redundant runtime dependency: ${match[1]}`)
    }
  }
  if (!paths.includes(`${noticeRoot}/manifest.json`)) throw new Error('Missing bundled UI license manifest; run npm run build before packaging')
}

export function verifyShellBundleSource(path, source) {
  for (const channel of retiredPluginIpc) {
    if (source.includes(channel)) throw new Error(`Retired plugin IPC leaked into shell bundle ${path}: ${channel}`)
  }
  const local = path.replaceAll('\\', '/')
  if (/^out\/main\/.*\.[cm]?js$/.test(local)) {
    for (const marker of ['queryPreferences', 'recordQuickUse', 'QUICK_RECENT_MAX', 'touchRecent', 'withPreferences']) {
      if (source.includes(marker)) throw new Error(`Default Quick usage policy leaked into native host ${path}: ${marker}`)
    }
    if (!/mcpTransport|@modelcontextprotocol|@hono|hono|zod|electron-log/.test(source)) return
    let transport
    const visit = node => {
      const dynamic = ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
      const required = ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require'
      const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
        : dynamic || required ? node.arguments[0] : undefined
      if (specifier && ts.isStringLiteralLike(specifier)) {
        const name = /^((?:@[^/]+\/)?[^/]+)/.exec(specifier.text)?.[1]
        if (transportPackages.has(name) || name === 'electron-log') throw new Error(`Unresolved runtime dependency in ${path}: ${name}`)
        if (dynamic && /\/mcpTransport-[\w-]+\.js$/.test(specifier.text)) transport = posix.join(posix.dirname(local), specifier.text)
      }
      ts.forEachChild(node, visit)
    }
    visit(ts.createSourceFile(local, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS))
    return transport
  }
}

/** 从包内声明沿依赖树核对实际脚本，防止其他能力开始共用某个被裁掉的更新器依赖。 */
function verifyRuntimeDependencies(paths, read, platform) {
  const visited = new Set()
  function visit(dir) {
    if (visited.has(dir)) return
    visited.add(dir)
    const metadata = JSON.parse(read(posix.join(dir, 'package.json')))
    const entry = posix.join(dir, metadata.main || 'index.js')
    if (!paths.has(entry) && !paths.has(`${entry}.js`)) throw new Error(`Missing runtime dependency entry: ${entry}`)
    for (const name of Object.keys(metadata.dependencies || {})) {
      if (!dir && platform === 'darwin' && name === 'electron-updater') continue
      // argparse 只被已排除的 js-yaml 命令行入口引用。
      if (metadata.name === 'js-yaml' && name === 'argparse') continue
      const nested = posix.join(dir, 'node_modules', name)
      visit(paths.has(`${nested}/package.json`) ? nested : `node_modules/${name}`)
    }
  }
  visit('')
  const updater = 'node_modules/electron-updater/out/main.js'
  if (platform === 'darwin' && paths.has(updater)) throw new Error('Unexpected electron-updater runtime on macOS')
  const required = ['ws/wrapper.mjs', 'electron-updater/LICENSE', 'js-yaml/LICENSE', 'argparse/LICENSE']
  if (platform !== 'darwin') required.push('js-yaml/lib/loader.js')
  for (const path of required) {
    if (!read(`node_modules/${path}`).trim()) throw new Error(`Missing runtime file or notice: ${path}`)
  }
}

export function verifyShellArchive(archive, platform = process.platform) {
  uncache(archive)
  try {
    const entries = listPackage(archive)
    verifyShellArchiveEntries(entries)
    const read = path => extractFile(archive, normalize(path)).toString('utf8')
    verifyRuntimeDependencies(new Set(entries.map(path => path.replaceAll('\\', '/').replace(/^\//, ''))), read, platform)
    const manifest = JSON.parse(read(`${noticeRoot}/manifest.json`))
    for (const name of [...transportPackages, 'undici']) {
      const notice = manifest.packages?.find(item => item.name === name)
      if (!notice?.files?.length || !notice.files.every(file => read(`${noticeRoot}/${notice.destination}/${file}`).trim())) {
        throw new Error(`Missing bundled license: ${name}`)
      }
    }
    let transport
    for (const path of ['out/main/pluginManifest.cjs', 'node_modules/ajv/dist/2020.js', 'node_modules/ajv/dist/runtime/ucs2length.js', 'node_modules/ajv/dist/runtime/equal.js']) {
      if (!read(path).trim()) throw new Error(`Missing validator: ${path}`)
    }
    for (const entry of entries) {
      const path = entry.replaceAll('\\', '/').replace(/^\//, '')
      // 策略统一检查斜杠路径，实际 ASAR 查询则要求构建平台本地的分隔符。
      if (/^out\/.*\.(?:[cm]?js|html)$/.test(path)) transport = verifyShellBundleSource(path, read(path)) ?? transport
    }
    if (!transport?.startsWith('out/main/') || !read(transport).trim()) throw new Error('Missing lazy MCP transport')
  } finally { uncache(archive) }
}

async function verifyLocales(directory, extension, expected, optional = []) {
  const actual = (await readdir(directory)).filter(file => file.endsWith(extension)).map(file => file.slice(0, -extension.length)).sort()
  if (JSON.stringify(actual.filter(locale => !optional.includes(locale))) !== JSON.stringify([...expected].sort())) throw new Error(`Unexpected Electron locales in ${directory}: ${actual.join(', ')}`)
}

async function hasLicense(path) {
  try {
    const file = await stat(path)
    return file.isFile() && file.size > 0
  } catch (error) { if (error.code === 'ENOENT') return false; throw error }
}

export async function verifyElectronResources({ platform, appOutDir, resourcesDir }) {
  if (platform === 'darwin') {
    const framework = join(dirname(resourcesDir), 'Frameworks/Electron Framework.framework/Versions/A')
    const frameworkResources = join(framework, 'Resources')
    for (const file of ['icudtl.dat', 'resources.pak', 'chrome_100_percent.pak', 'chrome_200_percent.pak']) await access(join(frameworkResources, file))
    await access(join(framework, 'Electron Framework'))
    await access(join(framework, 'Libraries/libffmpeg.dylib'))
    if (!(await readdir(frameworkResources)).some(file => /^v8_context_snapshot(?:\.[^.]+)?\.bin$/.test(file))) throw new Error('Missing V8 snapshot')
    for (const [, file] of macElectronLicenses) {
      if (!await hasLicense(join(resourcesDir, file))) throw new Error(`Missing or empty Electron license: ${file}`)
    }
    const baseLocales = ['en', 'zh_CN', 'zh_TW']
    // Chromium 的语法性别资源是增补项，不能把它们当作必需的基础语言包。
    const genderVariants = [...baseLocales, 'en_GB'].flatMap(locale =>
      ['FEMININE', 'MASCULINE', 'NEUTER'].map(suffix => `${locale}_${suffix}`))
    await verifyLocales(resourcesDir, '.lproj', baseLocales, ['en_GB'])
    await verifyLocales(frameworkResources, '.lproj', baseLocales, ['en_GB', ...genderVariants])
  } else {
    for (const file of ['icudtl.dat', 'resources.pak', 'chrome_100_percent.pak', 'chrome_200_percent.pak', 'v8_context_snapshot.bin', 'LICENSE.electron.txt', 'LICENSES.chromium.html']) await access(join(appOutDir, file))
    await access(join(appOutDir, platform === 'win32' ? 'ffmpeg.dll' : 'libffmpeg.so'))
    await verifyLocales(join(appOutDir, 'locales'), '.pak', ['en-US', 'zh-CN', 'zh-TW'])
  }
  const icons = (await readdir(join(resourcesDir, 'icons'))).sort()
  const expectedIcons = platform === 'darwin'
    ? ['enest-icon-256.png', 'tray-icon.png', 'tray-icon@2x.png']
    : ['enest-icon-256.png']
  if (JSON.stringify(icons) !== JSON.stringify(expectedIcons)) throw new Error(`Unexpected runtime icon resources: ${icons.join(', ')}`)
}

async function preserveMacElectronLicenses(appOutDir, resourcesDir) {
  // Newer builders move ZIP licenses into Resources before this hook runs.
  const require = createRequire(import.meta.url)
  for (const [sourceName, targetName] of macElectronLicenses) {
    const target = join(resourcesDir, targetName)
    if (await hasLicense(target)) continue
    const installedDist = join(dirname(require.resolve('electron/package.json')), 'dist')
    for (const source of new Set([join(appOutDir, targetName), join(appOutDir, sourceName), join(installedDist, sourceName)])) {
      if (!await hasLicense(source)) continue
      await copyFile(source, target)
      break
    }
  }
}

export default async function afterPack(context) {
  const resourcesDir = context.packager.getResourcesDir(context.appOutDir)
  verifyShellArchive(join(resourcesDir, 'app.asar'), context.electronPlatformName)
  if (context.electronPlatformName === 'darwin') await preserveMacElectronLicenses(context.appOutDir, resourcesDir)
  await verifyElectronResources({ platform: context.electronPlatformName, appOutDir: context.appOutDir, resourcesDir })
  const platform = context.electronPlatformName, product = context.packager.appInfo.productFilename
  const executable = platform === 'darwin' ? join(dirname(resourcesDir), 'MacOS', product)
    : join(context.appOutDir, platform === 'win32' ? `${product}.exe` : context.packager.executableName)
  const runtimeBinaries = platform === 'darwin'
    ? [join(dirname(resourcesDir), 'Frameworks/Electron Framework.framework/Versions/A/Electron Framework'), join(dirname(resourcesDir), 'Frameworks/Electron Framework.framework/Versions/A/Libraries/libffmpeg.dylib')]
    : [join(context.appOutDir, platform === 'win32' ? 'ffmpeg.dll' : 'libffmpeg.so')]
  const arch = Arch[context.arch]
  await verifyPackagedNative({ platform, arch, appOutDir: context.appOutDir, resourcesDir, executable, runtimeBinaries })
  // 定位信息留在应用包外；签名与打包结束后会重读最终字节，不能为记清单再修改已签名文件。
  const local = path => relative(context.outDir, path).replaceAll('\\', '/')
  await writeFile(join(context.outDir, `.native-payload-${platform}-${arch}.json`), JSON.stringify({ schemaVersion: 1, platform, arch,
    appOutDir: local(context.appOutDir), resourcesDir: local(resourcesDir), executable: local(executable), runtimeBinaries: runtimeBinaries.map(local) }, null, 2) + '\n')
  console.log(`Verified ${context.electronPlatformName} shell payload, language packs, native runtime resources, and bundled license notices`)
}
