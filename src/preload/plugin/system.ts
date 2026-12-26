/** 系统能力由宿主执行；预加载负责转发请求、取得原生拖放路径和检查启动器所需的用户手势。 */
import { webUtils } from 'electron'
import type { VaultSetResult } from '@shared/types/vault'
import type { LocalDirectoryGrantState, LocalFileHandle } from '@shared/types/local-files'
import type { WebLoginRequest, WebLoginResult } from '@shared/types/webLogin'
import type { PluginPathResolveInput, PluginPathResolveResult } from '@shared/types/plugin/paths'
import type { ScreenBounds, ScreenCaptureResult } from '@shared/types/plugin/screen'
import type { SysProcessInfo, SysPortInfo, LauncherTarget } from '@shared/types/pluginApi/system'
import type { SystemPermissionKind, SystemPermissionSnapshot } from '@shared/types/plugin/permission'
import type { LogLevel } from '@shared/types/logging'
import type { EnestPluginApi } from '@shared/types/pluginApi'
import { call } from './rpc'
import { subscribePluginEvent } from './events'

export const captureApi = {
  clipboard: {
    capabilities: () => call('clipboard.capabilities'),
    requestPermission: () => call('clipboard.requestPermission'),
    readText: () => call<string>('clipboard.readText'),
    writeText: (text, options) => call<boolean>('clipboard.writeText', [text, options]),
    readImage: () => call<{ dataUrl: string; width: number; height: number } | null>('clipboard.readImage'),
    writeImage: (dataUrl: string) => call<boolean>('clipboard.writeImage', [dataUrl]),
    writeFiles: paths => call('clipboard.writeFiles', [paths]),
    paste: () => call('clipboard.paste'),
    inspectFiles: paths => call('clipboard.inspectFiles', [paths]),
    revealFile: path => call('clipboard.revealFile', [path])
  },
  screen: {
    capture: (opts?: { displayId?: number; bounds?: ScreenBounds }) =>
      call<ScreenCaptureResult>('screen.capture', [opts]),
    displays: () => call('screen.displays'),
    windows: (displayId?: number) => call('screen.windows', [displayId])
  }
} satisfies Pick<EnestPluginApi, 'clipboard' | 'screen'>

