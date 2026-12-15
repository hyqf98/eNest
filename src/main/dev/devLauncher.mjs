/** 在 macOS 使用独立的 eNest 开发包启动 electron-vite，不修改依赖目录中的 Electron。 */
import { createHash } from 'node:crypto'
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync, spawn } from 'node:child_process'

const require = createRequire(import.meta.url)
const projectRoot = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))))

const LOCAL_SIGN_IDENTITY = 'eNest Local Signing'

/** 钥匙串里是否存在可用的签名身份；与打包脚本保持同一规则。 */
function hasSigningIdentity(name) {
  try {
    const output = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    })
    return output.includes(`"${name}"`)
  } catch {
    return false
  }
}

/**
 * 开发包沿用打包时的签名身份选择：本地证书优先，找不到才退回 ad-hoc。
 * ad-hoc 的 TCC 身份是整包 cdhash，重建开发包就会让屏幕录制授权失效；
 * 固定证书的签名要求只绑定 bundle id 与证书，后续重建仍能复用授权。
 */
function resolveDevSignIdentity() {
  const configured = (process.env.ENEST_MAC_SIGN_IDENTITY ?? '').trim()
  if (configured && hasSigningIdentity(configured)) return configured
  if (hasSigningIdentity(LOCAL_SIGN_IDENTITY)) return LOCAL_SIGN_IDENTITY
  return '-'
}

// Electron 每次都先执行 default_app.asar：有应用路径参数时它负责加载项目入口，没有时才会落到默认页。
// 在原有 default_app 外面包一层，保留 `electron .` 等正常启动行为；只有无入口参数的 bundle 重开才拉起 devLauncher。
const RELAUNCH_WRAPPER = `import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { app, dialog } from 'electron/main'

const argv = process.argv.slice(1)
const hasAppTarget = argv.some((arg) => arg.startsWith('--app=') || !arg.startsWith('-'))
const isCliQuery = argv.some((arg) => [
  '--version', '-v', '--abi', '-a', '--interactive', '-i', '--require', '-r', '--no-help'
].includes(arg))

function fail(message) {
  try { dialog.showErrorBox('eNest 开发环境', message + '；请在终端重新运行 npm run dev。') }
  catch { console.error(message) }
  app.quit()
}

function relaunchDeveloperApp() {
  void app.whenReady().then(() => {
    const cacheRoot = path.resolve(path.dirname(process.execPath), '..', '..', '..', '..')
    let config
    try {
      config = JSON.parse(fs.readFileSync(path.join(cacheRoot, 'relaunch.json'), 'utf8'))
    } catch (error) {
      fail('无法读取开发启动配置：' + String(error))
      return
    }
    const root = config && typeof config.root === 'string' ? config.root : ''
    const script = root ? path.join(root, 'src', 'main', 'dev', 'devLauncher.mjs') : ''
    const args = Array.isArray(config && config.args)
      ? config.args.filter((arg) => typeof arg === 'string')
      : []
    if (args.length === 0) args.push('dev')
    if (!script || !fs.existsSync(script)) {
      fail('找不到 eNest 项目入口。')
      return
    }
    const candidates = [config.node, '/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']
    const node = candidates.find((candidate) => {
      if (typeof candidate !== 'string' || candidate.length === 0) return false
      try { fs.accessSync(candidate, fs.constants.X_OK); return true } catch { return false }
    })
    if (!node) {
      fail('找不到 Node.js 可执行文件。')
      return
    }
    const child = spawn(node, [script].concat(args), {
      cwd: root,
      detached: true,
      stdio: 'ignore',
      env: process.env
    })
    child.once('error', (error) => fail('无法重新启动开发环境：' + String(error)))
    child.once('spawn', () => {
      child.unref()
      app.quit()
    })
  }).catch((error) => fail('开发环境启动失败：' + String(error)))
}

if (hasAppTarget || isCliQuery) {
  await import('./original-main.js')
} else {
  relaunchDeveloperApp()
}
`

