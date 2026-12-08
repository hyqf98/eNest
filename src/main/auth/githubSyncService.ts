/** 按账号记录同步仓库和本地基线；在插件安装锁内传输快照，遇到冲突或运行中的插件不直接覆盖。 */
import { kvStore } from '@main/db/sqliteService'
import { logWarn } from '@main/logs/logService'
import { getAppPaths, getAppPathsGeneration, retainAppPaths } from '@main/paths/pathsService'
import { pluginHost } from '@main/plugin/PluginHost'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { getRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import { getBackgroundMemoryOwners } from '@main/plugin/pluginBackgroundRuntime'
import { drainPrivateDocumentWrites } from '@main/plugin/pluginPrivateDocuments'
import { homeSurfaceManager } from '@main/home/HomeSurfaceManager'
import { beginPluginInstall, withInstallLock } from '@main/plugin/PluginInstaller'
import { readPluginSource } from '@main/plugin/pluginSourceStore'
import { decodeSnapshot, encodeSnapshot, readSnapshot, restoreSnapshot } from '@main/plugin/portablePluginData'
import { runRepositoryInstall } from '@main/plugin/installSource'
import { sendShellEvent } from '@main/window/createShellWindow'
import type { GithubSyncState, PluginInstallPrompt, SyncConflict, SyncDirection, SyncOutcome, SyncPluginSource, SyncProgress, SyncReport, SyncRepository, SyncTransfer } from '@shared/types/githubSync'
import { getGithubAuthConfig } from './authConfig'
import { getGithubSyncSession, getProfileUser } from './githubAuthService'
import { blobSha, downloadSnapshot, findExistingSyncRepository, listPrivateRepositories, MAX_SYNC_PLUGINS, openIndex, resolveRepository, syncPluginId, syncRepoName, uploadSnapshot, type CloudIndex, type GithubSession } from './githubRepository'

interface Binding { repository: SyncRepository; automatic: boolean; base: Record<string, string>; report: SyncReport | null }
let active: Promise<unknown> | null = null
let batch: { id: number; repo: number; cancel: boolean; progress: SyncProgress | null } | null = null
/**
 * 等界面回答「要不要自动安装这个插件」。
 * 主进程不能自己决定装插件，也不能一直挂着同步：界面没回、窗口关了或超时都按「不安装」继续。
 */
const INSTALL_PROMPT_TIMEOUT_MS = 60_000
let pendingPrompt: { pluginId: string; resolve: (install: boolean) => void; timer: NodeJS.Timeout } | null = null
const errorText = (error: unknown) => error instanceof Error ? error.message : '同步未完成，请重试。'
function account(id: unknown): number {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || getProfileUser()?.githubId !== id) throw new Error('GitHub 账号已变化，请重新打开个人资料')
  return id
}
function binding(id: number): Binding | null {
  const raw = kvStore.kvGet(`github-sync:v1:${account(id)}`)
  if (!raw) return null
  const state: Binding = JSON.parse(raw)
  if (!Number.isSafeInteger(state?.repository?.id) || !state.repository.name || !state.base || typeof state.base !== 'object' || typeof state.automatic !== 'boolean') throw new Error('本机绑定信息无效，请断开后重新连接')
  return state
}
function persist(id: number, value: Binding) { kvStore.kvSet(`github-sync:v1:${account(id)}`, JSON.stringify(value)) }
function bound(id: number, repositoryId: unknown): Binding {
  const value = binding(id)
  if (!value || value.repository.id !== repositoryId) throw new Error('绑定仓库已变更，请刷新。')
  return value
}
async function exclusive<T>(run: () => Promise<T>): Promise<T> {
  if (active) throw new Error('另一个同步操作正在进行，请稍后重试。')
  const release = retainAppPaths()
  const task = Promise.resolve().then(run)
  active = task
  try { return await task } finally { active = null; release() }
}
export function waitForGithubSync() { return active?.catch(() => {}) }
async function sessionFor(id: number) {
  account(id)
  const session = await getGithubSyncSession()
  if (session.user.id !== id) throw new Error('GitHub 账号不匹配')
  return session
}
async function readBoundIndex(session: GithubSession, value: Binding) {
  const { name, id } = value.repository
  return openIndex(session, await resolveRepository(session, name, false, id))
}
export async function githubSyncState(id: number): Promise<GithubSyncState> {
  const value = binding(id)
  const state: GithubSyncState = { repository: value?.repository ?? null, autoRestore: value?.automatic ?? false, installationUrl: getGithubAuthConfig().installationUrl, cloud: [], report: value?.report ?? null, progress: null }
  if (value) {
    try { state.cloud = (await readBoundIndex(await sessionFor(id), value)).plugins }
    catch (error) { state.error = errorText(error) }
  }
  account(id)
  if (batch?.id === id && batch.repo === value?.repository.id) state.progress = batch.progress
  return state
}
export async function discoverGithubRepositories(id: number): Promise<string[]> { return listPrivateRepositories(await sessionFor(id)) }
export async function connectGithubRepository(id: number, input: unknown): Promise<void> {
  const name = syncRepoName(input)
  await exclusive(async () => {
    const old = binding(id), session = await sessionFor(id)
    const expectedId = old?.repository.name.toLowerCase() === name.toLowerCase() ? old.repository.id : undefined
    const repo = await resolveRepository(session, name, true, expectedId)
    const same = old?.repository.id === repo.id
    await openIndex(session, repo, !same)
    session.check()
    persist(id, { repository: { id: repo.id, name: repo.name }, automatic: same && old.automatic, base: same ? old.base : {}, report: same ? old.report : null })
  })
}
export function disconnectGithubRepository(id: number, repo: number) {
  if (active) throw new Error('请在同步结束后断开仓库')
  bound(id, repo)
  kvStore.kvSet(`github-sync:manual:${id}`, '1')
  kvStore.kvDelete(`github-sync:v1:${id}`)
}
export function cancelGithubSync(id: number, repo: number) {
  bound(id, repo)
  if (batch?.id === id && batch.repo === repo) batch.cancel = true
}

