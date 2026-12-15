/** 系统剪贴板辅助程序 */
import { app, ClipboardItem, clipboard, systemPreferences } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { ClipboardCapabilities } from '@shared/types/plugin-tools'
import type { ClipboardNativeSnapshot } from '@shared/types/pluginBackground'
import { parseFileUris, formatFileUris } from '@main/clipboard/clipboardFormats'
import { getAppPaths } from '@main/paths/pathsService'
import { logInfo, logWarn } from '@main/logs/logService'

let helper: ChildProcessWithoutNullStreams | null = null, sequence = 0, failedUntil = 0
const pending = new Map<number, { child: ChildProcessWithoutNullStreams; resolve(value: unknown): void; reject(error: Error): void; timer: NodeJS.Timeout }>()
let target: { token: string; name: string; capturedAt: number } | null = null
let captureRevision = 0
let permissionRequest: Promise<NativeClipboardCapabilities> | null = null
let changeCountRetryAt = 0
/** 本进程是否已经调用过带 prompt 的辅助功能 API；系统每个签名只弹一次询问。 */
let accessibilityPromptRequested = false
/**
 * 辅助功能授权的三态：granted 已授权；notDetermined 从未请求过；denied 已请求过但仍未授权。
 * macOS 上由宿主用官方 systemPreferences.isTrustedAccessibilityClient 查询 eNest.app 自身，
 * 本进程内用是否已经弹过系统询问区分「未询问」和「已请求未授权」；与插件无关，不要按插件权限理解。
 */
export type NativePermissionState = 'granted' | 'notDetermined' | 'denied'
/** 回传能力时附带授权状态，供插件区分「首次请求」与「已拒绝，只能去系统设置」。 */
export type NativeClipboardCapabilities = ClipboardCapabilities & { permissionState?: NativePermissionState }
export function isNativeClipboardBusy(): boolean { return permissionRequest !== null }
export function getNativeClipboardProcessId(): number | undefined {
  return helper?.exitCode === null && helper.signalCode === null ? helper.pid : undefined
}
type RestoreQuick = () => void | Promise<void>
export interface PasteOwner { isCurrent(): boolean; beforePaste(): void | RestoreQuick }
let beforePaste: (() => void | RestoreQuick) | undefined
export function bindBeforePaste(callback: () => void | RestoreQuick): void { beforePaste = callback }
function rejectPending(error: Error, child?: ChildProcessWithoutNullStreams): void {
  for (const request of [...pending.values()]) if (!child || request.child === child) request.reject(error)
}
function connect(): ChildProcessWithoutNullStreams {
  if (helper && !helper.killed) return helper
  if (Date.now() < failedUntil) throw new Error('系统剪贴板辅助程序不可用')
  const dir = app.isPackaged ? join(process.resourcesPath, 'native') : join(app.getAppPath(), '.cache/native/bin')
  const file = join(dir, process.platform === 'win32' ? 'clipboard-helper.ps1' : 'clipboard-helper')
  if (!existsSync(file)) { failedUntil = Date.now() + 30000; throw new Error('系统剪贴板辅助程序未构建') }
  helper = process.platform === 'win32'
    ? spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true, stdio: 'pipe' })
    : spawn(file, [], {
      stdio: 'pipe',
      // 老 helper 的「已请求过」标记仍写在数据根下，供无法使用 Electron 官方接口的兜底路径使用。
      env: { ...process.env, ENEST_PERMISSION_MARKER: join(getAppPaths().data, 'clipboard-permission-requested') }
    })
  const child = helper
  const lines = createInterface({ input: child.stdout })
  lines.on('line', line => {
    if (line.length > 2 * 1024 * 1024) return
    try {
      const message = JSON.parse(line), request = pending.get(message.id)
      if (!request || request.child !== child) return
      pending.delete(message.id); clearTimeout(request.timer)
      if (message.error) request.reject(new Error(String(message.error)))
      else request.resolve(message.result)
    } catch { /* invalid output is not executable */ }
  })
  child.stderr.resume()
  const close = () => {
    if (helper === child) { helper = null; failedUntil = Date.now() + 5000 }
    rejectPending(new Error('系统剪贴板辅助程序已退出'), child); lines.close()
  }
  child.on('error', close); child.on('exit', close)
  return child
}
async function request<T>(command: string, values: Record<string, unknown> = {}, timeout = 3000, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  const child = connect(), id = ++sequence
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const finish = (error?: Error, value?: unknown) => {
      if (settled) return
      settled = true; pending.delete(id); clearTimeout(timer); signal?.removeEventListener('abort', cancel)
      if (error) reject(error); else resolve(value as T)
    }
    const cancel = () => { child.kill(); finish(new Error('插件操作已取消')) }
    const timer = setTimeout(() => { child.kill(); finish(new Error('系统接口响应超时')) }, timeout)
    pending.set(id, { child, resolve: value => finish(undefined, value), reject: error => finish(error), timer })
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) { cancel(); return }
    child.stdin.write(JSON.stringify({ id, command, ...values }) + '\n', error => { if (error) finish(error) })
  })
}
/**
 * eNest.app 自己是否已获辅助功能授权。
 *
 * 系统设置「辅助功能」里那一项是 eNest.app（`com.github.eNest.shell`），用户勾的也是它。
 * Electron 这个接口问的正是 eNest.app 自身，与用户在设置里看到的那一项完全对应；
 * 原生 helper 是子进程，授权归属要靠 TCC 的「责任进程」推断，不如直接问宿主可靠。
 */
