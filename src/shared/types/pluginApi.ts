/** 普通插件页的公开 API 类型，不包含桥接或平台实现；类型声明本身不授予宿主权限。 */
import type { QuickInputAction, QuickInputConfig, PluginFileSaveResult, ClipboardCapabilities, ClipboardFileInspection } from './plugin-tools'
import type { PluginStorageApi } from './storage'
import type { QuickEnterInput } from './quick'
import type { AuxiliaryApi } from './auxiliary'
import type { FileStreamsApi, ImportedPrivateFile } from './file-stream'
import type { DeadlineTaskStart, DeadlineTaskSnapshot } from './deadline-task'
import type { VaultSetResult } from './vault'
import type { LocalDirectoryGrantOptions, LocalDirectoryGrantState, LocalFileHandle, LocalFilePickOptions, LocalFileWatchEvent, LocalImageInboxEvent, LocalImageInboxState, PluginInputContext } from './local-files'
import type { PluginToastOptions } from './notification'
import type { DropletApi, DropletActivityInput, DropletActivityPatch, DropletActivityResult, DropletNotifyInput } from './droplet'
import type { LogLevel } from './logging'
import type { McpToolHandlers } from './mcp'
import type { PluginLaunchApi, PluginLaunchIndexEntry, PluginLaunchIndexState } from './pluginLaunch'
import type { ShellNotice, ShellNoticeDataMap, ShellNoticeTopic, SaveRequestedEvent } from './notice'
import type { ResolvedAppearance } from './appearance'
import type { HomePageRegistrationInput, HomePageRegistrationResult } from './home'
import type { ThemePackRegistrationInput } from '@shared/types/appearanceRegistration'
import type { FloatWindowOptions, PluginPlacementChangeEvent, PluginPlacementKind } from './plugin-window'
import type { AppLocale } from '@shared/types/locale'
import type { CaptureDisplay, ScreenBounds, ScreenCaptureResult, ScreenWindowCandidate } from '@shared/types/plugin/screen'
import type { OpenWithContribution, SettingsSectionContribution } from '@shared/types/plugin/contributions'
import type { PluginLaunchMode } from '@shared/types/plugin/presentation'
import type { PluginPathResolveInput, PluginPathResolveResult } from '@shared/types/plugin/paths'
import type { Listener, PluginEnterEvent, PluginOutEvent, PluginBeforeCloseEvent, PluginThemeTokens, PluginThemeChangeEvent, PluginHotkeyEvent, PluginLocaleChangeEvent, PluginQuickQueryEvent, PluginQuickQueryItem, PluginQuickProviderMeta, PluginHotkeyRegisterResult, PluginTrayActionEvent, PluginTrayCardQueryEvent } from '@shared/types/pluginApi/events'
import type { NetDataEvent, NetCloseEvent, NetChunkEvent, NetSocketHandle, NetWsEndpoint, NetSocketListItem, NetFetchResult } from '@shared/types/pluginApi/network'
import type { SysProcessInfo, SysPortInfo, Unsubscribe, LauncherTarget, SystemPermissionApi } from '@shared/types/pluginApi/system'

