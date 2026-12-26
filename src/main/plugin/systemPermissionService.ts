/**
 * systemPermissionService — 统一的系统权限层
 * 职责：插件不需要自己判断操作系统是否已授权。宿主在执行需要系统权限的操作前查询状态，
 *       缺权限时由这里弹出说明框（不是授权框：eNest 只解释缺什么、去哪开），用户选择后打开系统设置，
 *       屏幕采集离开当前场景后须重新发起。插件页面也可以通过 `permission.status` / `permission.request` 主动查询。
 *
 * 支持的权限：屏幕录制、辅助功能、麦克风、摄像头、通知。
 * 平台差异（按 Electron 45 自带类型标注）：
 *  - darwin：屏幕/麦克风/摄像头用 getMediaAccessStatus 查询；辅助功能用 macOS 官方
 *    isTrustedAccessibilityClient 查询 eNest.app 自身；通知无可靠查询接口。
 *  - win32：麦克风/摄像头可查询，屏幕录制与辅助功能不需要系统授权，通知无查询接口。
 *  - linux：没有状态查询接口；麦克风/摄像头/屏幕按 unknown 放行，屏幕共享在 Wayland 下由系统选择器授权。
 * 查不到状态的平台一律视为放行，绝不因为查不到就拦截用户操作。
 */
import { desktopCapturer, dialog, shell, systemPreferences } from 'electron'
import { release } from 'node:os'
import { getMainWindow } from '@main/window/createShellWindow'
import { acquireQuickInteraction } from '@main/window/createQuickWindow'
import { showPermissionGuide } from '@main/window/permissionGuide'
import { pluginHost } from '@main/plugin/PluginHost'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { isNonInteractive, interactionError, trackNativeInteraction } from '@main/plugin/pluginInteractionPolicy'
import { nativePermissionState, requestNativePermission } from '@main/clipboard/nativeClipboard'
import { logInfo, logWarn } from '@main/logs/logService'
import type { SystemPermissionKind, SystemPermissionSnapshot, SystemPermissionStatus } from '@shared/types/plugin/permission'

interface KindDescriptor {
  name: string
  /** 系统设置里对应的位置，用于说明框正文和打开按钮 */
  settingsLabel: string
  /** 系统设置里的权限面板短名称，用于拖入授权卡片 */
  settingsName: string
  settingsUrl: { darwin?: string; win32?: string }
  /** 该权限为什么会让插件功能失败 */
  effect: string
}

const PLATFORM = process.platform
const DARWIN_MAJOR = PLATFORM === 'darwin' ? Number.parseInt(release().split('.')[0] ?? '', 10) : 0
/** macOS 15（Darwin 24）起屏幕录制面板改名为「屏幕与系统音频录制」，macOS 27 中文名调整为「录屏与系统录音」。 */
const MAC_SCREEN_PANE = DARWIN_MAJOR >= 27 ? '录屏与系统录音' : DARWIN_MAJOR >= 24 ? '屏幕与系统音频录制' : '屏幕录制'
/** macOS 27 起辅助功能面板在中文系统里显示为「设备控制和数据访问」。 */
const MAC_ACCESSIBILITY_PANE = DARWIN_MAJOR >= 27 ? '设备控制和数据访问' : '辅助功能'

function macPrivacyPane(name: string): { settingsLabel: string; settingsName: string } {
  return { settingsLabel: `系统设置 → 隐私与安全性 → ${name}`, settingsName: name }
}

function windowsPrivacyPane(name: string): { settingsLabel: string; settingsName: string } {
  return { settingsLabel: `Windows 设置 → 隐私和安全性 → ${name}`, settingsName: name }
}

function macLocation(name: string): { settingsLabel: string; settingsName: string } {
  return { settingsLabel: `系统设置 → ${name}`, settingsName: name }
}

