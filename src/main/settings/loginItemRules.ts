/**
 * loginItemRules — 开机自启的纯判断逻辑（不碰 fs、不碰 electron）
 *
 * 单独放一份是为了能直接测：这些判断决定「设置页显示已开启还是已关闭」、
 * 「本次启动要不要隐藏到托盘」和「要不要改写用户的登录项」，错了用户就会看到
 * 假状态或遇到意料之外的窗口行为。loginItemService 只负责读文件、调平台 API，
 * 判断全部走这里。
 */

/**
 * 登录自启时附加的启动参数。带上它启动 = 不显示主窗，只挂托盘。
 *
 * 为什么不用系统自带的「隐藏启动」：Electron 已移除 openAsHidden；Windows 上也没有
 * 「本次是不是登录启动」的系统标记（wasOpenedAtLogin 仅 macOS 有）。所以三平台统一
 * 用这个参数表达意图——注册自启时写进去，启动后看 argv 里有没有。
 * 手动点图标启动不带它，行为与以前一致。
 */
export const HIDDEN_LAUNCH_ARG = '--hidden'

/**
 * 本次进程是不是由登录自启拉起（且应隐藏到托盘）。
 *
 * 只认 argv 里那个确切的参数：`--hidden=x`、`-hidden`、`-- hidden` 都不算，
 * 避免把别的程序的参数或用户随手敲的相近写法当成本次意图。
 */
export function isHiddenLaunch(argv: readonly string[]): boolean {
  return argv.includes(HIDDEN_LAUNCH_ARG)
}

/**
 * 把可执行文件路径写成 .desktop 的 Exec 值。
 *
 * Exec 不是 shell 命令行，桌面环境按它自己的规则拆参数：路径里有空格就会被拆成
 * 两个参数，启动直接失败（/opt/My Apps/eNest 这种装法很常见）。
 * 规范要求含空格或保留字符时整体加双引号，引号内的 " ` $ \ 各用反斜杠转义。
 * 字符串字段（Name 等）的转义规则不同，别把这份转义复用过去。
 */
export function desktopExecValue(execPath: string): string {
  const escaped = execPath.replace(/(["`$\\])/g, '\\$1')
  // 只有需要时才加引号，普通路径保持可读。
  return /[\s"'`$\\<>~|&;()*?#]/.test(execPath) ? `"${escaped}"` : escaped
}

/**
 * Linux：.desktop 的 Exec 里带没带隐藏参数。
 *
 * 只看 Exec 那一行、且参数自成一项：路径本身含 "--hidden" 字样时不算
 * （比如装在同名目录下）。行尾或后面跟空白才算一项参数。
 */
export function linuxDesktopHasHiddenArg(content: string): boolean {
  const exec = content.match(/^\s*Exec\s*=(.*)$/m)?.[1]
  if (exec === undefined) return false
  return new RegExp(`(^|\\s)${HIDDEN_LAUNCH_ARG}(\\s|$)`).test(exec)
}

/**
 * 从 .desktop 文件内容判断是否真的会开机启动。
 *
 * 用户在「启动应用程序」里取消勾选时，桌面环境写的是 Hidden=true 或
 * X-GNOME-Autostart-enabled=false：文件还在，但不会启动。
 * 只看文件存在会把「已禁用」读成「已启用」。
 */
export function parseLinuxDesktopRegistered(content: string): boolean {
  if (!/^\s*Exec\s*=\s*\S/m.test(content)) return false
  if (/^\s*Hidden\s*=\s*true\s*$/im.test(content)) return false
  if (/^\s*X-GNOME-Autostart-enabled\s*=\s*false\s*$/im.test(content)) return false
  return true
}

/** macOS / Windows 上从 app.getLoginItemSettings() 的返回值取「会不会真的自启」。 */
export interface LoginItemSettingsLike {
  openAtLogin?: boolean
  executableWillLaunchAtLogin?: boolean
}

/** getLoginItemSettings().launchItems 里与判断有关的字段。 */
export interface LaunchItemsLike {
  path?: string
  args?: string[]
}

/**
 * Windows：登录项是旧写法（已注册、会自启，但不带隐藏参数），需要补写成新写法。
 *
 * 旧版本注册的 Run 键不带参数，登录时会直接弹主窗。升级后把它补上 --hidden，
 * 用户不用关掉自启再开一次。只认本程序自己的那一项：路径与当前可执行文件一致。
 * 任何不确定的情况都返回 false——宁可这次登录不隐藏，也不按猜测重写用户的登录项，
 * 更不会替用户把自启打开。
 */
export function needsHiddenLaunchArgs(settings: LoginItemSettingsLike & { launchItems?: LaunchItemsLike[] }, execPath: string): boolean {
  // 自启没开（含被任务管理器禁用）：不是「要升级」的情况。
  if (settings.executableWillLaunchAtLogin !== true) return false
  // launchItems 不是数组：拿不到登录项明细（老版本 Electron、异常返回），无从判断。
  if (!Array.isArray(settings.launchItems)) return false
  // 明细里找不到本程序的那一项：这次可执行文件的路径和注册时对不上（换过安装位置等）。
  const own = settings.launchItems.find(item => typeof item.path === 'string' && pathEquals(item.path, execPath))
  if (!own) return false
  return !Array.isArray(own.args) || !isHiddenLaunch(own.args)
}

/** Windows 路径不区分大小写；反斜杠与正斜杠等价。 */
function pathEquals(left: string, right: string): boolean {
  return left.replace(/\//g, '\\').toLowerCase() === right.replace(/\//g, '\\').toLowerCase()
}

/**
 * Windows 上 openAtLogin 只反映「注册表里有没有这一项」，用户在任务管理器
 * 的启动页把它禁用后它仍是 true。真正决定会不会自启的是
 * executableWillLaunchAtLogin（该项的启动审批状态）。
 * 只看 openAtLogin 的话，设置页会显示「已开启」而实际开机不会启动。
 */
export function resolveNativeEnabled(platform: string, settings: LoginItemSettingsLike): boolean {
  return platform === 'win32'
    ? settings.executableWillLaunchAtLogin === true
    : settings.openAtLogin === true
}