function isBusyPlugin(id: string) {
  return pluginHost.isOpened(id) || !!getRuntimeScope(id) || homeSurfaceManager.getMemoryOwners().some(owner => owner.pluginId === id) || getBackgroundMemoryOwners().some(owner => owner.pluginId === id)
}

/**
 * 向界面发安装确认，等用户点头。同一时刻只允许一个待答请求：
 * 批量恢复是串行的，前一项没答完不会问下一项。
 */
function askInstall(request: PluginInstallPrompt): Promise<boolean> {
  if (pendingPrompt) return Promise.resolve(false)
  return new Promise<boolean>(resolve => {
    const settle = (install: boolean) => {
      if (!pendingPrompt) return
      clearTimeout(pendingPrompt.timer)
      const { resolve: done } = pendingPrompt
      pendingPrompt = null
      done(install)
    }
    const timer = setTimeout(() => settle(false), INSTALL_PROMPT_TIMEOUT_MS)
    timer.unref?.()
    pendingPrompt = { pluginId: request.pluginId, resolve, timer }
    sendShellEvent({ type: 'github-sync-install-prompt', request })
  })
}

/** 界面回答安装确认。没有待答请求或插件对不上时返回 false。 */
export function resolveGithubInstallPrompt(pluginId: unknown, install: unknown): boolean {
  if (typeof pluginId !== 'string' || typeof install !== 'boolean') return false
  if (!pendingPrompt || pendingPrompt.pluginId !== pluginId) return false
  const { resolve, timer } = pendingPrompt
  pendingPrompt = null
  clearTimeout(timer)
  resolve(install)
  return true
}

/**
 * 按来源把缺失的插件装回来。返回 false 表示没能装（来源不可用、装错插件或用户拒绝）。
 * 安装走的是市场与仓库安装的既有入口，不在这里重造安装逻辑。
 */
async function installMissingPlugin(pluginId: string, source: SyncPluginSource | null | undefined): Promise<boolean> {
  if (!source) return false
  // 本地来源没有可重放的地址：文件可能已被移动或删除，只能让用户手动装。
  if (source.kind === 'local') return false
  if (source.kind === 'market') {
    // 市场里有这个 id 才装；查不到说明市场也没了，按找不到处理，不发无谓的下载请求。
    if (!pluginRegistry.getRemoteEntry(pluginId)?.assetUrl) return false
    const summary = await pluginRegistry.installFromRemote(pluginId)
    return summary?.id === pluginId
  }
  // 仓库来源：装上来的插件 id 必须和快照一致，否则数据会落到别人身上。
  // 这里不接同步的取消信号：仓库安装自己有超时与进程树终止，统一取消由外层 check() 抛错处理。
  const controller = new AbortController()
  const installed = await runRepositoryInstall(
    { kind: 'repository', url: source.url, ref: source.ref, subdirectory: source.subdirectory, label: source.url },
    getAppPaths().plugins,
    {
      progress: () => {},
      log: (level: 'info' | 'warn', line: string) => { if (level === 'warn') logWarn('github-sync', `install ${source.url}: ${line}`) },
      signal: controller.signal,
      operation: beginPluginInstall(),
    }
  )
  return installed.manifest.id === pluginId
}
/**
 * 传输一个插件的数据。
 *
 * 恢复方向遇到本机没装的插件时，先看快照里记的来源：
 *  - 官方市场（market）或 GitHub 仓库（repository）：问用户要不要现在装，同意就装，装完继续恢复。
 *  - 本地安装（local）或来源未知：没有可重放的来源，直接跳过并说明原因。
 * 上传方向不涉及安装：本机没装就没有数据可传。
 *
 * `interactive` 为 false 时不弹安装确认（登录/启动时的自动恢复）：
 * 那时用户可能没打开设置页，问了也没人答，只会白等到超时。这类路径直接跳过缺插件。
 */