const DESCRIPTORS: Readonly<Record<SystemPermissionKind, KindDescriptor>> = {
  screen: {
    name: '屏幕录制',
    ...(PLATFORM === 'darwin'
      ? macPrivacyPane(MAC_SCREEN_PANE)
      : PLATFORM === 'win32'
        ? { settingsLabel: 'Windows 设置 → 系统 → 屏幕截图', settingsName: '屏幕录制' }
        : macLocation('屏幕录制')),
    settingsUrl: { darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture' },
    effect: '截图、录屏和屏幕取色都会得到空白画面'
  },
  accessibility: {
    name: '辅助功能',
    ...(PLATFORM === 'darwin' ? macPrivacyPane(MAC_ACCESSIBILITY_PANE) : macLocation('辅助功能')),
    settingsUrl: { darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility' },
    effect: '把内容回贴到其他程序会失败'
  },
  microphone: {
    name: '麦克风',
    ...(PLATFORM === 'darwin'
      ? macPrivacyPane('麦克风')
      : PLATFORM === 'win32'
        ? windowsPrivacyPane('麦克风')
        : macLocation('声音 → 麦克风')),
    settingsUrl: {
      darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
      win32: 'ms-settings:privacy-microphone'
    },
    effect: '录音和语音相关功能无法取得声音'
  },
  camera: {
    name: '摄像头',
    ...(PLATFORM === 'darwin'
      ? macPrivacyPane('摄像头')
      : PLATFORM === 'win32'
        ? windowsPrivacyPane('摄像头')
        : macLocation('声音 → 摄像头')),
    settingsUrl: {
      darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
      win32: 'ms-settings:privacy-webcam'
    },
    effect: '拍照和视频相关功能无法取得画面'
  },
  notification: {
    name: '通知',
    ...(PLATFORM === 'darwin'
      ? { settingsLabel: '系统设置 → 通知 → eNest', settingsName: '通知' }
      : PLATFORM === 'win32'
        ? { settingsLabel: 'Windows 设置 → 系统 → 通知', settingsName: '通知' }
        : macLocation('通知')),
    settingsUrl: {
      darwin: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
      win32: 'ms-settings:notifications'
    },
    effect: '系统通知不会显示，应用内提示仍会出现'
  }
}

/** 支持的权限类型清单，由说明文案表派生，避免两处手写不一致。 */
export const SYSTEM_PERMISSION_KINDS = Object.keys(DESCRIPTORS) as readonly SystemPermissionKind[]

function mediaStatus(kind: 'screen' | 'microphone' | 'camera'): SystemPermissionStatus {
  try {
    const value = systemPreferences.getMediaAccessStatus(kind)
    if (value === 'granted' || value === 'not-determined' || value === 'denied' || value === 'restricted') return value
    return 'unknown'
  } catch {
    // 老系统或精简平台没有该 API：不拦截。
    return 'unknown'
  }
}

/**
 * 纯查询：只读状态，不弹任何系统授权窗、不打开设置。
 * 后台与 MCP 调用只允许走这里，绝不因为一次查询触发系统提示。
 */
async function checkSystemPermission(kind: SystemPermissionKind): Promise<SystemPermissionStatus> {
  if (kind === 'notification') return 'unknown'
  if (kind === 'screen') {
    if (PLATFORM === 'darwin') return mediaStatus('screen')
    // Windows 对屏幕捕获恒放行；Linux 等其他平台无状态接口，Wayland 由采集时的系统选择器授权。
    return PLATFORM === 'win32' ? 'granted' : 'unknown'
  }
  if (kind === 'accessibility') {
    if (PLATFORM !== 'darwin') return 'not-applicable'
    // 辅助功能授权问 eNest.app 自己：系统设置里那一项就是它，用户勾的也是它。
    const state = await nativePermissionState()
    return state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'not-determined'
  }
  if (PLATFORM === 'darwin' || PLATFORM === 'win32') return mediaStatus(kind)
  // Linux 等平台没有媒体权限查询接口，按查不到状态放行，不拦截用户操作。
  return 'unknown'
}

function blockingReason(kind: SystemPermissionKind, status: SystemPermissionStatus): string | undefined {
  if (status === 'granted' || status === 'unknown' || status === 'not-applicable') return undefined
  const descriptor = DESCRIPTORS[kind]
  if (status === 'restricted') {
    return `${descriptor.name}权限被这台设备的系统策略锁定，需要管理员在${descriptor.settingsLabel}中解除限制。`
  }
  return `eNest 还没有${descriptor.name}权限，${descriptor.effect}。请到${descriptor.settingsLabel}为 eNest 打开授权。`
}

/**
 * 本次进程是否已经触发过 macOS 屏幕录制系统询问。
 * Electron 的 desktopCapturer.getSources 在 macOS 上会调用 CGRequestScreenCaptureAccess()：
 * 未授权时前几次调用会反复弹系统提示。eNest 每个进程最多主动触发一次，之后改走系统设置引导。
 */
let screenPromptAttempted = false

/**
 * 取得一次「允许触发系统屏幕录制询问」的资格。
 * screenService 只在真正调用 desktopCapturer 前调用；成功返回 true 后本进程不再尝试。
 */
export function tryClaimScreenPromptAttempt(): boolean {
  if (PLATFORM !== 'darwin' || screenPromptAttempted) return false
  screenPromptAttempted = true
  logInfo('permission', 'screen: issuing one-time system capture permission prompt')
  return true
}

interface NativeConsentResult {
  status: SystemPermissionStatus
  /** 是否真的发起了一次系统询问（系统弹窗可能仍在等待用户操作）。 */
  prompted: boolean
}

/** 麦克风/摄像头系统授权窗并发调用合并，避免用户连续点击弹出多个系统询问。 */
const mediaConsentRequests = new Map<'microphone' | 'camera', Promise<NativeConsentResult>>()

/** 系统弹窗在 macOS 上每个代码签名只弹一次；已经请求过就直接引导去设置，避免按钮看起来没反应。 */
async function requestNativeConsent(kind: SystemPermissionKind): Promise<NativeConsentResult> {
  if (kind === 'microphone' || kind === 'camera') {
    if (PLATFORM !== 'darwin') return { status: await checkSystemPermission(kind), prompted: false }
    let pending = mediaConsentRequests.get(kind)
    if (!pending) {
      pending = (async (): Promise<NativeConsentResult> => {
        try {
          const granted = await systemPreferences.askForMediaAccess(kind)
          return granted ? { status: 'granted', prompted: false } : { status: 'denied', prompted: true }
        } catch {
          return { status: await checkSystemPermission(kind), prompted: false }
        }
      })().finally(() => { mediaConsentRequests.delete(kind) })
      mediaConsentRequests.set(kind, pending)
    }
    return pending
  }
  if (kind === 'accessibility') {
    if (PLATFORM !== 'darwin') return { status: 'not-applicable', prompted: false }
    const before = await nativePermissionState()
    if (before === 'granted') return { status: 'granted', prompted: false }
    if (before === 'denied') return { status: 'denied', prompted: false }
    const result = await requestNativePermission()
    const state = result?.permissionState
    if (state === 'granted') return { status: 'granted', prompted: false }
    return { status: state === 'denied' ? 'denied' : 'not-determined', prompted: true }
  }
  if (kind === 'screen' && PLATFORM === 'darwin') {
    // macOS 只有在应用真的尝试采集屏幕后才会把 eNest 写入权限列表；
    // 仅打开设置页时列表里没有可勾选的 eNest。1×1 缩略图只用于触发一次系统询问，不读取画面。
    if (tryClaimScreenPromptAttempt()) {
      try {
        await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
      } catch {
        // Electron 会在未授权时拒绝；是否授权仍以系统状态查询为准。
      }
      return { status: await checkSystemPermission(kind), prompted: true }
    }
    return { status: await checkSystemPermission(kind), prompted: false }
  }
  // 通知没有可请求的接口。
  return { status: await checkSystemPermission(kind), prompted: false }
}

/** 系统授权归应用。不同插件不能复用别人的同意，只共享“正在询问”和取消后的静默时间。 */
const prompting = new Set<SystemPermissionKind>()
const promptClosedAt = new Map<SystemPermissionKind, number>()
const PROMPT_THROTTLE_MS = 60_000

function beginPrompt(kind: SystemPermissionKind): boolean {
  const last = promptClosedAt.get(kind)
  if (prompting.has(kind) || (last !== undefined && Date.now() - last < PROMPT_THROTTLE_MS)) return false
  prompting.add(kind)
  return true
}

function endPrompt(kind: SystemPermissionKind, granted: boolean): void {
  prompting.delete(kind)
  if (granted) promptClosedAt.delete(kind)
  else promptClosedAt.set(kind, Date.now())
}

/** 当前平台在设置地址表里的键；Linux 没有对应面板，返回 undefined 由调用方静默跳过。 */
function settingsTarget(): 'darwin' | 'win32' | undefined {
  return PLATFORM === 'darwin' ? 'darwin' : PLATFORM === 'win32' ? 'win32' : undefined
}

function settingsUrl(kind: SystemPermissionKind): string | undefined {
  const target = settingsTarget()
  return target ? DESCRIPTORS[kind].settingsUrl[target] : undefined
}

function hasSettingsTarget(kind: SystemPermissionKind): boolean {
  return Boolean(settingsUrl(kind))
}

async function openSettings(kind: SystemPermissionKind): Promise<void> {
  const url = settingsUrl(kind)
  if (!url) return
  await shell.openExternal(url).catch(() => {
    // 系统设置不可用时保持静默；说明框已经给出了操作路径。
  })
}

/**
 * 在 macOS 系统设置窗口下方显示可拖入列表的 eNest 授权卡片，并跟随窗口移动。
 * 不弹说明框、不自动打开设置，供采集被拒或说明框打开设置后复用。
 */
export function showScreenPermissionGuide(): void {
  if (PLATFORM !== 'darwin') return
  void (async () => {
    try {
      const status = await checkSystemPermission('screen')
      // 已授权时只可能是系统尚未放行本次采集（常见于授权后未重启），不再弹出拖入卡片。
      if (status === 'granted' || status === 'unknown') return
      const descriptor = DESCRIPTORS.screen
      await showPermissionGuide({
        settingsLabel: descriptor.settingsLabel,
        settingsName: descriptor.settingsName,
        openSettings: () => openSettings('screen'),
        granted: async () => (await checkSystemPermission('screen')) === 'granted'
      })
    } catch (error) {
      logWarn('permission', `cannot show screen permission guide: ${String(error)}`)
    }
  })()
}

/**
 * 弹出说明框，有两种场景：
 * - settings（已拒绝）：解释缺什么、去哪开，按钮「打开系统设置」会跳转。
 * - upcoming（首次使用）：说明接下来系统会弹出授权框，允许用户在采集前取消。
 */
async function presentGuide(
  pluginId: string,
  kind: SystemPermissionKind,
  summary: string,
  mode: 'settings' | 'upcoming' = 'settings',
  signal?: AbortSignal,
  parent?: Electron.BrowserWindow
): Promise<boolean> {
  const descriptor = DESCRIPTORS[kind]
  const manifest = pluginRegistry.getManifest(pluginId)
  const name = manifest?.name || pluginId
  const win = parent ?? pluginHost.getContainerWindow(pluginId) ?? getMainWindow()
  if (!win || win.isDestroyed() || signal?.aborted) return false
  if (kind !== 'screen') {
    if (win.isMinimized()) win.restore()
    win.show()
  }
  const canOpenSettings = hasSettingsTarget(kind)
  const osName = PLATFORM === 'darwin' ? 'macOS' : PLATFORM === 'win32' ? 'Windows' : '系统'
  const releaseWindow = pluginHost.acquireWindowInteraction(pluginId)
  const releaseQuick = acquireQuickInteraction()
  try {
    const upcoming = mode === 'upcoming'
    const detail = [
      `插件：${name}`,
      `用途：${summary || descriptor.effect}`,
      `需要的系统权限：${descriptor.name}`,
      ...(upcoming
        ? ['', `接下来系统会弹出授权框，请选择允许。这个授权由 ${osName} 直接管，eNest 不能代替你点「允许」。`]
        : [
          `打开位置：${descriptor.settingsLabel}`,
          '',
          `这个授权由 ${osName} 直接管，eNest 不能代替你点「允许」。`,
          '应用更新或重新签名后系统可能把 eNest 当成新应用，需要在这里重新打开。',
          ...(kind === 'screen' && PLATFORM === 'darwin'
            ? [`如果列表里没有 eNest：把系统设置窗口下方卡片里的 eNest 图标拖进「${descriptor.settingsName}」列表，再打开开关；授权后如果画面仍为空，请完全退出并重新打开 eNest。`]
            : []),
          ...(kind === 'notification'
            ? ['系统通知授权（含横幅、声音和锁屏显示）由系统直接管理，eNest 无法查询当前开关；请在设置里确认 eNest 的通知已打开。']
            : [])
        ])
    ].join('\n')
    const options: Electron.MessageBoxOptions = {
      type: 'info',
      title: upcoming ? '即将请求系统权限' : '需要系统权限',
      message: `「${name}」需要「${descriptor.name}」权限`,
      detail,
      buttons: [upcoming ? '继续' : canOpenSettings ? '打开系统设置' : '知道了', ...(upcoming || canOpenSettings ? ['暂不'] : [])],
      defaultId: 0,
      cancelId: upcoming || canOpenSettings ? 1 : 0,
      signal,
      noLink: true
    }
    const result = await trackNativeInteraction(win.isVisible() && !win.isMinimized()
      ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options))
    if (signal?.aborted || result.response !== 0) return false
    if (upcoming) return true
    if (canOpenSettings) {
      await openSettings(kind)
      if (kind === 'screen') showScreenPermissionGuide()
    }
    return true
  } finally {
    releaseWindow()
    releaseQuick()
  }
}

/** 说明框打开系统设置后，最多等这么久看用户是否完成了授权。 */
const GRANT_WAIT_MS = 45_000
const GRANT_POLL_MS = 1_500

async function waitForGrant(kind: SystemPermissionKind, signal?: AbortSignal): Promise<SystemPermissionStatus> {
  const deadline = Date.now() + GRANT_WAIT_MS
  while (Date.now() < deadline) {
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, GRANT_POLL_MS)
      // 轮询不该拖住应用退出。
      timer.unref?.()
    })
    if (signal?.aborted) return 'denied'
    const status = await checkSystemPermission(kind)
    if (status === 'granted' || status === 'not-applicable') return status
  }
  return checkSystemPermission(kind)
}

