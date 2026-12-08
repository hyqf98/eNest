import type { NativeShellApi } from '@shared/types/shellApi'
import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { GithubLoginSessionPayload, GithubProfileState } from '@shared/types/ipc/account'

/** 可信壳可查看登录和同步进度；凭据保留在宿主，桥只传账号 ID、请求和状态。 */
export const accountsBridge = {
  getAccountState: () => ipcRenderer.invoke(IpcChannels.ShellAccountState),
  copyGithubDeviceCode: () => ipcRenderer.invoke(IpcChannels.ShellGithubCopyCode),
  getGithubSyncState: id => ipcRenderer.invoke(IpcChannels.ShellGithubSyncState, id),
  discoverGithubRepositories: id => ipcRenderer.invoke(IpcChannels.ShellGithubSyncDiscover, id),
  connectGithubRepository: (id, name) => ipcRenderer.invoke(IpcChannels.ShellGithubSyncConnect, id, name),
  disconnectGithubRepository: (id, repo) => ipcRenderer.invoke(IpcChannels.ShellGithubSyncDisconnect, id, repo),
  syncGithubPlugins: input => ipcRenderer.invoke(IpcChannels.ShellGithubSyncTransfer, input),
  cancelGithubSync: (id, repo) => ipcRenderer.invoke(IpcChannels.ShellGithubSyncCancel, id, repo),
  setGithubAutoRestore: (id, repo, enabled) => ipcRenderer.invoke(IpcChannels.ShellGithubSyncAutomatic, id, repo, enabled),
  respondGithubInstallPrompt: (pluginId, install) => ipcRenderer.invoke(IpcChannels.ShellGithubSyncInstallPrompt, pluginId, install),
  loginAccount: (providerId) => ipcRenderer.invoke(IpcChannels.ShellAccountLogin, providerId),
  cancelAccountLogin: (providerId) => ipcRenderer.invoke(IpcChannels.ShellAccountCancel, providerId),
  logoutAccount: (providerId) => ipcRenderer.invoke(IpcChannels.ShellAccountLogout, providerId),
  githubLogin: () =>
    ipcRenderer.invoke(IpcChannels.ShellGithubLogin) as Promise<{
      ok: true
      data: GithubLoginSessionPayload
    } | { ok: false; error: string }>,
  githubCancelLogin: () =>
    ipcRenderer.invoke(IpcChannels.ShellGithubCancelLogin) as Promise<{ ok: boolean }>,
  getGithubProfile: () =>
    ipcRenderer.invoke(IpcChannels.ShellGetProfile) as Promise<GithubProfileState>,
  githubLogout: () =>
    ipcRenderer.invoke(IpcChannels.ShellGithubLogout) as Promise<{ ok: boolean }>
} satisfies Pick<NativeShellApi, 
  | 'getAccountState'
  | 'copyGithubDeviceCode'
  | 'getGithubSyncState'
  | 'discoverGithubRepositories'
  | 'connectGithubRepository'
  | 'disconnectGithubRepository'
  | 'syncGithubPlugins'
  | 'cancelGithubSync'
  | 'setGithubAutoRestore'
  | 'respondGithubInstallPrompt'
  | 'loginAccount'
  | 'cancelAccountLogin'
  | 'logoutAccount'
  | 'githubLogin'
  | 'githubCancelLogin'
  | 'getGithubProfile'
  | 'githubLogout'
>
