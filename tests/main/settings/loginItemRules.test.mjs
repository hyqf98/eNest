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
const { desktopExecValue, parseLinuxDesktopRegistered, resolveNativeEnabled,
  HIDDEN_LAUNCH_ARG, isHiddenLaunch, linuxDesktopHasHiddenArg, needsHiddenLaunchArgs } = module.exports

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

/* ---------- 隐藏启动：本次是不是登录自启拉起 ---------- */

test('隐藏启动：argv 里有确切参数才算', () => {
  assert.equal(isHiddenLaunch(['eNest.exe', HIDDEN_LAUNCH_ARG]), true)
  assert.equal(isHiddenLaunch(['eNest.exe', '--other', HIDDEN_LAUNCH_ARG, 'file.png']), true, '参数位置不限')
})

test('隐藏启动：相近写法与正常启动都不算', () => {
  // 手动点图标启动、外部打开文件都不带它；写法相近的参数不能被当成本次意图，
  // 否则用户主动打开应用却只看到托盘图标。
  assert.equal(isHiddenLaunch(['eNest.exe']), false)
  assert.equal(isHiddenLaunch([]), false)
  assert.equal(isHiddenLaunch(['eNest.exe', '--hidden=x']), false, '带值')
  assert.equal(isHiddenLaunch(['eNest.exe', '-hidden']), false, '单横线')
  assert.equal(isHiddenLaunch(['eNest.exe', 'D:\\--hidden\\file.png']), false, '出现在路径里')
})

/* ---------- 隐藏启动：Linux .desktop 的 Exec 是否已带参数 ---------- */

test('Linux Exec：带参数算已升级', () => {
  assert.equal(linuxDesktopHasHiddenArg(`Exec=/opt/eNest/eNest ${HIDDEN_LAUNCH_ARG}\n`), true)
  assert.equal(linuxDesktopHasHiddenArg('Exec="/opt/My Apps/eNest" --hidden\n'), true, '带引号路径')
  assert.equal(linuxDesktopHasHiddenArg(`Exec=/opt/eNest/eNest ${HIDDEN_LAUNCH_ARG} %U\n`), true, '后面还有其它参数')
})

test('Linux Exec：不带参数、参数在路径里、或没有 Exec 都不算', () => {
  assert.equal(linuxDesktopHasHiddenArg('Exec=/opt/eNest/eNest\n'), false)
  assert.equal(linuxDesktopHasHiddenArg('Exec=/opt/--hidden/eNest\n'), false, '路径里含同样字样')
  assert.equal(linuxDesktopHasHiddenArg('Exec=/opt/eNest/eNest --hidden=x\n'), false, '带值不是同一个参数')
  assert.equal(linuxDesktopHasHiddenArg('[Desktop Entry]\nName=eNest\n'), false)
  // Exec 之外的行里出现不算。
  assert.equal(linuxDesktopHasHiddenArg('Comment=starts with --hidden\nExec=/opt/eNest/eNest\n'), false)
})

/* ---------- 隐藏启动：Windows 旧注册要不要补写参数 ---------- */

const EXE = 'C:\\Users\\a\\AppData\\Local\\eNest\\eNest.exe'

test('Windows 旧注册：已自启、是本程序、缺参数 → 要补写', () => {
  assert.equal(needsHiddenLaunchArgs(
    { executableWillLaunchAtLogin: true, launchItems: [{ path: EXE, args: [] }] }, EXE), true)
  assert.equal(needsHiddenLaunchArgs(
    { executableWillLaunchAtLogin: true, launchItems: [{ path: EXE }] }, EXE), true, '缺 args 字段也算旧写法')
})

test('Windows 旧注册：已带参数 → 不用补写', () => {
  assert.equal(needsHiddenLaunchArgs(
    { executableWillLaunchAtLogin: true, launchItems: [{ path: EXE, args: ['--hidden'] }] }, EXE), false)
})

test('Windows 旧注册：自启没开 → 不动，绝不替用户打开自启', () => {
  assert.equal(needsHiddenLaunchArgs(
    { executableWillLaunchAtLogin: false, launchItems: [{ path: EXE, args: [] }] }, EXE), false, '任务管理器禁用')
  assert.equal(needsHiddenLaunchArgs({ executableWillLaunchAtLogin: false, launchItems: [] }, EXE), false, '未注册')
})

test('Windows 旧注册：列不出本程序的项 → 不动注册表', () => {
  // 列表里只有别的程序，或路径对不上：宁可这次不隐藏，也不按猜测重写。
  assert.equal(needsHiddenLaunchArgs(
    { executableWillLaunchAtLogin: true, launchItems: [{ path: 'C:\\Other\\app.exe', args: [] }] }, EXE), false)
  assert.equal(needsHiddenLaunchArgs({ executableWillLaunchAtLogin: true, launchItems: [] }, EXE), false)
})

test('Windows 旧注册：拿不到登录项明细（launchItems 不是数组）→ 不动注册表', () => {
  // 老版本 Electron 或异常返回。字段缺失是「不知道」，不等于「确实没有」，不能当成需要补写。
  assert.equal(needsHiddenLaunchArgs({ executableWillLaunchAtLogin: true }, EXE), false)
  assert.equal(needsHiddenLaunchArgs({ executableWillLaunchAtLogin: true, launchItems: null }, EXE), false)
})

test('Windows 旧注册：路径比较不区分大小写与斜杠方向', () => {
  assert.equal(needsHiddenLaunchArgs(
    { executableWillLaunchAtLogin: true, launchItems: [{ path: 'c:/users/a/appdata/local/enest/eNest.exe', args: [] }] }, EXE), true)
})