function pendingPromptReason(kind: SystemPermissionKind): string {
  const descriptor = DESCRIPTORS[kind]
  if (kind === 'screen') {
    return `已发起系统屏幕录制授权请求，请按系统提示完成授权后重试；如果系统设置列表里没有 eNest，把窗口下方的 eNest 卡片拖进「${descriptor.settingsName}」列表后再打开开关。`
  }
  return `已向系统请求${descriptor.name}权限，请按系统提示完成授权，或到${descriptor.settingsLabel}为 eNest 打开授权；完成后重试。`
}

/**
 * 主机在执行系统敏感操作前调用：已授权直接放行；缺权限时按交互资格处理。
 * 屏幕采集不能在用户切去系统设置后自动恢复；后台与 MCP 调用只拒绝并给出原因，不弹任何窗口。
 */
export async function assertSystemPermission(
  pluginId: string,
  kind: SystemPermissionKind,
  summary: string,
  signal?: AbortSignal,
  parent?: Electron.BrowserWindow
): Promise<void> {
  const status = await checkSystemPermission(kind)
  signal?.throwIfAborted()
  const blocked = blockingReason(kind, status)
  if (!blocked) {
    if (status === 'granted') promptClosedAt.delete(kind)
    return
  }
  if (isNonInteractive(pluginId)) {
    if (status === 'not-determined') {
      throw interactionError('interaction-required', `「${DESCRIPTORS[kind].name}」权限还需要你在插件里亲手操作一次，系统才会弹出授权框`)
    }
    throw interactionError('permission-denied', blocked)
  }
  if (status === 'restricted') throw interactionError('permission-denied', blocked)
  if (!beginPrompt(kind)) throw interactionError('permission-denied', blocked)
  const upcoming = kind === 'screen' && status === 'not-determined' && !screenPromptAttempted
  let granted = false
  try {
    const confirmed = await presentGuide(pluginId, kind, summary, upcoming ? 'upcoming' : 'settings', signal, parent)
    signal?.throwIfAborted()
    if (!confirmed) throw interactionError('permission-denied', blocked)
    if (upcoming) return
    if (kind !== 'screen') {
      const current = await waitForGrant(kind, signal)
      signal?.throwIfAborted()
      granted = current === 'granted' || current === 'not-applicable'
      if (granted) {
        logInfo('permission', `${pluginId}: ${kind} 授权完成，继续原操作`)
        return
      }
    }
  } finally {
    endPrompt(kind, granted || !!signal?.aborted)
  }
  throw interactionError('permission-denied', `已打开${DESCRIPTORS[kind].settingsLabel}，完成授权后请重试；部分系统需要重启 eNest 才会生效。`)
}