export interface EnestPluginApi {
  launcher: {
    authorizeSession(): Promise<boolean>
    endSession(): Promise<void>
    showQuick(): Promise<boolean>
    showWorkspace(): Promise<boolean>
    pickTarget(): Promise<LauncherTarget | null>
    activateTarget(id: string): Promise<boolean>
    forgetTarget(id: string): Promise<void>
  }
  launch: PluginLaunchApi
  /** Register exactly the manifest-declared tools after business initialization. */
  mcp: {
    registerHandlers(handlers: McpToolHandlers): Promise<void>
  }
  setTitle(title: string): Promise<boolean>
  setIcon(icon: string): Promise<boolean>
  setBadge(badge: string | number): Promise<boolean>
  resize(size: { width?: number; height?: number }): Promise<boolean>
  /**
   * 上报未保存数据标记（基础能力，无需声明或授权）：编辑时置 true、持久化完成后置 false。
   * 壳子更新重启前的脏检测与一键保存依赖此标记；不上报则视为无未保存数据。
   */
  setDirty(dirty: boolean): Promise<boolean>
  /**
   * 订阅壳统一通知（ShellNotice 标准信封）：不传 topic 收全量；
   * 传 topic 只收该主题（data 按 ShellNoticeDataMap 收窄）。未知 topic 自动过滤。
   */
  onNotice(cb: (notice: ShellNotice) => void): Unsubscribe
  onNotice<T extends ShellNoticeTopic>(topic: T, cb: (notice: ShellNotice<T>) => void): Unsubscribe
  /**
   * 壳请求立即保存数据（save.requested 通知，更新重启 / 退出前触发）：
   * 回调里持久化并返回 Promise，settle 后自动 ack（主进程 deadlineMs 超时兜底）；保存需幂等。
   */
  onSaveRequested(cb: (event: SaveRequestedEvent) => void | Promise<unknown>): Unsubscribe
  /** UI 命名空间：与 PLUGIN_SPEC 的 enest.ui.* 对齐 */
  ui: {
    /** Classic/orb Tab title, up to 120 characters; empty restores the manifest name. */
    setTitle(title: string): Promise<boolean>
    /** 1–2 visible Unicode code points, never a URL/path; empty restores the package icon. */
    setIcon(icon: string): Promise<boolean>
    /** Classic/orb badge: integer 0–999999 or text up to 8 characters; empty clears it. */
    setBadge(badge: string | number): Promise<boolean>
    /** 兼容尺寸建议接口（CSS px）；Quick 使用固定视口，主窗由用户控制，调用成功不改变窗口尺寸。基础能力，无需声明或授权。 */
    resize(size: { width?: number; height?: number }): Promise<boolean>
    /**
     * 兼容内容高度建议（px）；Quick 与主窗均不据此改变窗口尺寸。
     * 基础能力，无需声明或授权。
     */
    setHeight(height: number): Promise<boolean>
    /** Move this plugin's existing view to the desktop without reloading it. */
    openInShell(): Promise<boolean>
    /**
     * 把本插件现有视图迁入置顶悬浮窗（不重载、不重建实例）：无标题栏、可拖动、可缩放、
     * 不进任务栏，默认位于其它应用之上。需要 `pin.create` 授权。
     * 布局模式保持 shell；宿主随后推送 placement-change 事件。
     */
    enterFloat(options?: FloatWindowOptions): Promise<boolean>
    /** 退出悬浮窗，视图迁回主窗 Tab（不重载）；非悬浮挂载时为无操作。 */
    exitFloat(): Promise<boolean>
    /** 当前挂载位置；事件订阅之外的同步查询入口。 */
    getPlacement(): Promise<PluginPlacementKind>
    /** 订阅挂载位置变更（shell / quick / detached / float 间迁移，不重载页面）。 */
    onPlacementChange(cb: (event: PluginPlacementChangeEvent) => void): Unsubscribe
    openSettings(): Promise<boolean>
    /** Focused editor/terminal/overlay owns keys that Quick otherwise intercepts. */
    setInputContext(context: PluginInputContext): Promise<boolean>
    focus(): Promise<boolean>
    /** Return focus to the Quick global search without closing this plugin. */
    focusSearch(): Promise<boolean>
    /**
     * 提交即收起 Quick 小窗（如回车回贴/复制完成后的「选中即走」）。
     * 仅当本插件正挂载于 Quick 容器时生效，其余容器为无操作；
     * 收起走统一隐藏语义，下次呼出仍恢复本插件。基础能力，无需声明或授权。
     */
    dismissQuick(): Promise<boolean>
    /**
     * 插件主动让出前台（如开始录屏时切回桌面）：Quick 挂载收起小窗，
     * 主窗挂载最小化主窗。不改变挂载关系，下次唤起恢复本插件视图。
     * 基础 UI 能力，无需声明或授权。
     */
    hide(): Promise<boolean>
    /** 原生容器中的安全富文本通知；兼容 message/type，不需要额外授权。 */
    toast(payload: PluginToastOptions): Promise<boolean>
    /** 读取当前主题变量（themeAware 插件可主动拉取） */
    getThemeTokens(): Promise<{ mode: 'light' | 'dark'; tokens: PluginThemeTokens }>
    /** 订阅主题变更；壳子 setTheme / OS 主题切换时推送 */
    onThemeChange(cb: (event: PluginThemeChangeEvent) => void): Unsubscribe
  }
  /** 水滴屏在屏幕顶部显示消息和活动，空闲时自动隐藏。开关关闭时所有方法拒绝。 */
  droplet: {
    /** 在水滴上显示一条消息；返回消息 id。带 code 时点击会以该功能码打开本插件。 */
    notify(input: DropletNotifyInput): Promise<string>
    /** 开始一个进行中的活动，常驻显示到结束；返回活动 id。 */
    startActivity(input: DropletActivityInput): Promise<string>
    /** 更新活动的标题或进度；活动不存在或已结束时返回 false。 */
    updateActivity(id: string, patch: DropletActivityPatch): Promise<boolean>
    /** 结束活动；带 result 时转成一条完成消息。 */
    endActivity(id: string, result?: DropletActivityResult): Promise<boolean>
  }
  /** 主题命名空间：enest.theme.getTokens() / register() */
  theme: {
    getTokens(): Promise<{ mode: 'light' | 'dark'; tokens: PluginThemeTokens }>
    /** Phase 1 read-only semantic appearance; home references are availability only. */
    getAppearance(): Promise<ResolvedAppearance>
    /** Subscribe to semantic appearance changes; returns an unsubscribe function. */
    onAppearanceChange(cb: (appearance: ResolvedAppearance) => void): Unsubscribe
    /**
     * 注册主题包到壳子设置 → 主题 下拉列表。
     * V1 ThemePack or ThemePackV2; source is host-bound and ignored in requests.
     */
    register(pack: ThemePackRegistrationInput): Promise<unknown>
  }
  /** Confirm an own, installed and enabled manifest home entry; never activates it. */
  home: {
    register(contribution: HomePageRegistrationInput): Promise<HomePageRegistrationResult>
  }
  openWith: {
    register(contribution: OpenWithContribution): Promise<void>
    unregister(id: string): Promise<boolean>
  }
  /** 全局热键命名空间：enest.hotkey.register/unregister */
  hotkey: {
    /**
     * 注册全局热键。成功 resolve { ok: true }；冲突（含壳子 Quick 热键 /
     * 其它插件占用 / 系统占用）resolve { ok: false, error }，不 reject。
     * 触发经 on('hotkey') 事件推送 { accelerator }。
     * 每个插件最多同时注册 4 个。与用户在设置里绑定不同，这里不强制修饰键：
     * 功能键（如 F1）可单独注册，但无修饰键的字母/符号会全局吞掉普通打字，应带上 Ctrl/Alt/Command。
     * 注册的键会只读显示在宿主「设置 → 快捷键」，插件关闭时自动全部注销。
     */
    register(
      accelerator: string,
      /**
       * label：该快捷键对应的功能名（最多 48 字符）。会显示在宿主「设置 → 快捷键」
       * 及其他插件撞键时的冲突提示里，让用户知道去哪关闭；省略则只显示插件名。
       */
      opts?: { label?: string }
    ): Promise<PluginHotkeyRegisterResult>
    /** 注销本插件已注册的热键；未注册时也返回 ok */
    unregister(accelerator: string): Promise<boolean>
    /** 订阅热键触发；等价 enest.on('hotkey', cb) */
    onHotkey(cb: (event: PluginHotkeyEvent) => void): Unsubscribe
  }
  /** 多语言命名空间：读壳子界面语言并订阅变更 */
  i18n: {
    /** 当前壳子语言（settings.general.locale） */
    getLocale(): Promise<AppLocale>
    /** 订阅语言变更；壳子设置页切换语言时推送 */
    onLocaleChange(cb: (event: PluginLocaleChangeEvent) => void): Unsubscribe
  }
  /**
   * 贡献点命名空间（插槽化架构）：Quick 搜索 provider 运行时注册与查询回传。
   * 注册后会接收 Quick 全局搜索文本。
   */
  contribute: {
    /** Atomically replace this plugin's durable search directory; no global query access. */
    replaceLaunchIndex(entries: PluginLaunchIndexEntry[]): Promise<{ revision: number }>
    launchIndexState(): Promise<PluginLaunchIndexState>
    markLaunchIndexDirty(): Promise<void>
    /**
     * 注册 Quick 搜索 provider：注册后壳子搜索时推送 quick-query 事件，
     * 插件在 onQuickQuery 回调中计算结果并 respondQuickQuery 回传（500ms 超时丢弃）。
     */
    registerQuickProvider(meta: PluginQuickProviderMeta): Promise<
      { ok: true } | { ok: false; error?: string }
    >
    /** 注销本插件的某个 provider */
    unregisterQuickProvider(providerId: string): Promise<boolean>
    /** 订阅 Quick 搜索查询；等价 enest.on('quick-query', cb) */
    onQuickQuery(cb: (event: PluginQuickQueryEvent) => void): Unsubscribe
    /** 回传查询结果（reqId 来自 onQuickQuery；items 为命令项数组） */
    respondQuickQuery(reqId: string, items: PluginQuickQueryItem[]): Promise<boolean>
  }
  /**
   * 托盘贡献的运行时入口。菜单项与卡片在清单里声明（contributes.trayMenu / trayCards），
   * 这里只负责运行时状态；基础能力，无需声明或授权。
   */
  tray: {
    /**
     * 改写本插件某个菜单项的文案或勾选状态；只对清单里已声明的 id 生效。
     * 插件实例退役后状态不保留，重新打开时回到清单声明。
     */
    setMenuState(id: string, state: { label?: string; labels?: import('@shared/types/plugin/contributions').TrayLocalizedText; checked?: boolean }): Promise<boolean>
    /** 改托盘图标的悬停提示；最长 64 个字符，空串恢复默认。多个插件同时设置时以后写为准。 */
    setToolTip(text: string): Promise<boolean>
    /** 订阅托盘动作：用户点击菜单项，或卡片请求打开主界面；等价 enest.on('tray-action', cb) */
    onAction(cb: (event: PluginTrayActionEvent) => void): Unsubscribe
    /** 订阅卡片查询：面板打开时宿主请本插件提供卡片内容；等价 enest.on('tray-card-query', cb) */
    onCardQuery(cb: (event: PluginTrayCardQueryEvent) => void): Unsubscribe
    /** 回传卡片内容（reqId 来自 onCardQuery）；宿主原样转给卡片页面，超过 256KB 拒收。 */
    respondCard(reqId: string, data: unknown): Promise<boolean>
  }
  settings: {
    register(section: SettingsSectionContribution): Promise<boolean>
    get(key: string): Promise<unknown>
    set(key: string, value: unknown): Promise<boolean>
    onChange(cb: (event: { key: string; value: unknown }) => void): Unsubscribe
  }
  quickInput: {
    configure(config: QuickInputConfig): Promise<boolean>
    release(): Promise<boolean>
    escape(): Promise<boolean>
    /** 读取本次 Quick 打开注入的输入上下文（文本/图片 dataUrl/只读文件句柄）；无则 null */
    readContext(): Promise<QuickEnterInput | null>
    onChange(cb: (value: string) => void): Unsubscribe
    onAction(cb: (action: QuickInputAction) => void): Unsubscribe
  }
  deadlineTasks: {
    start(input: DeadlineTaskStart): Promise<DeadlineTaskSnapshot>
    get(id: string): Promise<DeadlineTaskSnapshot>
    pause(id: string): Promise<DeadlineTaskSnapshot>
    resume(id: string): Promise<DeadlineTaskSnapshot>
    skip(id: string): Promise<DeadlineTaskSnapshot>
    cancel(id: string): Promise<DeadlineTaskSnapshot>
    onChange(cb: (event: { taskId: string }) => void): Unsubscribe
  }
  storage: PluginStorageApi
  background: {
    call<T = unknown>(method: string, args?: unknown[], options?: { timeoutMs?: number }): Promise<T>
  }
  auxiliary: AuxiliaryApi
  files: { stream: FileStreamsApi }
  clipboard: {
    capabilities(): Promise<ClipboardCapabilities>
    requestPermission(): Promise<ClipboardCapabilities>
    readText(): Promise<string>
    /** Host writes never feed back into the native change observer. */
    writeText(text: string, options?: { excludeFromHistory?: boolean }): Promise<boolean>
    readImage(): Promise<{ dataUrl: string; width: number; height: number } | null>
    writeImage(dataUrl: string): Promise<boolean>
    writeFiles(paths: string[]): Promise<boolean>
    paste(): Promise<{ pasted: boolean; reason?: string }>
    /** Unknown paths are not inspected; only previously user-granted targets have existence data. */
    inspectFiles(paths: string[]): Promise<ClipboardFileInspection[]>
    /** Opens a native target-confirmation dialog before revealing the selected path. */
    revealFile(path: string): Promise<boolean>
  }
  screen: {
    capture(opts?: { displayId?: number; bounds?: ScreenBounds }): Promise<ScreenCaptureResult>
    displays(): Promise<CaptureDisplay[]>
    /** 截图选区的吸附候选（目标屏上各窗口的可见矩形）。不支持枚举的平台返回空数组。 */
    windows(displayId?: number): Promise<ScreenWindowCandidate[]>
  }
  net: {
    /**
     * 受控 HTTP(S) 请求：GET/POST/PUT/PATCH/DELETE/HEAD；明文 http 需 manifest
     * `net.allowInsecure`。stream:true 时立即返回元信息，响应体经 net.chunk
     * 分片推送（上限 32MB）；text/event-stream 按 data: 行转发。
     */
    fetch(req: {
      url: string
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
      headers?: Record<string, string>
      body?: string
      /** 二进制请求体（base64）：优先于 body，解码后原样发送（multipart 上传等场景，≤8MB） */
      bodyBase64?: string
      /** 鉴权注入：主进程从本插件 vault 解引用后写入请求头，密钥不回到页面 */
      auth?: { secretRef: string; header?: string; scheme?: 'bearer' | 'raw' }
      timeoutMs?: number
      /** 流式响应 / SSE 模式（分片走 onChunk） */
      stream?: boolean
    }): Promise<NetFetchResult>
    websocket: {
      connect(input: { url: string; protocols?: string[] }): Promise<{ socketId: string }>
      send(socketId: string, data: string, binary?: boolean): Promise<{ sent: number }>
      close(socketId: string): Promise<boolean>
      /** Binary messages carry base64 data; text messages carry UTF-8 text. */
      onMessage(cb: (event: { socketId: string; data: string; binary: boolean }) => void): Unsubscribe
      onClose(cb: (event: { socketId: string; code: number; reason: string }) => void): Unsubscribe
    }
    socket: {
      /**
       * 建立出站 TCP / TLS 连接（仅 outgoing）。host 可为 127.0.0.1 衔接
       * 插件私有后端打开的本地隧道口。
       */
      connect(input: {
        sessionId?: string
        host: string
        port: number
        tls?: boolean
        timeoutMs?: number
      }): Promise<NetSocketHandle>
      /** 默认 UTF-8 文本；二进制须显式指定 base64。受 1MB/s 令牌桶限速。 */
      send(socketId: string, data: string, encoding?: 'utf8' | 'base64'): Promise<{ sent: number }>
      /** 关闭连接（插件侧主动关闭；插件关闭时宿主自动释放） */
      close(socketId: string): Promise<boolean>
      /** 本插件全部 socket 概览（含 ws 桥端口） */
      list(): Promise<NetSocketListItem[]>
      /**
       * 为已连接 socket 起本地 WebSocket 桥（仅 127.0.0.1 随机端口，
       * 一次性 token）：插件页内 new WebSocket(url) 直连该 TCP 流的
       * 双向二进制通道（noVNC / ironrdp-wasm 场景，避免逐帧 IPC）。
       */
      serveWs(socketId: string): Promise<NetWsEndpoint>
    }
    /** 订阅 socket 数据分片（base64）；等价 enest.on('net.data') */
    onNetData(cb: (event: NetDataEvent) => void): Unsubscribe
    /** 订阅 socket 关闭；等价 enest.on('net.close') */
    onNetClose(cb: (event: NetCloseEvent) => void): Unsubscribe
    /** 订阅 fetch 流式分片 / SSE data 行；等价 enest.on('net.chunk') */
    onChunk(cb: (event: NetChunkEvent) => void): Unsubscribe
  }
  /**
   * 本地文件改名：仅对 localFiles 句柄白名单内文件做同目录改名；
   * newName 必须是纯文件名（禁路径分隔符 / .. / 盘符）。
   */
  fs: {
    /** 单文件改名；返回 { oldName, newName } */
    rename(input: { handleId: string; newName: string }): Promise<{ handleId: string; oldName: string; newName: string }>
    /** 批量改名；必须 confirmed: true（危险操作二次确认）；逐项返回 ok/error */
    renameBatch(input: {
      items: Array<{ handleId: string; newName: string }>
      confirmed?: boolean
    }): Promise<{
      results: Array<{ handleId: string; oldName: string; newName: string; ok: boolean; error?: string }>
      succeeded: number
      failed: number
    }>
  }
  /** 本机进程、端口与 CPU 查看（sys.inspect，1s 缓存）/ 终止（sys.control） */
  sys: {
    processes(): Promise<SysProcessInfo[]>
    ports(): Promise<SysPortInfo[]>
    cpuUsage(): Promise<number | null>
    /**
     * 结束进程：执行前有宿主原生确认（保护壳子进程、父进程与 PID 1）。
     * signal：TERM（缺省）/ KILL / INT。
     */
    kill(pid: number, opts?: { signal?: 'TERM' | 'KILL' | 'INT'; confirmed?: boolean }): Promise<boolean>
  }
  /**
   * 系统权限（屏幕录制、辅助功能、麦克风、摄像头、通知）。
   * 系统授权由 macOS/Windows 直接管，插件只能查询状态和发起引导，不能代替用户点「允许」。
   */
  permission: SystemPermissionApi
  shell: {
    saveFile(input: { defaultName: string; dataUrl: string }): Promise<PluginFileSaveResult | null>
    openExternal(url: string): Promise<boolean>
    /**
     * 在应用内窗口登录外部站点（站点必须先在清单 `net.loginOrigins` 里声明）。
     * 窗口里加载 `url`，用户登录；主框架到达 `successUrlPrefix` 开头的地址即成功，
     * 这次会话的全部 cookie 交回本页面。用户中途关窗时 `ok` 为 false。
     */
    login(request: import('./webLogin').WebLoginRequest): Promise<import('./webLogin').WebLoginResult>
    saveTextFile(payload: {
      defaultName?: string
      filename?: string
      content: string
    }): Promise<{ ok: boolean; path: string } | null>
    /**
     * 统一路径解析：把 `~/x`、`./x`、裸相对路径与绝对路径归一成绝对路径。
     * 只做词法归一与存在性探测，不授予读写权限（真实文件访问仍需 localFiles 句柄）。
     */
    resolvePath(input: PluginPathResolveInput): Promise<PluginPathResolveResult>
  }
  notify(payload: { title?: string; body?: string }): Promise<boolean>
  /**
   * 写一条运行日志到宿主的统一日志（设置 → 开发者 → 运行日志里可见，导出诊断包时一并带上）。
   * 基础能力，无需声明或授权。归属由宿主按调用者填写，插件不能冒充别的来源。
   */
  log: {
    /**
     * 写入一条日志。成功表示已交给宿主落盘；超过每秒 30 条的部分会被丢弃，不报错。
     * @param payload.level 级别：debug / info / warn / error
     * @param payload.source 分类名，最长 64 字符；省略时为 `log`
     * @param payload.message 正文，最长 16KiB，超出部分被截断
     */
    write(payload: { level: LogLevel; source?: string; message: string }): Promise<boolean>
  }
  /** 插件私有密钥保险库：set→secretRef；无明文 get。基础能力，无需声明或授权；系统加密不可用时保存失败。 */
  vault: {
    set(key: string, secret: string): Promise<VaultSetResult>
    has(keyOrRef: string): Promise<boolean>
    remove(keyOrRef: string): Promise<boolean>
  }
  /** User-selected local file handles, isolated to the calling plugin. */
  localFiles: {
    /** Read a chosen file; UTF-8 text or a base64 data URL. Hard limit 32 MiB, two simultaneous reads. */
    read(input: { handleId: string; encoding?: 'text' | 'dataUrl'; maxBytes?: number }): Promise<string>
    pick(options?: LocalFilePickOptions): Promise<LocalFileHandle[]>
    /** The plugin may suggest a filename; omitted/empty uses the native dialog default. */
    pickSave(options?: { defaultName?: string }): Promise<LocalFileHandle | null>
    fromDrop(files: File[]): Promise<LocalFileHandle[]>
    confirmPaths(paths: string[]): Promise<LocalFileHandle[]>
    release(handleIds: string[]): Promise<void>
    imageInbox(action: 'choose' | 'start' | 'stop' | 'revoke' | 'status'): Promise<LocalImageInboxState>
    onInbox(callback: (event: LocalImageInboxEvent) => void): Unsubscribe
    takeInboxImage(token: string): Promise<ImportedPrivateFile>
    list(input: { handleId: string; relativePath?: string }): Promise<{ directory: LocalFileHandle; entries: LocalFileHandle[] }>
    reveal(handleId: string): Promise<boolean>
    /** 用系统默认应用打开授权目标（普通文件或目录）；需亲手操作，拒绝可执行文件与快捷方式。 */
    open(handleId: string): Promise<boolean>
    /** 将授权目标移入系统回收站/废纸篓并吊销相关句柄；需亲手操作，不再额外弹确认框。 */
    trash(handleId: string): Promise<boolean>
    /** 凭可写目录句柄逐个移入系统回收站，最多 500 项。返回成功项在输入中的下标。 */
    trashChildren(entries: { handleId: string; relativePath: string; identity: string }[]): Promise<number[]>
    /**
     * 监听已授权文件或目录，每实例共 8 个。单文件只传 `handleId`，事件只报告该文件名，支持同名原子替换。
     * 目录默认只监听直接子项，可用 `relativePath` 指定子目录。`recursive: true` 递归监听，每实例最多 4 个。
     */
    watch(input: { handleId: string; relativePath?: string; recursive?: boolean }): Promise<{ watchId: string }>
    unwatch(watchId: string): Promise<boolean>
    onWatch(callback: (event: LocalFileWatchEvent) => void): Unsubscribe
    /**
     * 持续目录授权：让用户在原生目录选择框里确认一个目录，授权跨实例、跨重启长期有效。
     * `path` 只是建议，最终以用户选中的为准。会弹系统窗口，需亲手操作。
     * 授权文件系统根目录或 Windows 系统盘时，宿主先弹警告再让用户确认。
     */
    grantDirectory(options?: LocalDirectoryGrantOptions): Promise<LocalDirectoryGrantState>
    /** 查询当前实例的持续目录授权状态。后台也可调用。 */
    directoryGrant(): Promise<LocalDirectoryGrantState>
    /** 撤销持续目录授权并清掉记录；需亲手操作。 */
    revokeDirectory(key?: string): Promise<void>
    /** 查询本插件全部命名目录授权，含离线目录。 */
    directoryGrants(): Promise<LocalDirectoryGrantState[]>
    prepareDrag(input: { handleIds: string[] }): Promise<{ exportId: string }>
    startDrag(exportId: string): Promise<boolean>
    endDrag(): Promise<boolean>
  }
  on(event: string, cb: Listener): void
  off(event: string, cb: Listener): void