export function prepareDevElectron(root = projectRoot) {
  if (process.platform !== 'darwin') return undefined
  const electronExecutable = require('electron')
  const sourceBundle = dirname(dirname(dirname(electronExecutable)))
  const sourcePlist = join(sourceBundle, 'Contents', 'Info.plist')
  const sourceIcon = join(root, 'build', 'icon.icns')
  const signIdentity = resolveDevSignIdentity()
  // Keep each runtime immutable: an Electron upgrade, icon edit or signing identity change must not alter a running app.
  const revision = createHash('sha256')
    .update('enest-dev-bundle-v5')
    .update(electronExecutable)
    .update(readFileSync(sourcePlist))
    .update(readFileSync(sourceIcon))
    .update(RELAUNCH_WRAPPER)
    .update(signIdentity)
    .digest('hex').slice(0, 16)
  const cacheRoot = join(root, '.cache', 'electron-dev')
  const revisionDir = join(cacheRoot, revision)
  const executable = join(revisionDir, 'eNest.app', 'Contents', 'MacOS', basename(electronExecutable))
  if (existsSync(executable)) return executable

  mkdirSync(cacheRoot, { recursive: true })
  const staging = mkdtempSync(join(cacheRoot, '.prepare-'))
  try {
    const bundle = join(staging, 'eNest.app')
    // APFS clone-on-write where supported; preserve Framework symlinks and executable modes.
    cpSync(sourceBundle, bundle, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE })
    const plist = join(bundle, 'Contents', 'Info.plist')
    for (const [key, value] of Object.entries({
      CFBundleName: 'eNest',
      CFBundleDisplayName: 'eNest',
      CFBundleIdentifier: 'com.github.eNest.shell.dev',
      CFBundleIconFile: 'enest.icns',
      // 与打包配置 electron-builder.yml 的 extendInfo 保持一致：缺少使用说明时 macOS 会直接终止授权请求。
      NSMicrophoneUsageDescription: 'eNest 插件需要访问麦克风来录音或处理语音内容。',
      NSCameraUsageDescription: 'eNest 插件需要访问摄像头来拍照或处理视频画面。',
      NSAudioCaptureUsageDescription: 'eNest 插件需要录制屏幕时同时采集系统声音。'
    })) execFileSync('/usr/bin/plutil', ['-replace', key, '-string', value, plist])
    copyFileSync(sourceIcon, join(bundle, 'Contents', 'Resources', 'enest.icns'))
    const bootstrapRoot = join(staging, 'default-app')
    const asar = require('@electron/asar')
    asar.extractAll(join(sourceBundle, 'Contents', 'Resources', 'default_app.asar'), bootstrapRoot)
    renameSync(join(bootstrapRoot, 'main.js'), join(bootstrapRoot, 'original-main.js'))
    writeFileSync(join(bootstrapRoot, 'main.js'), RELAUNCH_WRAPPER)
    const defaultApp = join(bundle, 'Contents', 'Resources', 'default_app.asar')
    rmSync(defaultApp, { force: true })
    const asarCli = require.resolve('@electron/asar/bin/asar.js')
    execFileSync(process.execPath, [asarCli, 'pack', bootstrapRoot, defaultApp], { stdio: 'pipe' })
    // Re-sign only the private copy after changing signed bundle resources.
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', signIdentity, '--preserve-metadata=entitlements', bundle], { stdio: 'pipe' })
    try {
      renameSync(staging, revisionDir)
    } catch (error) {
      // A parallel npm run dev can finish preparing the same revision first.
      if (!existsSync(executable)) throw error
    }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
  return executable
}

function writeRelaunchConfig(args) {
  try {
    const cacheRoot = join(projectRoot, '.cache', 'electron-dev')
    mkdirSync(cacheRoot, { recursive: true })
    const target = join(cacheRoot, 'relaunch.json')
    const temp = `${target}.${process.pid}.tmp`
    writeFileSync(temp, JSON.stringify({ node: process.execPath, root: projectRoot, args }))
    renameSync(temp, target)
  } catch (error) {
    console.warn(`无法写入 macOS 开发包重启配置: ${String(error)}`)
  }
}

function launch() {
  const relaunchArgs = process.argv.slice(2)
  const args = [...relaunchArgs]
  const debug = args.indexOf('--debug')
  if (debug !== -1) args.splice(debug, 1)
  const env = { ...process.env }
  if (debug !== -1) env.ENEST_REMOTE_DEBUG ||= '9331'
  if (!env.ELECTRON_EXEC_PATH) {
    const prepared = prepareDevElectron()
    if (prepared) {
      // 开发态必须经 LaunchServices 启动 eNest.app，否则 macOS 会把 TCC 权限记到父进程（终端/IDE）。
      const proxy = join(dirname(fileURLToPath(import.meta.url)), 'devLaunchProxy.mjs')
      env.ENEST_DEV_APP_BUNDLE = dirname(dirname(dirname(prepared)))
      env.ELECTRON_EXEC_PATH = process.platform === 'darwin' ? proxy : prepared
      writeRelaunchConfig(relaunchArgs)
    } else {
      env.ELECTRON_EXEC_PATH = ''
    }
  }
  const cli = join(dirname(require.resolve('electron-vite/package.json')), 'bin', 'electron-vite.js')
  // Vite spawns Electron itself. A separate POSIX process group lets an IDE stop
  // only this launcher PID while still releasing Electron and its global shortcuts.
  const grouped = process.platform !== 'win32'
  const child = spawn(process.execPath, [cli, ...args], { cwd: projectRoot, env, stdio: 'inherit', detached: grouped })
  let shutdownTimer
  const signalTree = (signal) => {
    if (!child.pid) return
    if (grouped) {
      try { process.kill(-child.pid, signal) } catch (error) { if (error.code !== 'ESRCH') throw error }
    } else {
      // Node's child.kill on Windows only terminates Vite, leaving Electron alive.
      const taskkill = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      taskkill.once('error', () => child.kill(signal))
    }
  }
  const ensureStopped = () => {
    if (!grouped || !child.pid || shutdownTimer) return
    const deadline = Date.now() + 2500
    const check = () => {
      try { process.kill(-child.pid, 0) } catch { return }
      if (Date.now() >= deadline) signalTree('SIGKILL')
      else shutdownTimer = setTimeout(check, 100)
    }
    shutdownTimer = setTimeout(check, 100)
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => { signalTree(signal); ensureStopped() })
  }
  child.once('error', (error) => { console.error(error); process.exitCode = 1 })
  child.once('exit', (code, signal) => {
    process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1)
    signalTree('SIGTERM')
    ensureStopped()
  })
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) launch()