function hostTrusted(): boolean | undefined {
  if (process.platform !== 'darwin') return false
  try {
    const trusted = systemPreferences.isTrustedAccessibilityClient(false)
    // ad-hoc 签名的程序在系统授权表里按「程序指纹」逐条匹配，指纹一变授权就失效。
    // 这条日志把宿主自己的结论和身份一起记下来，排查时不必再从命令行跑子进程
    // （子进程的授权归属随父进程变，测出来的结果不可信）。
    logInfo('permission', `accessibility self-check trusted=${trusted} bundle=${app.getAppPath()} exe=${process.execPath}`)
    return trusted
  } catch (error) {
    logWarn('permission', `accessibility self-check failed: ${(error as Error).message}`)
    return undefined
  }
}

/** macOS 宿主自身的辅助功能结论；官方 API 不可用时返回 undefined 交给 helper 兜底。 */
function hostAccessibilityState(trusted: boolean | undefined): NativePermissionState | undefined {
  if (process.platform !== 'darwin' || trusted === undefined) return undefined
  if (trusted) return 'granted'
  return accessibilityPromptRequested ? 'denied' : 'notDetermined'
}

export async function nativeCapabilities(): Promise<NativeClipboardCapabilities> {
  if (permissionRequest) return permissionRequest
  const trusted = hostTrusted()
  // 宿主自己的授权结论一并交给 helper：它认不出 eNest.app 的授权，
  // 只看它会一律报「未授权」，界面就永远显示「开启权限」。
  try {
    const value = await request<NativeClipboardCapabilities>('capabilities', { hostTrusted: trusted === true })
    const hostState = hostAccessibilityState(trusted)
    if (hostState) {
      // macOS 上宿主查询的是 eNest.app 自身，优先级高于原生 helper 的推断。
      return { ...value, paste: hostState === 'granted', permissionRequired: hostState !== 'granted', permissionState: hostState }
    }
    if (!value.paste && trusted === true) return { ...value, paste: true, permissionRequired: false, permissionState: 'granted' }
    return value
  } catch (error) {
    // helper 不可用时按宿主自己的结论回报；宿主也没授权就报「需要授权 + 未请求」。
    const hostState = hostAccessibilityState(trusted)
    if (hostState) {
      return {
        files: false,
        sourceApp: false,
        paste: hostState === 'granted',
        permissionRequired: hostState !== 'granted',
        permissionState: hostState,
        reason: (error as Error).message
      }
    }
    const trustedFallback = trusted === true
    return {
      files: process.platform === 'linux',
      sourceApp: false,
      paste: trustedFallback,
      permissionRequired: process.platform === 'darwin' && !trustedFallback,
      permissionState: process.platform === 'darwin' ? (trustedFallback ? 'granted' : 'notDetermined') : undefined,
      reason: (error as Error).message
    }
  }
}