/** 每次都重查真实授权，重复请求只返回当前状态和操作路径，不叠加询问。 */
export async function requestSystemPermission(
  pluginId: string,
  kind: SystemPermissionKind,
  summary: string
): Promise<SystemPermissionSnapshot> {
  if (kind === 'notification') {
    if (isNonInteractive(pluginId)) {
      throw interactionError('interaction-required', `「${DESCRIPTORS.notification.name}」权限需要你在插件里亲手操作，宿主才能打开系统设置`)
    }
    if (!hasSettingsTarget(kind)) return { kind, status: 'unknown' }
    if (!beginPrompt(kind)) return { kind, status: 'unknown', reason: `请在${DESCRIPTORS.notification.settingsLabel}中检查通知权限。` }
    try { await presentGuide(pluginId, kind, summary, 'settings') }
    finally { endPrompt(kind, false) }
    return { kind, status: 'unknown' }
  }
  const status = await checkSystemPermission(kind)
  const blocked = blockingReason(kind, status)
  if (!blocked) {
    if (status === 'granted') promptClosedAt.delete(kind)
    return { kind, status }
  }
  if (isNonInteractive(pluginId)) throw interactionError('permission-denied', blocked)
  // 被设备策略锁定时用户自己改不了，弹说明框只会让人白点一次按钮。
  if (status === 'restricted') throw interactionError('permission-denied', blocked)
  if (!beginPrompt(kind)) return { kind, status, reason: blocked }
  let granted = false
  try {
    const result = await requestMissingPermission(pluginId, kind, summary, status, blocked)
    granted = result.status === 'granted' || result.status === 'not-applicable'
    return result
  } finally {
    endPrompt(kind, granted)
  }
}

