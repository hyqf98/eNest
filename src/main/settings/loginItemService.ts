/**
 * loginItemService — 开机自启（登录启动）三平台实现
 * 职责：读/写系统级自启注册，并把偏好同步落 settings.general.launchAtLogin。
 *  - macOS：app.setLoginItemSettings（SMAppService/LoginItems，需打包+签名+公证才可靠）。
 *  - Windows：同 API 走 HKCU Run 键；打包后 process.execPath 即最终 exe，直接注册。
 *  - Linux：Electron 无原生实现，自管 XDG ~/.config/autostart/*.desktop。
 * 登录启动一律隐藏到托盘、不弹主窗（isLaunchHidden）：Windows / Linux 靠注册时写进去的
 * --hidden 参数，macOS 靠系统标记 wasOpenedAtLogin。
 * 状态以「系统实际注册」为唯一事实：用户在系统设置里手动禁用后，读取回写偏好同步。
 * 被 shellHandlers 调用；关键依赖 electron app、settingsStore。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { LoginItemSetResult, LoginItemState } from '@shared/types/shell'
import { logInfo, logWarn } from '@main/logs/logService'
import { HIDDEN_LAUNCH_ARG, desktopExecValue, isHiddenLaunch, linuxDesktopHasHiddenArg, needsHiddenLaunchArgs, parseLinuxDesktopRegistered, resolveNativeEnabled } from './loginItemRules'

const LINUX_DESKTOP_FILE = 'eNest.desktop'

function linuxAutostartDir(): string {
  const configHome = process.env.XDG_CONFIG_HOME
    || (process.env.HOME ? join(process.env.HOME, '.config') : '')
  return configHome ? join(configHome, 'autostart') : ''
}

function linuxDesktopPath(): string {
  return join(linuxAutostartDir(), LINUX_DESKTOP_FILE)
}

/** Linux：文件存在且内容没被禁用才算已注册（判断在 loginItemRules 里）。 */
function readLinuxRegistered(): boolean {
  try {
    const file = linuxDesktopPath()
    if (!existsSync(file)) return false
    return parseLinuxDesktopRegistered(readFileSync(file, 'utf-8'))
  } catch {
    return false
  }
}

function writeLinuxDesktopFile(): void {
  const dir = linuxAutostartDir()
  mkdirSync(dir, { recursive: true })
  const content = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${app.getName() || 'eNest'}`,
    `Exec=${desktopExecValue(process.execPath)} ${HIDDEN_LAUNCH_ARG}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    ''
  ].join('\n')
  writeFileSync(linuxDesktopPath(), content, 'utf-8')
}

/**
 * 本次进程是否由登录自启拉起，应当隐藏到托盘。
 * Windows / Linux 看启动参数；macOS 的登录项不传参数，由系统给出 wasOpenedAtLogin。
 * 打包前不判断：dev 下进程由 npm/electron-vite 拉起，这些标记都不可信。
 */
export function isLaunchHidden(argv: readonly string[] = process.argv): boolean {
  if (!app.isPackaged) return false
  if (isHiddenLaunch(argv)) return true
  if (process.platform !== 'darwin') return false
  try { return app.getLoginItemSettings().wasOpenedAtLogin === true } catch { return false }
}

/**
 * 读取系统实际自启状态。非 Linux 平台未打包（dev）时 Electron API 不可靠，
 * 直接返回 supported=false 而非呈现一个开关了也不生效的假状态。
 */
export function getLoginItemState(): LoginItemState {
  if (process.platform === 'linux') {
    // 无 XDG 目录（HOME 缺失等）视为平台不支持，开关只读。
    if (!linuxAutostartDir()) return { supported: false, enabled: false }
    return { supported: true, enabled: readLinuxRegistered() }
  }
  // macOS/Windows：dev 未打包时注册会指向 node/electron 二进制，静默失败或行为错误。
  if (!app.isPackaged) return { supported: false, enabled: false }
  try {
    return { supported: true, enabled: resolveNativeEnabled(process.platform, app.getLoginItemSettings()) }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logWarn('login-item', `read state failed: ${message}`)
    return { supported: true, enabled: false, error: message }
  }
}