async function transferPlugin(session: GithubSession, value: Binding, index: CloudIndex, accountId: number, repositoryId: number, pluginId: string, direction: SyncDirection, resolve?: SyncConflict, interactive = true): Promise<SyncOutcome> {
  const result = (status: SyncOutcome['status'], message?: string, conflict?: SyncConflict, missingSource?: SyncPluginSource | null): SyncOutcome => ({ pluginId, status, message, conflict, ...(missingSource !== undefined ? { missingSource } : {}) })
  return withInstallLock(pluginId, async () => {
    session.check()
    const remote = index.plugins.find(item => item.pluginId === pluginId)
    if (direction === 'restore' && !remote) return result('skipped', '云端没有该插件的快照。')
    const installed = () => pluginRegistry.getInstalledDescriptors().find(item => item.id === pluginId)
    let descriptor = installed()
    if (!descriptor) {
      if (direction === 'upload') return result('skipped', '本机尚未安装该插件，没有可上传的数据。')
      // 恢复：只有云端快照带着可重放的来源才谈自动安装，否则如实说明缺插件。
      const source = remote?.source ?? null
      if (!source || source.kind === 'local') {
        return result('skipped',
          source?.kind === 'local'
            ? '本机尚未安装该插件，且它是从本地安装包安装的，无法自动安装；请手动安装后再恢复。'
            : '本机尚未安装该插件，快照里没有它的安装来源，请手动安装后再恢复。',
          undefined, source)
      }
      // 自动恢复（登录/启动）没有人在界面旁边，问了也只会等到超时，直接跳过。
      if (!interactive) return result('skipped', '本机尚未安装该插件，自动恢复会跳过；打开设置页后可手动恢复。', undefined, source)
      const install = await askInstall({ accountId, repositoryId, pluginId, pluginName: pluginId, source })
      if (!install) return result('skipped', '已跳过：本机未安装该插件。', undefined, source)
      let ok = false
      try { ok = await installMissingPlugin(pluginId, source) }
      catch (error) { return result('error', `自动安装失败：${errorText(error)}`, undefined, source) }
      if (!ok) return result('skipped', '自动安装没有装上该插件，请手动安装后再恢复。', undefined, source)
      session.check()
      descriptor = installed()
      if (!descriptor) return result('error', '插件已安装但没有出现在本机清单里，请重启 eNest 后重试。', undefined, source)
    }
    if (isBusyPlugin(pluginId) || pluginHost.isBlockedForOpen(pluginId)) return result('skipped', '插件正在使用，请关闭或释放插件资源后重试。')
    const release = pluginHost.blockPlugin(pluginId, 'sync plugin data')
    const check = () => {
      session.check()
      if (isBusyPlugin(pluginId) || pluginRegistry.getBuildRevision(pluginId) !== descriptor!.buildRevision) throw new Error('插件运行状态或版本已变化，已停止同步。')
    }
    try {
      await drainPrivateDocumentWrites(pluginId)
      // 上传时把本机来源写进快照，恢复方据此判断能否自动装回。
      const local = direction === 'upload' ? await readPluginSource(pluginId) : null
      const snapshot = await readSnapshot(pluginId, check, local), bytes = encodeSnapshot(snapshot), localSha = blobSha(bytes), cloud = remote?.sha ?? null
      const empty = !snapshot.storage.length && !snapshot.files.length
      if (localSha === cloud) { value.base[pluginId] = localSha; return result('unchanged') }
      const previous = value.base[pluginId]
      const safe = direction === 'upload' ? (cloud === null ? !previous : previous === cloud && !empty) : previous ? previous === localSha : empty
      if (resolve ? resolve.local !== localSha || resolve.remote !== cloud : !safe) return result('conflict', '本机与云端版本不同，保留了两边的数据。', { local: localSha, remote: cloud })
      if (direction === 'upload') {
        if (empty && !remote) return result('skipped', '没有可同步的插件数据。')
        await uploadSnapshot(session, index, { pluginId, bytes: bytes.length, sha: localSha }, bytes)
      } else {
        const next = decodeSnapshot(await downloadSnapshot(session, index, remote!), pluginId)
        check()
        await restoreSnapshot(snapshot, next, check)
      }
      check()
      value.base[pluginId] = direction === 'upload' ? localSha : cloud!
      return result('done')
    } finally { release() }
  })
}
async function transfer(id: number, value: Binding, direction: SyncDirection, selection?: string[], resolve?: SyncConflict, interactive = true): Promise<SyncReport> {
  batch = { id, repo: value.repository.id, cancel: false, progress: null }
  try { return await runBatch(id, value, direction, selection, resolve, interactive) }
  finally { batch = null }
}
async function runBatch(id: number, value: Binding, direction: SyncDirection, selection?: string[], resolve?: SyncConflict, interactive = true): Promise<SyncReport> {
  const session = await sessionFor(id), index = await readBoundIndex(session, value)
  const pluginIds = selection ?? index.plugins.map(entry => entry.pluginId)
  const report: SyncReport = { direction, completedAt: Date.now(), items: [] }
  for (const pluginId of pluginIds) {
    session.check()
    if (batch!.cancel) { report.cancelled = true; break }
    batch!.progress = { done: report.items.length, total: pluginIds.length, pluginId }
    sendShellEvent({ type: 'github-sync-progress', accountId: id, repositoryId: index.repository.id, ...batch!.progress })
    let item: SyncOutcome
    try { item = await transferPlugin(session, value, index, id, value.repository.id, pluginId, direction, resolve, interactive) }
    catch (error) { session.check(); item = { pluginId, status: 'error', message: errorText(error) } }
    session.check()
    report.items.push(item)
    persist(id, { ...value, report })
  }
  report.completedAt = Date.now()
  persist(id, { ...value, report })
  return report
}
function completed(id: number, repo: number) { if (getProfileUser()?.githubId === id) sendShellEvent({ type: 'github-sync-finished', accountId: id, repositoryId: repo }) }