export const systemApi = {
  fs: {
    rename: (input: { handleId: string; newName: string }) =>
      call<{ handleId: string; oldName: string; newName: string }>('fs.rename', [input]),
    renameBatch: (input: {
      items: Array<{ handleId: string; newName: string }>
      confirmed?: boolean
    }) =>
      call<{
        results: Array<{ handleId: string; oldName: string; newName: string; ok: boolean; error?: string }>
        succeeded: number
        failed: number
      }>('fs.renameBatch', [input])
  },
  sys: {
    processes: () => call<SysProcessInfo[]>('sys.processes'),
    ports: () => call<SysPortInfo[]>('sys.ports'),
    cpuUsage: () => call<number | null>('sys.cpuUsage'),
    kill: (pid: number, opts?: { signal?: 'TERM' | 'KILL' | 'INT'; confirmed?: boolean }) =>
      call<boolean>('sys.kill', [pid, opts?.signal ?? 'TERM', opts?.confirmed === true])
  },
  permission: {
    /** 只查状态，不弹说明框、不打开系统设置。 */
    status: (kind: SystemPermissionKind) => call<SystemPermissionSnapshot>('system.permission.status', [kind]),
    /** 缺权限时由宿主弹说明框并引导去系统设置；后台与 MCP 调用只报错。 */
    request: (kind: SystemPermissionKind) => call<SystemPermissionSnapshot>('system.permission.request', [kind])
  },
  launcher: {
    authorizeSession: () => (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive ? call<boolean>('launcher.authorizeSession', []) : Promise.resolve(false),
    endSession: () => call<void>('launcher.endSession', []),
    pickTarget: () => (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive ? call<LauncherTarget | null>('launcher.pickTarget', []) : Promise.resolve(null),
    showQuick: () => call<boolean>('launcher.showQuick', []),
    showWorkspace: () => call<boolean>('launcher.showWorkspace', []),
    activateTarget: (id: string) => call<boolean>('launcher.activateTarget', [id]),
    forgetTarget: (id: string) => call<void>('launcher.forgetTarget', [id])
  },
  shell: {
    saveFile: input => call('shell.saveFile', [input]),
    openExternal: (url: string) => call<boolean>('shell.openExternal', [url]),
    /**
     * 在应用内窗口登录外部站点：窗口里加载登录页，用户登录后宿主把会话 cookie 交回本页面。
     * 只能登录 manifest `net.loginOrigins` 里声明过的站点；用户中途关窗则 ok 为 false。
     */
    login: (request: WebLoginRequest) => call<WebLoginResult>('web.login', [request]),
    /** 导出落盘：系统保存对话框 + 写文件 */
    saveTextFile: (payload: { defaultName?: string; filename?: string; content: string }) =>
      call<{ ok: boolean; path: string } | null>('shell.saveTextFile', [payload]),
    /** 统一路径解析：`~/x`、`./x`、裸相对与绝对路径归一成绝对路径 */
    resolvePath: (input: PluginPathResolveInput) =>
      call<PluginPathResolveResult>('shell.resolvePath', [input])
  },
  notify: (payload: { title?: string; body?: string }) => call<boolean>('notify', [payload]),
  log: {
    write: (payload: { level: LogLevel; source?: string; message: string }) => call<boolean>('log.write', [payload])
  },
  vault: {
    set: (key: string, secret: string) => call<VaultSetResult>('vault.set', [key, secret]),
    has: (keyOrRef: string) => call<boolean>('vault.has', [keyOrRef]),
    remove: (keyOrRef: string) => call<boolean>('vault.remove', [keyOrRef])
  },
  localFiles: {
    read: input => call<string>('localFiles.read', [input]),
    pick: (options) => call<LocalFileHandle[]>('localFiles.pick', [options ?? {}]),
    pickSave: (options) => call<LocalFileHandle | null>('localFiles.pickSave', [options ?? {}]),
    confirmPaths: paths => call('localFiles.fromDrop', [paths]),
    release: handleIds => call('localFiles.release', [handleIds]),
    imageInbox: action => call('localFiles.imageInbox', [action]),
    onInbox: callback => subscribePluginEvent('localFiles.inbox', callback),
    takeInboxImage: token => call('localFiles.takeInboxImage', [token]),
    fromDrop: (files) => {
      const paths = Array.from(files).map((file) => webUtils.getPathForFile(file))
      if (paths.some((path) => !path)) return Promise.reject(new Error('only files dragged from this computer are supported'))
      return call<LocalFileHandle[]>('localFiles.fromDrop', [paths])
    },
    list: (input) => call('localFiles.list', [input]),
    reveal: (handleId) => call('localFiles.reveal', [handleId]),
    open: (handleId) => call<boolean>('localFiles.open', [handleId]),
    trash: (handleId) => call<boolean>('localFiles.trash', [handleId]),
    trashChildren: entries => call<number[]>('localFiles.trashChildren', [entries]),
    watch: (input) => call<{ watchId: string }>('localFiles.watch', [input]),
    unwatch: (watchId) => call<boolean>('localFiles.unwatch', [watchId]),
    onWatch: (callback) => subscribePluginEvent('localFiles.watch', callback),
    grantDirectory: (options) => call<LocalDirectoryGrantState>('localFiles.grantDirectory', [options ?? {}]),
    directoryGrant: () => call<LocalDirectoryGrantState>('localFiles.directoryGrant', []),
    revokeDirectory: key => call<void>('localFiles.revokeDirectory', key === undefined ? [] : [key]),
    directoryGrants: () => call<LocalDirectoryGrantState[]>('localFiles.directoryGrants', []),
    prepareDrag: (input) => call('localFiles.prepareDrag', [input]),
    startDrag: (exportId) => call('localFiles.startDrag', [exportId]),
    endDrag: () => call('localFiles.endDrag', [])
  }
} satisfies Pick<EnestPluginApi, 'fs' | 'sys' | 'permission' | 'launcher' | 'shell' | 'notify' | 'log' | 'vault' | 'localFiles'>