  // —— 生命周期（对标 uTools onPluginEnter / onPluginOut）——
  /** 进入插件：首次加载完成后 + 每次 Tab 激活；与 onOut 成对，可 pause/resume */
  onEnter(cb: (event: PluginEnterEvent) => void): Unsubscribe
  /** 退到后台：其它 Tab 成为 active；isKill 恒 false */
  onOut(cb: (event: PluginOutEvent) => void): Unsubscribe
  /** 即将销毁：可在此 flush 草稿；回调返回 Promise 时 preload 等其 settle 再 ack */
  onBeforeSuspend(cb: () => void | Promise<unknown>): Unsubscribe
  /** Explicit activity leases: at most 128 per runtime, 4096 globally; released with the owning runtime. */
  runtime: { acquireActivity(reason?: string): Promise<string>; releaseActivity(token: string): Promise<void> }
  /** Calls the plugin-owned Node backend after explicit backend.node consent. */
  backend: {
    call<T = unknown>(method: string, args?: unknown[], options?: { timeoutMs?: number }): Promise<T>
    stop(): Promise<void>
  }
  /**
   * 本插件声明的常驻服务（`backend.service`）的运行状态。服务不依赖当前页面实例，
   * 状态变化经 `service.changed` 事件推送；没有声明服务时返回 stopped 且 enabled 为 false。
   */
  service: { status(): Promise<import('@shared/types/plugin/backend').PluginServiceStatus> }
  onBeforeClose(cb: (event: PluginBeforeCloseEvent) => void | Promise<unknown>): Unsubscribe
  /** 关闭已开始（best-effort），通常已在 beforeClose 完成清理 */
  onDestroy(cb: () => void): Unsubscribe
  /** 当前插件 id（与 query pid 一致） */
  getPluginId(): string
  /** URL query 中的 code；完整载荷以 onEnter 为准 */
  getEnterCode(): string | undefined
  /**
   * 当前启动方式：quick = Quick 小窗内嵌（小窗适配样式）/ shell = 主窗大窗
   * （桌面适配样式）。初始值来自
   * URL ?mode=，容器迁移时经 mode-change
   * 事件实时更新——插件据此在多套入口样式间切换。
   */
  getLaunchMode(): PluginLaunchMode
  /** 启动方式变更（quick / shell 间迁移，不重载页面）；立即生效后回调 */
  onModeChange(cb: (mode: PluginLaunchMode) => void): Unsubscribe
}