export async function syncGithubPlugins(input: SyncTransfer): Promise<SyncReport> {
  if (!input || !['restore', 'upload'].includes(input.direction) || !Array.isArray(input.pluginIds) || !input.pluginIds.length || input.pluginIds.length > MAX_SYNC_PLUGINS || !input.pluginIds.every(syncPluginId) || new Set(input.pluginIds).size !== input.pluginIds.length) throw new Error('无效的插件同步选择')
  if (input.resolve !== undefined && (!input.resolve || input.pluginIds.length !== 1 || !/^[a-f0-9]{40}$/.test(input.resolve.local) || input.resolve.remote !== null && !/^[a-f0-9]{40}$/.test(input.resolve.remote))) throw new Error('无效的冲突版本')
  return exclusive(async () => {
    const value = bound(input.accountId, input.repositoryId)
    try { return await transfer(input.accountId, value, input.direction, input.pluginIds, input.resolve) }
    finally { completed(input.accountId, input.repositoryId) }
  })
}
export async function setGithubAutoRestore(id: number, repo: number, enabled: boolean) {
  if (typeof enabled !== 'boolean') throw new Error('无效的自动恢复设置')
  return exclusive(async () => {
    const value = bound(id, repo)
    value.automatic = enabled
    persist(id, value)
    try { if (enabled) await transfer(id, value, 'restore') }
    finally { completed(id, repo) }
  })
}
export function restoreGithubOnLogin(): void {
  const id = getProfileUser()?.githubId, generation = getAppPathsGeneration()
  if (!id || active) return
  const previous = binding(id)
  if (!previous && !kvStore.kvGet(`github-sync:manual:${id}`)) {
    void (async () => {
      const session = await sessionFor(id), repo = await findExistingSyncRepository(session)
      session.check()
      if (!repo || active || binding(id) || kvStore.kvGet(`github-sync:manual:${id}`)) return
      persist(id, { repository: { name: repo.name, id: repo.id }, automatic: false, base: {}, report: null })
      completed(id, repo.id)
    })().catch(() => {})
    return
  }
  if (!previous?.automatic) return
  void exclusive(async () => {
    const value = binding(id)
    if (!value?.automatic) return
    // 登录/启动时的自动恢复：用户可能不在设置页，缺插件直接跳过，不弹安装确认。
    try { await transfer(id, value, 'restore', undefined, undefined, false) }
    catch (error) {
      if (getAppPathsGeneration() === generation && getProfileUser()?.githubId === id) persist(id, { ...value, report: { direction: 'restore', completedAt: Date.now(), items: [{ pluginId: '', status: 'error', message: errorText(error) }] } })
    } finally { completed(id, value.repository.id) }
  }).catch(() => {})
}
