#!/usr/bin/env node
/**
 * macOS 开发启动代理：electron-vite 直接派生 Electron 时，TCC 会把权限请求记到
 * 启动它的终端/IDE（responsible process），导致系统设置里给 eNest 打开的授权不生效。
 * 这里改由 LaunchServices（open）启动开发包，让 eNest.app 成为责任进程；同时转发参数、
 * 环境变量和输出，并在收到重启/退出信号时回收开发包进程。
 */
import { execFileSync, spawn } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

const bundle = process.env.ENEST_DEV_APP_BUNDLE || ''
if (!bundle) {
  console.error('eNest 开发启动代理缺少 ENEST_DEV_APP_BUNDLE')
  process.exit(1)
}
const executablePrefix = join(bundle, 'Contents', 'MacOS') + sep
const forwardedKeys = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
  'NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_DATA_DIRS'
])
const forwardedPrefixes = ['ENEST_', 'VITE_', 'ELECTRON_']

function launchEnvironment() {
  const pairs = []
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue
    if (!forwardedKeys.has(key) && !forwardedPrefixes.some((prefix) => key.startsWith(prefix))) continue
    if (value.includes('\0') || value.includes('\n') || value.includes('\r')) continue
    pairs.push(`${key}=${value}`)
  }
  return pairs
}

/** 主进程才是单实例锁的持有者；只匹配该开发包 Contents/MacOS 下的主可执行文件。 */
function bundlePids() {
  let output = ''
  try {
    output = execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
  } catch {
    return []
  }
  const pids = []
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(.*)$/)
    if (!match || !match[2].startsWith(executablePrefix)) continue
    const pid = Number(match[1])
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) pids.push(pid)
  }
  return pids
}

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function signalPids(pids, signal) {
  for (const pid of pids) {
    try { process.kill(pid, signal) } catch { /* 进程已退出 */ }
  }
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

/** 主进程热重启时会立刻启动新代理；等旧开发包释放单实例锁后再通过 open 启动。 */
async function waitForPreviousInstance() {
  const deadline = Date.now() + 5000
  while (bundlePids().length > 0 && Date.now() < deadline) await sleep(60)
}

function copyGrowth(path, state, stream) {
  let size
  try { size = statSync(path).size } catch { return }
  if (size <= state.offset) {
    if (size < state.offset) state.offset = 0
    return
  }
  let fd
  try {
    fd = openSync(path, 'r')
    const chunk = Buffer.alloc(size - state.offset)
    const bytes = readSync(fd, chunk, 0, chunk.length, state.offset)
    if (bytes > 0) {
      state.offset += bytes
      stream.write(chunk.subarray(0, bytes))
    }
  } catch {
    // 输出文件正在被 Electron 改写时跳过本轮，下一轮继续。
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd) } catch { /* 文件已关闭 */ }
    }
  }
}

async function run() {
  await waitForPreviousInstance()
  const ioDir = mkdtempSync(join(tmpdir(), 'enest-dev-launch-'))
  const stdoutPath = join(ioDir, 'stdout.log')
  const stderrPath = join(ioDir, 'stderr.log')
  writeFileSync(stdoutPath, '')
  writeFileSync(stderrPath, '')
  const stdoutState = { offset: 0 }
  const stderrState = { offset: 0 }
  const pump = () => {
    copyGrowth(stdoutPath, stdoutState, process.stdout)
    copyGrowth(stderrPath, stderrState, process.stderr)
  }

  const args = process.argv.slice(2)
  // LaunchServices 启动的进程工作目录是 /，把入口参数转成绝对路径，Electron 才能加载项目而不是根目录。
  if (args.length > 0 && !args[0].startsWith('-')) args[0] = resolve(process.cwd(), args[0])
  const openArgs = ['-n', '-W', '-a', bundle]
  for (const pair of launchEnvironment()) openArgs.push('--env', pair)
  openArgs.push('--stdout', stdoutPath, '--stderr', stderrPath)
  if (args.length > 0) openArgs.push('--args', ...args)

  const timer = setInterval(pump, 80)
  const child = spawn('/usr/bin/open', openArgs, { stdio: 'ignore' })
  let stopping = false
  let finished = false
  let targetPids = []
  let stopTask = Promise.resolve()

  const finish = (code) => {
    if (finished) return
    finished = true
    clearInterval(timer)
    pump()
    try { rmSync(ioDir, { recursive: true, force: true }) } catch { /* 临时目录已清理 */ }
    process.exitCode = code
  }

  // LaunchServices 不返回应用 PID；在信号到达前先找到并记住它，便于只回收本次启动的实例。
  const discover = async () => {
    const deadline = Date.now() + 15_000
    while (!stopping && !finished && targetPids.length === 0 && Date.now() < deadline) {
      targetPids = bundlePids()
      if (targetPids.length === 0) await sleep(80)
    }
  }
  void discover()

  const stopBundle = async (signal) => {
    // 让同步部分离开信号回调上下文，后续 ps/等待都按普通事件循环执行。
    await sleep(0)
    const started = Date.now()
    let pids = [...targetPids]
    if (pids.length === 0) {
      // 信号早于 PID 发现时在事件循环里补查一次。
      pids = bundlePids()
      targetPids = pids
    }
    signalPids(pids, signal)
    while (Date.now() - started < 2000) {
      const live = pids.filter(isAlive)
      if (pids.length > 0 && live.length === 0) return
      if (live.length > 0 && Date.now() - started >= 1200) signalPids(live, 'SIGKILL')
      if (pids.length === 0 && Date.now() - started >= 300) {
        const found = bundlePids()
        if (found.length > 0) {
          pids = found
          targetPids = found
          signalPids(pids, signal)
        }
      }
      await sleep(50)
    }
    signalPids(pids.filter(isAlive), 'SIGKILL')
  }

  const finishAfterStop = async () => {
    await stopTask
    finish(0)
  }

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      if (stopping) return
      stopping = true
      // 信号回调里只发信号；ps 查询和回收循环放到事件循环里，避免派生子进程被信号打断。
      signalPids(targetPids, signal)
      stopTask = stopBundle(signal)
    })
  }

  child.once('error', (error) => {
    console.error(`eNest 开发启动代理无法执行 open：${String(error)}`)
    finish(1)
  })
  child.once('close', (code, signal) => {
    pump()
    if (stopping) void finishAfterStop()
    else finish(code ?? (signal ? 1 : 0))
  })
}

run().catch((error) => {
  console.error(`eNest 开发启动代理失败：${String(error)}`)
  process.exitCode = 1
})
