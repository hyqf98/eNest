/**
 * loginItemRules — 开机自启的纯判断逻辑（不碰 fs、不碰 electron）
 *
 * 单独放一份是为了能直接测：这三个判断决定「设置页显示已开启还是已关闭」，
 * 错了用户就会看到假状态。loginItemService 只负责读文件、调平台 API，
 * 判断全部走这里。
 */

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
