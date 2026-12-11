/**
 * systemPermissionService — 统一的系统权限层
 * 职责：插件不需要自己判断操作系统是否已授权。宿主在执行需要系统权限的操作前查询状态，
 *       缺权限时由这里弹出说明框（不是授权框：eNest 只解释缺什么、去哪开），用户选择后打开系统设置，
 *       授权成功后原来的调用继续。插件页面也可以通过 `permission.status` / `permission.request` 主动查询。
 *
 * 支持的权限：屏幕录制、辅助功能、麦克风、摄像头、通知。
 * 平台差异（按 Electron 45 自带类型标注）：
 *  - darwin：屏幕/麦克风/摄像头可查询状态，辅助功能走剪贴板原生辅助程序，通知无可靠查询接口。
 *  - win32：麦克风/摄像头可查询，屏幕录制与辅助功能不需要系统授权，通知无查询接口。
 *  - linux：无状态查询接口；Wayland 下屏幕录制的选择器由实际采集触发，其余视为不需要。
 * 查不到状态的平台一律视为放行，绝不因为查不到就拦截用户操作。
 */
import { dialog, shell, systemPreferences } from 'electron'
import { getMainWindow } from '@main/window/createShellWindow'
import { acquireQuickInteraction } from '@main/window/createQuickWindow'
import { pluginHost } from '@main/plugin/PluginHost'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { isNonInteractive, interactionError, trackNativeInteraction } from '@main/plugin/pluginInteractionPolicy'
import { nativePermissionState, requestNativePermission } from '@main/clipboard/nativeClipboard'
import { logInfo } from '@main/logs/logService'
import type { SystemPermissionKind, SystemPermissionSnapshot, SystemPermissionStatus } from '@shared/types/plugin/permission'

interface KindDescriptor {
  name: string
  /** 系统设置里对应的位置，用于说明框正文和打开按钮 */
  settingsLabel: string
  settingsUrl: { darwin?: string; win32?: string }
  /** 该权限为什么会让插件功能失败 */
  effect: string
}