/**
 * 纯查询辅助功能授权状态，只读、不触发系统提示、不打开设置。
 * 后台与 MCP 调用只允许用这里；需要用户去授权时由 systemPermissionService 决定怎么引导。
 */
export async function nativePermissionState(): Promise<NativePermissionState> {
  // macOS 直接问官方接口；宿主已授权/已请求过的结论不依赖 helper 的标记文件。
  const trusted = hostTrusted()
  const hostState = hostAccessibilityState(trusted)
  if (hostState) return hostState
  try {
    const value = await request<string>('permissionState', {}, 1500)
    return value === 'granted' || value === 'denied' ? value : 'notDetermined'
  } catch {
    // 辅助程序不可用时无法判断授权状态。
    //
    // 这里必须报 notDetermined，不能报 granted：报 granted 会让系统权限层以为
    // 「已经授权」，于是跳过整个授权申请流程——用户点「开启权限」什么都不发生，
    // 系统设置里也始终不出现 eNest 这一项。真到回贴那一刻才失败，而那时已经没有
    // 机会把用户引到系统设置了。报 notDetermined 则照常走申请流程，
    // 该弹的提示会弹、该写的授权记录会写。
    return 'notDetermined'
  }
}
/**
 * 请求回贴授权。macOS 的辅助功能提示每个代码签名只弹一次：
 * - 已授权：直接回传；
 * - 未授权：由 eNest.app 自己发起系统提示（`isTrustedAccessibilityClient(true)`）。
 *   这样被加入「辅助功能」列表、用户之后勾选生效的，都是 eNest.app 这一项，
 *   与用户在系统设置里看到的名字一致。
 * 跳系统设置与说明框由 systemPermissionService 统一负责，这里不重复打开，
 * 否则会和说明框各开一次设置页。调用方已校验用户手势；后台调用不会走到这里。
 */