async function requestMissingPermission(
  pluginId: string, kind: SystemPermissionKind, summary: string, status: SystemPermissionStatus, blocked: string
): Promise<SystemPermissionSnapshot> {
  if (status === 'not-determined') {
    const canPrompt = PLATFORM === 'darwin' && (
      kind === 'accessibility' ||
      kind === 'microphone' ||
      kind === 'camera' ||
      (kind === 'screen' && !screenPromptAttempted)
    )
    if (canPrompt) {
      if (kind === 'screen') {
        // 先说明接下来会弹系统授权框，用户确认后再触发唯一一次系统询问。
        const confirmed = await presentGuide(pluginId, kind, summary, 'upcoming')
        if (!confirmed) return { kind, status, reason: blocked }
      }
      const consent = await requestNativeConsent(kind)
      status = consent.status
      blocked = blockingReason(kind, status) ?? blocked
      if (status === 'granted' || status === 'not-applicable') return { kind, status }
      // 系统询问窗口仍在屏幕上时不再叠宿主说明框；等用户操作后再点一次，状态已变为已拒绝并进入设置引导。
      if (consent.prompted) {
        return { kind, status, reason: status === 'not-determined' ? pendingPromptReason(kind) : blocked }
      }
    }
  }
  const guideStatus = status
  const guideBlocked = blockingReason(kind, guideStatus) ?? blocked
  const wantsSettings = await presentGuide(pluginId, kind, summary)
  if (!wantsSettings) return { kind, status: guideStatus, reason: guideBlocked }
  const granted = await waitForGrant(kind)
  if (granted === 'granted' || granted === 'not-applicable') return { kind, status: granted }
  return {
    kind,
    status: granted,
    reason: `已打开${DESCRIPTORS[kind].settingsLabel}，完成授权后请重试；部分系统需要重启 eNest 才会生效。`
  }
}

/** 查询接口：只读，不弹框，供插件在界面上显示「去授权」入口。 */
export async function systemPermissionSnapshot(kind: SystemPermissionKind): Promise<SystemPermissionSnapshot> {
  const status = await checkSystemPermission(kind)
  const reason = blockingReason(kind, status)
  return reason ? { kind, status, reason } : { kind, status }
}