const DESCRIPTORS: Readonly<Record<SystemPermissionKind, KindDescriptor>> = {
  screen: {
    name: '屏幕录制',
    settingsLabel: '系统设置 → 隐私与安全性 → 屏幕录制',
    settingsUrl: { darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture' },
    effect: '截图、录屏和屏幕取色都会得到空白画面'
  },
  accessibility: {
    name: '辅助功能',
    settingsLabel: '系统设置 → 隐私与安全性 → 辅助功能',
    settingsUrl: { darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility' },
    effect: '把内容回贴到其他程序会失败'
  },
  microphone: {
    name: '麦克风',
    settingsLabel: '系统设置 → 隐私与安全性 → 麦克风',
    settingsUrl: {
      darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
      win32: 'ms-settings:privacy-microphone'
    },
    effect: '录音和语音相关功能无法取得声音'
  },
  camera: {
    name: '摄像头',
    settingsLabel: '系统设置 → 隐私与安全性 → 摄像头',
    settingsUrl: {
      darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
      win32: 'ms-settings:privacy-webcam'
    },
    effect: '拍照和视频相关功能无法取得画面'
  },
  notification: {
    name: '通知',
    settingsLabel: '系统设置 → 通知 → eNest',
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
    if (process.platform === 'darwin') return mediaStatus('screen')
    // Windows 对屏幕捕获恒放行；Linux 无状态接口，Wayland 由采集时的系统选择器授权。
    return process.platform === 'linux' ? 'unknown' : 'granted'
  }
  if (kind === 'accessibility') {
    if (process.platform !== 'darwin') return 'not-applicable'
    // 辅助功能授权问 eNest.app 自己：系统设置里那一项就是它，用户勾的也是它。
    const state = await nativePermissionState()
    return state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'not-determined'
  }
  if (process.platform === 'darwin' || process.platform === 'win32') return mediaStatus(kind)
  return 'not-applicable'
}

function blockingReason(kind: SystemPermissionKind, status: SystemPermissionStatus): string | undefined {
  if (status === 'granted' || status === 'unknown' || status === 'not-applicable') return undefined
  const descriptor = DESCRIPTORS[kind]
  if (status === 'restricted') {
    return `${descriptor.name}权限被这台设备的系统策略锁定，需要管理员在${descriptor.settingsLabel.replace('系统设置 → ', '')}中解除限制。`
  }
  return `eNest 还没有${descriptor.name}权限，${descriptor.effect}。请到${descriptor.settingsLabel}为 eNest 打开授权。`
}

/** 系统弹窗在 macOS 上每个代码签名只弹一次；已经请求过就直接引导去设置，避免按钮看起来没反应。 */
async function requestNativeConsent(kind: SystemPermissionKind): Promise<SystemPermissionStatus> {
  if (kind === 'microphone' || kind === 'camera') {
    if (process.platform !== 'darwin') return checkSystemPermission(kind)
    try {
      const granted = await systemPreferences.askForMediaAccess(kind)
      return granted ? 'granted' : 'denied'
    } catch {
      return checkSystemPermission(kind)
    }
  }
  if (kind === 'accessibility') {
    if (process.platform !== 'darwin') return 'not-applicable'
    const result = await requestNativePermission()
    const state = result.permissionState
    return state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'not-determined'
  }
  // 屏幕录制的系统提示由实际采集触发，这里只查询；通知没有可请求的接口。
  return checkSystemPermission(kind)
}

/** 同一权限一分钟内只弹一次说明框，避免用户连续点按钮时反复抢焦点。 */
const promptOpenedAt = new Map<SystemPermissionKind, number>()
const PROMPT_THROTTLE_MS = 60_000

/** 当前平台在设置地址表里的键；Linux 没有对应面板，返回 undefined 由调用方静默跳过。 */
function settingsTarget(): 'darwin' | 'win32' | undefined {
  return process.platform === 'darwin' ? 'darwin' : process.platform === 'win32' ? 'win32' : undefined
}

async function openSettings(kind: SystemPermissionKind): Promise<void> {
  const target = settingsTarget()
  if (!target) return
  const url = DESCRIPTORS[kind].settingsUrl[target]
  if (!url) return
  await shell.openExternal(url).catch(() => {
    // 系统设置不可用时保持静默；说明框已经给出了操作路径。
  })
}

/**
 * 弹出说明框，有两种场景：
 * - settings（已拒绝）：解释缺什么、去哪开，按钮「打开系统设置」会跳转。
 * - upcoming（首次使用）：提前说明接下来系统会弹出授权框，不需要跳设置，按钮只有「知道了」。
 */
async function presentGuide(
  pluginId: string,
  kind: SystemPermissionKind,
  summary: string,
  mode: 'settings' | 'upcoming' = 'settings'
): Promise<boolean> {
  const descriptor = DESCRIPTORS[kind]
  const manifest = pluginRegistry.getManifest(pluginId)
  const name = manifest?.name || pluginId
  const win = pluginHost.getContainerWindow(pluginId) || getMainWindow()
  if (!win || win.isDestroyed()) return false
  if (win.isMinimized()) win.restore()
  win.show()
  const releaseWindow = pluginHost.acquireWindowInteraction(pluginId)
  const releaseQuick = acquireQuickInteraction()
  try {
    const upcoming = mode === 'upcoming'
    const detail = [
      `插件：${name}`,
      `用途：${summary || descriptor.effect}`,
      `需要的系统权限：${descriptor.name}`,
      ...(upcoming
        ? ['', '接下来系统会弹出授权框，请选择允许。这个授权由 macOS/Windows 直接管，eNest 不能代替你点「允许」。']
        : [
          `打开位置：${descriptor.settingsLabel}`,
          '',
          '这个授权由 macOS/Windows 直接管，eNest 不能代替你点「允许」。',
          '应用更新后系统可能把 eNest 当成新应用，需要在这里重新打开。'
        ])
    ].join('\n')
    const result = await trackNativeInteraction(dialog.showMessageBox(win, {
      type: 'info',
      title: upcoming ? '即将请求系统权限' : '需要系统权限',
      message: `「${name}」需要「${descriptor.name}」权限`,
      detail,
      buttons: upcoming ? ['知道了'] : ['打开系统设置', '暂不'],
      defaultId: 0,
      cancelId: upcoming ? 0 : 1,
      noLink: true
    }))
    if (upcoming) return true
    if (result.response !== 0) return false
    await openSettings(kind)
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

/**
 * 主机在执行系统敏感操作前调用：已授权直接放行；缺权限时按交互资格处理。
 * 交互调用会弹说明框并等待用户去系统设置授权；后台与 MCP 调用只拒绝并给出原因，绝不弹任何窗口。
 */
export async function assertSystemPermission(
  pluginId: string,
  kind: SystemPermissionKind,
  summary: string,
  signal?: AbortSignal
): Promise<void> {
  const status = await checkSystemPermission(kind)
  const blocked = blockingReason(kind, status)
  if (!blocked) {
    // 首次使用：后台调用不代用户触发任何系统授权。
    if (status === 'not-determined' && isNonInteractive(pluginId)) {
      throw interactionError('interaction-required', `「${DESCRIPTORS[kind].name}」权限还需要你在插件里亲手操作一次，系统才会弹出授权框`)
    }
    // 交互场景首次使用屏幕录制：先说明接下来会弹系统授权框，避免用户看到陌生弹窗以为是别的东西。
    if (status === 'not-determined' && kind === 'screen' && !isNonInteractive(pluginId)) {
      const last = promptOpenedAt.get(kind) ?? 0
      if (Date.now() - last >= PROMPT_THROTTLE_MS) {
        promptOpenedAt.set(kind, Date.now())
        await presentGuide(pluginId, kind, summary, 'upcoming')
        if (signal?.aborted) throw interactionError('permission-denied', `已取消「${DESCRIPTORS[kind].name}」授权`)
      }
    }
    return
  }
  if (isNonInteractive(pluginId)) throw interactionError('permission-denied', blocked)
  if (status === 'restricted') throw interactionError('permission-denied', blocked)
  const last = promptOpenedAt.get(kind) ?? 0
  if (Date.now() - last < PROMPT_THROTTLE_MS) throw interactionError('permission-denied', blocked)
  promptOpenedAt.set(kind, Date.now())
  const wantsSettings = await presentGuide(pluginId, kind, summary)
  if (signal?.aborted) throw interactionError('permission-denied', blocked)
  if (!wantsSettings) throw interactionError('permission-denied', blocked)
  const granted = await waitForGrant(kind, signal)
  if (granted === 'granted' || granted === 'not-applicable') {
    logInfo('permission', `${pluginId}: ${kind} 授权完成，继续原操作`)
    // 屏幕录制在部分 macOS 版本上要重启应用才真正生效，状态可能仍是 denied，按未完成处理。
    if (kind !== 'screen' || (await checkSystemPermission(kind)) === 'granted') return
  }
  throw interactionError('permission-denied', `已打开${DESCRIPTORS[kind].settingsLabel}，完成授权后请重试；部分系统需要重启 eNest 才会生效。`)
}

/**
 * 插件主动请求：先查状态，缺权限时走说明框流程。
 * 这是用户点了插件按钮才发起的，所以不做一分钟节流——节流只用于宿主自己触发的说明框，
 * 否则用户反复点按钮会觉得没反应。
 */
export async function requestSystemPermission(
  pluginId: string,
  kind: SystemPermissionKind,
  summary: string
): Promise<SystemPermissionSnapshot> {
  const status = await checkSystemPermission(kind)
  const blocked = blockingReason(kind, status)
  if (!blocked) return { kind, status }
  if (isNonInteractive(pluginId)) throw interactionError('permission-denied', blocked)
  // 被设备策略锁定时用户自己改不了，弹说明框只会让人白点一次按钮。
  if (status === 'restricted') throw interactionError('permission-denied', blocked)
  if (status === 'not-determined') {
    // 麦克风、摄像头的系统授权窗必须在用户手势里主动请求；屏幕录制交给实际采集。
    const requested = await requestNativeConsent(kind)
    if (requested === 'granted') return { kind, status: 'granted' }
  }
  const wantsSettings = await presentGuide(pluginId, kind, summary)
  if (!wantsSettings) return { kind, status, reason: blocked }
  const granted = await waitForGrant(kind)
  const reason = blockingReason(kind, granted)
  return reason ? { kind, status: granted, reason } : { kind, status: granted }
}

/** 查询接口：只读，不弹框，供插件在界面上显示「去授权」入口。 */
export async function systemPermissionSnapshot(kind: SystemPermissionKind): Promise<SystemPermissionSnapshot> {
  const status = await checkSystemPermission(kind)
  const reason = blockingReason(kind, status)
  return reason ? { kind, status, reason } : { kind, status }
}
