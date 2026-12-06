/** 处理插件授权与外链入口；异步提示返回时仍须核对发起调用的运行时。 */
import { handleShellIpc } from '@main/ipc/ipcSecurity'
import { PLUGIN_PERMISSIONS } from '@shared/types/plugin/permissions'
import { isBuiltinCapability } from '@shared/pluginPermissionPolicy'
import { refreshPluginBackgrounds, stopPluginBackground } from '@main/plugin/pluginBackgroundRuntime'
import { reconcileService } from '@main/plugin/pluginServiceRuntime'
import { shell } from 'electron'
import { EXTERNAL_URL_PROTOCOLS } from '@shared/shell/application'
import type { PermissionGrantSetPayload, PermissionResponsePayload } from '@shared/types/ipc/permissions'
import { IpcChannels } from '@shared/types/ipc'
import type { PluginManifest } from '@shared/types/plugin/manifest'
import type { PluginPermission } from '@shared/types/plugin/permissions'
import { assertPermission } from '@main/plugin/PluginPermissions'
import { pluginHost } from '@main/plugin/PluginHost'
import { getRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { normalizeGrant, permissionService } from '@main/plugin/PermissionService'
import { checkScreenCapture, openScreenCaptureSettings } from '@main/plugin/OsPermissionChecks'
import { settingsStore } from '@main/settings/SettingsStore'
import { getShellWebContents } from '@main/window/createShellWindow'
import { revokeAuxiliaryCapture, revokeAuxiliaryTopmost } from '@main/window/pluginAuxiliaryWindows'
import { assertInteractive, getHostInteractionSignal, interactionError, isNonInteractive } from '@main/plugin/pluginInteractionPolicy'

function externalProtocolAllowed(rawUrl: string): boolean {
  try {
    return EXTERNAL_URL_PROTOCOLS.has(new URL(rawUrl).protocol)
  } catch {
    return false
  }
}

export async function openExternalWithPermission(
  pluginId: string,
  manifest: PluginManifest,
  rawUrl: string
): Promise<void> {
  const url = String(rawUrl ?? '')
  if (!externalProtocolAllowed(url)) {
    throw new Error('only http(s)/mailto/tel urls allowed')
  }
  assertPermission(manifest, 'shell.openExternal')
  assertInteractive(pluginId)
  await shell.openExternal(url)
}

/**
 * 基础能力免授权；敏感能力在声明校验后检查运行时 grant：
 * deny → false；allow → true；ask → 弹窗等待用户决策。
 */
export async function ensureRuntimeGrant(
  pluginId: string,
  perm: PluginPermission,
  summary: string
): Promise<boolean> {
  if (isBuiltinCapability(perm)) return true
  const grant = settingsStore.getPermissionGrant(pluginId, perm)
  if (grant === 'allow') return true
  if (grant === 'deny') {
    if (isNonInteractive(pluginId)) throw interactionError('permission-denied', `permission denied: ${perm}`)
    return false
  }
  const osHint =
    perm === 'screen.capture' || perm === 'screen.record'
      ? checkScreenCapture().hint
      : undefined
  const scope = getRuntimeScope(pluginId)
  return permissionService.request(pluginId, perm, summary, osHint, scope ? getHostInteractionSignal(scope) : undefined)
}

export function registerPluginPermissionHandlers(): void {
  // —— 运行时权限：壳渲染层专用通道（sender 必须是壳窗口 webContents）——

  /** 保留旧 IPC 兼容；渲染层响应始终拒绝，只有原生授权窗口能作出决策。 */
  handleShellIpc(
    IpcChannels.PermissionResponse,
    (event, payload: PermissionResponsePayload): { ok: boolean; error?: string } => {
      if (event.sender !== getShellWebContents()) {
        return { ok: false, error: 'unauthorized sender' }
      }
      const requestId = String(payload?.requestId ?? '')
      const decision = payload?.decision
      if (
        (decision !== 'once' && decision !== 'always' && decision !== 'deny') ||
        !permissionService.resolveRequest(requestId, decision)
      ) {
        return { ok: false, error: 'invalid permission response' }
      }
      return { ok: true }
    }
  )

  /** 读插件授权表（设置页权限管理块初始值） */
  handleShellIpc(
    IpcChannels.PermissionGrantsGet,
    (event, pluginId: string): { ok: boolean; data?: unknown; error?: string } => {
      if (event.sender !== getShellWebContents()) {
        return { ok: false, error: 'unauthorized sender' }
      }
      const id = String(pluginId ?? '')
      if (!id) return { ok: false, error: 'plugin id required' }
      return { ok: true, data: settingsStore.getPermissionGrants(id) }
    }
  )

  /** 写单项授权（三态分段切换） */
  handleShellIpc(
    IpcChannels.PermissionGrantsSet,
    async (
      event,
      payload: PermissionGrantSetPayload
    ): Promise<{ ok: boolean; error?: string }> => {
      if (event.sender !== getShellWebContents()) {
        return { ok: false, error: 'unauthorized sender' }
      }
      const id = String(payload?.pluginId ?? '')
      if (!id) return { ok: false, error: 'plugin id required' }
      if (!PLUGIN_PERMISSIONS.includes(payload.permission)) return { ok: false, error: 'invalid permission' }
      if (isBuiltinCapability(payload.permission)) return { ok: false, error: 'built-in capabilities do not require user consent' }
      await settingsStore.setPermissionGrant(
        id,
        payload.permission,
        normalizeGrant(payload.grant)
      )
      if (normalizeGrant(payload.grant) !== 'allow') {
        stopPluginBackground(id, 'permission revoked')
        if (payload.permission === 'screen.record') revokeAuxiliaryCapture(id)
        if (payload.permission === 'pin.create') { revokeAuxiliaryTopmost(id); pluginHost.revokeFloatTopmost(id) }
      }
      refreshPluginBackgrounds()
      if (normalizeGrant(payload.grant) !== 'allow') {
        permissionService.cancelFor(id)
        getRuntimeScope(id)?.markClosing()
        await pluginHost.closePlugin(id, 'tab-close')
      }
      // 常驻服务只依赖持久授权：权限被收回即停止；改为「允许」后已开启的服务重新满足条件即拉起。
      void reconcileService(id)
      return { ok: true }
    }
  )

  /** 打开 macOS 屏幕录制系统设置（权限弹窗引导；只读安全） */
  handleShellIpc(IpcChannels.OsOpenScreenSettings, (event): { ok: boolean } => {
    if (event.sender !== getShellWebContents()) {
      return { ok: false }
    }
    openScreenCaptureSettings()
    return { ok: true }
  })
}