/**
 * 注册/注销自启并落偏好。注册后立即读回验证（macOS 未签名未公证会静默失败），
 * 以验证结果为准返回，避免「设置显示已开启、系统实际没注册」的假状态。
 */
export async function setLoginItemEnabled(enabled: boolean): Promise<LoginItemSetResult> {
  const state = getLoginItemState()
  if (!state.supported) {
    return { ok: false, enabled: state.enabled, error: 'login item not supported on this setup' }
  }
  try {
    if (process.platform === 'linux') {
      if (enabled) writeLinuxDesktopFile()
      else if (existsSync(linuxDesktopPath())) rmSync(linuxDesktopPath())
    } else if (process.platform === 'win32') {
      // enabled 控制「启动审批」那一位：用户曾在任务管理器里禁用过，
      // 只写 openAtLogin 不会把它重新批准，开机仍然不会启动。
      // args 让登录启动带上 --hidden：不弹主窗，只挂托盘。
      app.setLoginItemSettings({ openAtLogin: enabled, enabled, args: [HIDDEN_LAUNCH_ARG] })
    } else {
      // macOS 的登录项不传参数，是否隐藏由系统的 wasOpenedAtLogin 标记决定。
      app.setLoginItemSettings({ openAtLogin: enabled })
    }
    // 读回验证：Electron 注册可能静默失败（签名/权限），存储与 UI 都以真实结果为准。
    const actual = getLoginItemState()
    if (actual.enabled !== enabled) {
      logWarn('login-item', `register mismatch: want=${enabled} actual=${actual.enabled}`)
      return { ok: false, enabled: actual.enabled, error: actual.error ?? 'system rejected the login item change' }
    }
    logInfo('login-item', `login item ${enabled ? 'registered' : 'unregistered'}`)
    return { ok: true, enabled: actual.enabled }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logWarn('login-item', `write failed: ${message}`)
    return { ok: false, enabled: getLoginItemState().enabled, error: message }
  }
}

/**
 * 把旧版本注册的登录项升级成「隐藏到托盘」的写法。
 *
 * 在此之前登录启动会直接弹主窗。已开启自启的用户升级后不用关掉再开一次：
 * Windows 补 Run 键的 --hidden 参数，Linux 补 .desktop 的 Exec。
 * 只在已经注册自启时才动手，不会替用户把自启打开。失败只记日志，不影响启动。
 */
export function upgradeLoginItemToHidden(): void {
  if (!app.isPackaged) return
  try {
    if (process.platform === 'win32') {
      const settings = app.getLoginItemSettings()
      if (!needsHiddenLaunchArgs(settings, process.execPath)) return
      // enabled 保持 true：补参数的同时不要动「启动审批」那一位。
      app.setLoginItemSettings({ openAtLogin: true, enabled: true, args: [HIDDEN_LAUNCH_ARG] })
      logInfo('login-item', 'login item upgraded to hidden launch')
    } else if (process.platform === 'linux') {
      const file = linuxDesktopPath()
      if (!existsSync(file) || !readLinuxRegistered()) return
      const content = readFileSync(file, 'utf-8')
      if (linuxDesktopHasHiddenArg(content)) return
      // 只改 Exec 这一行，保留用户或桌面环境写的其它字段（注释、启动延时等）。
      const next = content.replace(/^Exec=.*$/m, `Exec=${desktopExecValue(process.execPath)} ${HIDDEN_LAUNCH_ARG}`)
      if (next === content) return
      writeFileSync(file, next, 'utf-8')
      logInfo('login-item', 'autostart entry upgraded to hidden launch')
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logWarn('login-item', `hidden-launch upgrade skipped: ${message}`)
  }
}
