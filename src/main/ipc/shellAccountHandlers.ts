/** 注册壳账号及插件快照同步操作；兼容旧 GitHub 登录入口，令牌不随账号状态返回。 */
import { getAccountState, loginAccount, cancelAccountLogin, logoutAccount } from '@main/auth/accountAuthService'
import { cancelGithubSync, connectGithubRepository, disconnectGithubRepository, discoverGithubRepositories, githubSyncState, resolveGithubInstallPrompt, setGithubAutoRestore, syncGithubPlugins } from '@main/auth/githubSyncService'
import { handleShellIpc } from '@main/ipc/ipcSecurity'
import { IpcChannels } from '@shared/types/ipc'
import { startGithubLogin, copyGithubDeviceCode, cancelGithubLogin, logoutGithub, getProfileUser, hasGithubToken, isLoginPolling } from '@main/auth/githubAuthService'

export function registerShellAccountHandlers(): void {
  // Provider-based account bridge; legacy GitHub endpoints remain compatible.
  handleShellIpc(IpcChannels.ShellAccountState, () => getAccountState())
  handleShellIpc(IpcChannels.ShellGithubCopyCode, () => copyGithubDeviceCode())
  handleShellIpc(IpcChannels.ShellGithubSyncState, (_event, id) => githubSyncState(id))
  handleShellIpc(IpcChannels.ShellGithubSyncDiscover, (_event, id) => discoverGithubRepositories(id))
  handleShellIpc(IpcChannels.ShellGithubSyncConnect, (_event, id, name) => connectGithubRepository(id, name))
  handleShellIpc(IpcChannels.ShellGithubSyncDisconnect, (_event, id, repo) => disconnectGithubRepository(id, repo))
  handleShellIpc(IpcChannels.ShellGithubSyncTransfer, (_event, request) => syncGithubPlugins(request))
  handleShellIpc(IpcChannels.ShellGithubSyncCancel, (_event, id, repo) => cancelGithubSync(id, repo))
  handleShellIpc(IpcChannels.ShellGithubSyncAutomatic, (_event, id, repo, enabled) => setGithubAutoRestore(id, repo, enabled))
  // 恢复过程中主进程挂起等这个回复；没有待答请求时返回 false，界面可据此忽略。
  handleShellIpc(IpcChannels.ShellGithubSyncInstallPrompt, (_event, pluginId, install) => resolveGithubInstallPrompt(pluginId, install))
  handleShellIpc(IpcChannels.ShellAccountLogin, (_event, providerId: unknown) => loginAccount(providerId))
  handleShellIpc(IpcChannels.ShellAccountCancel, (_event, providerId: unknown) => cancelAccountLogin(providerId))
  handleShellIpc(IpcChannels.ShellAccountLogout, (_event, providerId: unknown) => logoutAccount(providerId))

  // —— GitHub 个人资料 ——

  handleShellIpc(
    IpcChannels.ShellGithubLogin,
    async () => {
      try {
        const session = await startGithubLogin()
        return { ok: true, data: session }
      } catch (err) {
        return { ok: false, error: (err as Error).message }
      }
    }
  )
  handleShellIpc(IpcChannels.ShellGithubCancelLogin, () => {
    cancelGithubLogin()
    return { ok: true }
  })
  handleShellIpc(IpcChannels.ShellGetProfile, async () => {
    const hasToken = await hasGithubToken()
    return { user: getProfileUser(), hasToken, polling: isLoginPolling() }
  })
  handleShellIpc(IpcChannels.ShellGithubLogout, () => {
    logoutGithub()
    return { ok: true }
  })
}