export function requestNativePermission(): Promise<NativeClipboardCapabilities> {
  if (!permissionRequest) permissionRequest = (async () => {
    if (process.platform === 'darwin') {
      try {
        if (systemPreferences.isTrustedAccessibilityClient(false)) {
          return { files: true, sourceApp: false, paste: true, permissionRequired: false, permissionState: 'granted' as const }
        }
        // 带 prompt 的这一下同时做两件事：把 eNest 写进「辅助功能」列表，
        // 并在首次调用时弹一次系统提示。少了它，后面跳系统设置里根本找不到 eNest，
        // 用户只能看到一堆别的应用，无处可勾。每个进程只调用一次，之后改走系统设置。
        if (!accessibilityPromptRequested) {
          accessibilityPromptRequested = true
          logInfo('permission', 'accessibility: issuing one-time system prompt')
          if (systemPreferences.isTrustedAccessibilityClient(true)) {
            return { files: true, sourceApp: false, paste: true, permissionRequired: false, permissionState: 'granted' as const }
          }
        }
        // 提示已弹出（或此前拒绝过、系统不再弹），此刻仍未授权。
        return { files: true, sourceApp: false, paste: false, permissionRequired: true, permissionState: 'denied' as const }
      } catch { /* 老系统没有该接口，退回 helper */ }
    }
    try {
      return await request<NativeClipboardCapabilities>('requestPermission', {}, 15000)
    } catch {
      return { files: false, sourceApp: false, paste: false, permissionRequired: true, permissionState: 'notDetermined' as const }
    }
  })().finally(() => { permissionRequest = null })
  return permissionRequest
}
export async function capturePasteTarget(): Promise<void> {
  const revision = ++captureRevision
  target = null
  if (permissionRequest) return
  // hostTrusted 必须带上：原生 helper 是独立签名的单独程序，系统「辅助功能」里
  // 授权的对象是 eNest.app，它自己查永远是未授权，会把抓取目标这一步直接放弃。
  try {
    const value = await request<{ token: string; name: string } | null>('target', { hostTrusted: hostTrusted() === true }, 900)
    if (revision === captureRevision && value?.token && !/^(enest|electron)$/i.test(value.name)) target = { ...value, capturedAt: Date.now() }
  } catch { /* copying remains available */ }
}
export async function pasteToOriginal(signal?: AbortSignal, owner?: PasteOwner): Promise<{ pasted: boolean; reason?: string }> {
  signal?.throwIfAborted()
  if (owner && !owner.isCurrent()) return { pasted: false, reason: '插件入口已变化，已取消回贴' }
  const captured = target
  if (!captured || Date.now() - captured.capturedAt > 30 * 60000) return { pasted: false, reason: '未找到呼出前的应用，请手动粘贴' }
  const capability = await nativeCapabilities()
  // 回贴被拒时把缺什么、怎么改说清楚：辅助功能未授权只能去系统设置勾选并重启。
  if (!capability.paste) return {
    pasted: false,
    reason: capability.reason || (capability.permissionRequired
      ? capability.permissionState === 'denied'
        ? '需要在系统设置 → 隐私与安全性中打开 eNest 的辅助功能授权（macOS 27 起页面显示为「设备控制和数据访问」），授权后如未生效请重启 eNest'
        : '需要在系统设置中允许辅助功能'
      : '当前桌面不支持安全回贴')
  }
  signal?.throwIfAborted()
  if (owner && !owner.isCurrent()) return { pasted: false, reason: '插件入口已变化，已取消回贴' }
  if (target !== captured) return { pasted: false, reason: '回贴目标已变化，请手动粘贴' }
  const token = captured.token, restore = owner ? owner.beforePaste() : beforePaste?.()
  signal?.throwIfAborted()
  if (owner && !owner.isCurrent()) return { pasted: false, reason: '插件入口已变化，已取消回贴' }
  let result: { pasted: boolean; reason?: string }
  try { result = await request('paste', { target: token, hostTrusted: hostTrusted() === true }, 3000, signal) }
  catch (error) { result = { pasted: false, reason: (error as Error).message } }
  if (!signal?.aborted && (!owner || owner.isCurrent()) && !result.pasted && restore) await Promise.resolve(restore()).catch(() => {})
  return result
}
export async function nativeClipboardSource(): Promise<NonNullable<ClipboardNativeSnapshot['sourceApp']> | null> {
  if (permissionRequest) return null
  try { return await request('source') } catch { return null }
}
export async function readNativeClipboardChangeCount(): Promise<number | null> {
  if (permissionRequest || (process.platform !== 'darwin' && process.platform !== 'win32') || Date.now() < changeCountRetryAt) return null
  const count = await request<unknown>('changeCount').catch(() => null)
  if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) return count
  changeCountRetryAt = Date.now() + 5000
  return null
}
export async function readNativeFiles(): Promise<string[]> {
  if (permissionRequest) return []
  if (process.platform !== 'linux') return request<string[]>('readFiles')
  try {
    for (const item of await clipboard.read()) {
      for (const type of item.types) if (type === 'text/uri-list' || type === 'x-special/gnome-copied-files') {
        const value = await item.getType(type)
        if (value instanceof Blob) return parseFileUris(await value.text())
      }
    }
  } catch { /* desktop clipboard access is capability-dependent */ }
  try { return await request<string[]>('readFiles') } catch { return [] }
}
export async function writeNativeFiles(paths: string[], signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  if (!paths.length) throw new Error('没有可复制的文件')
  if (permissionRequest) await permissionRequest
  signal?.throwIfAborted()
  if (process.platform !== 'linux') { if (!(await request<boolean>('writeFiles', { paths }, 3000, signal))) throw new Error('系统拒绝复制文件'); return }
  const content = formatFileUris(paths)
  try { await clipboard.write([new ClipboardItem({ 'text/uri-list': new Blob([content], { type: 'text/uri-list' }) })]) }
  catch { signal?.throwIfAborted(); if (!(await request<boolean>('writeFiles', { paths }, 3000, signal))) throw new Error('系统拒绝复制文件') }
}
export function disposeNativeClipboard(): void { captureRevision++; helper?.kill(); helper = null; target = null; rejectPending(new Error('应用正在退出')) }
