/**
 * 开机自启的纯判断逻辑。
 *
 * 这三个判断决定设置页显示「已开启」还是「已关闭」。判断错了，用户看到的是假状态：
 * 显示已开启但开机不启动，或者显示已关闭但实际会启动。
 * 只测判断，不碰文件系统和 Electron API。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'

// 源码是 TypeScript，测试是 .mjs：现场转译成 CommonJS 再加载，不引入构建步骤。
const require = createRequire(import.meta.url)
const js = ts.transpileModule(readFileSync(new URL('../../../src/main/settings/loginItemRules.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText
const module = { exports: {} }
new Function('exports', 'module', 'require', js)(module.exports, module, require)
const { desktopExecValue, parseLinuxDesktopRegistered, resolveNativeEnabled } = module.exports

/* ---------- Linux：Exec 值转义 ---------- */

test('Exec：普通路径不加引号', () => {
  assert.equal(desktopExecValue('/usr/bin/enest'), '/usr/bin/enest')
  assert.equal(desktopExecValue('/opt/enest/eNest'), '/opt/enest/eNest')
})

test('Exec：路径含空格必须整体加双引号', () => {
  // 不加引号时桌面环境会把它拆成两个参数，启动失败。
  assert.equal(desktopExecValue('/opt/My Apps/enest'), '"/opt/My Apps/enest"')
  assert.equal(desktopExecValue('/home/a b/c d/enest'), '"/home/a b/c d/enest"')
})

test('Exec：引号内的保留字符逐个转义', () => {
  assert.equal(desktopExecValue('/opt/a"b/enest'), '"/opt/a\\"b/enest"', '双引号')
  assert.equal(desktopExecValue('/opt/a$b/enest'), '"/opt/a\\$b/enest"', '美元符号')
  assert.equal(desktopExecValue('/opt/a`b/enest'), '"/opt/a\\`b/enest"', '反引号')
  assert.equal(desktopExecValue('/opt/a\\b/enest'), '"/opt/a\\\\b/enest"', '反斜杠')
})

test('Exec：非 ASCII 路径不加引号也合法', () => {
  // 中文、日文这类不含空格与保留字符的路径，规范允许不加引号。
  assert.equal(desktopExecValue('/opt/中文/enest'), '/opt/中文/enest')
})

test('Exec：转义结果按桌面规范解析回来等于原路径', () => {
  // 这条最要紧：写进去和读回来必须一致，否则开机启动的是别的参数。
  const parseExec = exec => {
    const s = exec.trim()
    if (!s.startsWith('"')) return s.split(/\s+/)
    let out = ''
    for (let i = 1; i < s.length; i += 1) {
      if (s[i] === '\\' && i + 1 < s.length) { out += s[i + 1]; i += 1; continue }
      if (s[i] === '"') break
      out += s[i]
    }
    return [out]
  }
  const paths = [
    '/usr/bin/enest',
    '/opt/My Apps/enest',
    '/opt/a"b/enest',
    '/opt/a$b/enest',
    '/opt/a`b/enest',
    '/opt/a\\b/enest',
    '/opt/中文/enest',
  ]
  for (const path of paths) {
    assert.deepEqual(parseExec(desktopExecValue(path)), [path], `往返失败：${path}`)
  }
})

/* ---------- Linux：读回是否真的会启动 ---------- */

test('Linux 读回：正常注册的文件算已启用', () => {
  const content = '[Desktop Entry]\nType=Application\nName=eNest\nExec=/usr/bin/enest\n'
  assert.equal(parseLinuxDesktopRegistered(content), true)
})

test('Linux 读回：被禁用的文件不算已启用', () => {
  // 用户在「启动应用程序」里取消勾选时，桌面环境只改标志位，文件还在。
  const hidden = '[Desktop Entry]\nName=eNest\nExec=/usr/bin/enest\nHidden=true\n'
  assert.equal(parseLinuxDesktopRegistered(hidden), false, 'Hidden=true')
  const disabled = '[Desktop Entry]\nName=eNest\nExec=/usr/bin/enest\nX-GNOME-Autostart-enabled=false\n'
  assert.equal(parseLinuxDesktopRegistered(disabled), false, 'X-GNOME-Autostart-enabled=false')
})

test('Linux 读回：标志位大小写与空白不影响判断', () => {
  assert.equal(parseLinuxDesktopRegistered('Exec=/x\nhidden = true\n'), false)
  assert.equal(parseLinuxDesktopRegistered('Exec=/x\nHIDDEN=TRUE\n'), false)
  assert.equal(parseLinuxDesktopRegistered('Exec=/x\nHidden=false\n'), true, 'Hidden=false 是启用')
})

test('Linux 读回：缺 Exec 或 Exec 为空不算已启用', () => {
  assert.equal(parseLinuxDesktopRegistered('[Desktop Entry]\nName=eNest\n'), false)
  assert.equal(parseLinuxDesktopRegistered('[Desktop Entry]\nExec=\n'), false)
  assert.equal(parseLinuxDesktopRegistered('[Desktop Entry]\nExec=   \n'), false)
})

test('Linux 读回：带引号的 Exec 也算有效', () => {
  assert.equal(parseLinuxDesktopRegistered('Exec="/opt/My Apps/enest"\n'), true)
})

/* ---------- macOS / Windows：从系统设置里取真实状态 ---------- */

test('macOS 只看 openAtLogin', () => {
  assert.equal(resolveNativeEnabled('darwin', { openAtLogin: true }), true)
  assert.equal(resolveNativeEnabled('darwin', { openAtLogin: false }), false)
  assert.equal(resolveNativeEnabled('darwin', {}), false, '字段缺失按未启用')
})

test('Windows 看 executableWillLaunchAtLogin，不看 openAtLogin', () => {
  // 任务管理器里禁用后，注册表项还在（openAtLogin 仍 true），但不会启动。
  assert.equal(
    resolveNativeEnabled('win32', { openAtLogin: true, executableWillLaunchAtLogin: false }),
    false,
    '任务管理器禁用：注册项还在但不会启动，必须读成未启用',
  )
  assert.equal(
    resolveNativeEnabled('win32', { openAtLogin: true, executableWillLaunchAtLogin: true }),
    true,
  )
  assert.equal(
    resolveNativeEnabled('win32', { openAtLogin: false, executableWillLaunchAtLogin: false }),
    false,
  )
})

test('Windows 缺 executableWillLaunchAtLogin 时按未启用，不退回去看 openAtLogin', () => {
  // 老版本 Electron 或异常返回时宁可显示未启用：显示已开启而实际不启动更难排查。
  assert.equal(resolveNativeEnabled('win32', { openAtLogin: true }), false)
})
