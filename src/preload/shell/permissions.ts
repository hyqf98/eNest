import { expectOk, unwrapOk } from '@preload/bridges/result'
import type { NativeShellApi } from '@shared/types/shellApi'
import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { PluginPermission, PluginPermissionGrant } from '@shared/types/plugin/permissions'

export const permissionsBridge = {
  respondPermissionRequest: async (
    requestId: string,
    decision: 'once' | 'always' | 'deny'
  ) => {
    await expectOk(
      ipcRenderer.invoke(IpcChannels.PermissionResponse, { requestId, decision })
    )
  },
  getPluginPermissionGrants: (pluginId: string) =>
    unwrapOk<Partial<Record<PluginPermission, PluginPermissionGrant>>>(
      ipcRenderer.invoke(IpcChannels.PermissionGrantsGet, pluginId)
    ),
  setPluginPermissionGrant: async (
    pluginId: string,
    permission: PluginPermission,
    grant: PluginPermissionGrant
  ) => {
    await expectOk(
      ipcRenderer.invoke(IpcChannels.PermissionGrantsSet, {
        pluginId,
        permission,
        grant
      })
    )
  },
  openScreenCaptureSettings: async () => {
    await expectOk(ipcRenderer.invoke(IpcChannels.OsOpenScreenSettings))
  }
} satisfies Pick<NativeShellApi, 'respondPermissionRequest' | 'getPluginPermissionGrants' | 'setPluginPermissionGrant' | 'openScreenCaptureSettings'>
