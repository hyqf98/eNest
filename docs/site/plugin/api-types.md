# TypeScript 类型定义

本页由插件仓库的 `scripts/generate-api-types.mjs` 从壳 preload 与共享类型生成。

安装插件仓库的 `@enest/plugin-sdk`，在项目中加入 `import type {} from '@enest/plugin-sdk'` 即可获得 `window.enest` 类型。

生成：`npm run api:generate -- --host-root /path/to/eNest`；只读校验：`npm run api:check -- --host-root /path/to/eNest`。

类型不授予权限；系统能力仍由主进程验证 manifest、运行实例与用户授权。

```ts
/** Generated from the eNest preload and shared API types. Do not edit. */
export interface EnestPluginApi {
    launcher: {
        authorizeSession(): Promise<boolean>;
        endSession(): Promise<void>;
        showQuick(): Promise<boolean>;
        showWorkspace(): Promise<boolean>;
        pickTarget(): Promise<LauncherTarget | null>;
        activateTarget(id: string): Promise<boolean>;
        forgetTarget(id: string): Promise<void>;
    };
    launch: PluginLaunchApi;
    /** Register exactly the manifest-declared tools after business initialization. */
    mcp: {
        registerHandlers(handlers: McpToolHandlers): Promise<void>;
    };
    setTitle(title: string): Promise<boolean>;
    setIcon(icon: string): Promise<boolean>;
    setBadge(badge: string | number): Promise<boolean>;
    resize(size: {
        width?: number;
        height?: number;
    }): Promise<boolean>;
    /**
     * 上报未保存数据标记（基础能力，无需声明或授权）：编辑时置 true、持久化完成后置 false。
     * 壳子更新重启前的脏检测与一键保存依赖此标记；不上报则视为无未保存数据。
     */
    setDirty(dirty: boolean): Promise<boolean>;
    /**
     * 订阅壳统一通知（ShellNotice 标准信封）：不传 topic 收全量；
     * 传 topic 只收该主题（data 按 ShellNoticeDataMap 收窄）。未知 topic 自动过滤。
     */
    onNotice(cb: (notice: ShellNotice) => void): Unsubscribe;
    onNotice<T extends ShellNoticeTopic>(topic: T, cb: (notice: ShellNotice<T>) => void): Unsubscribe;
    /**
     * 壳请求立即保存数据（save.requested 通知，更新重启 / 退出前触发）：
     * 回调里持久化并返回 Promise，settle 后自动 ack（主进程 deadlineMs 超时兜底）；保存需幂等。
     */
    onSaveRequested(cb: (event: SaveRequestedEvent) => void | Promise<unknown>): Unsubscribe;
    /** UI 命名空间：与 PLUGIN_SPEC 的 enest.ui.* 对齐 */
    ui: {
        /** Classic/orb Tab title, up to 120 characters; empty restores the manifest name. */
        setTitle(title: string): Promise<boolean>;
        /** 1–2 visible Unicode code points, never a URL/path; empty restores the package icon. */
        setIcon(icon: string): Promise<boolean>;
        /** Classic/orb badge: integer 0–999999 or text up to 8 characters; empty clears it. */
        setBadge(badge: string | number): Promise<boolean>;
        /** 兼容尺寸建议接口（CSS px）；Quick 使用固定视口，主窗由用户控制，调用成功不改变窗口尺寸。基础能力，无需声明或授权。 */
        resize(size: {
            width?: number;
            height?: number;
        }): Promise<boolean>;
        /**
         * 兼容内容高度建议（px）；Quick 与主窗均不据此改变窗口尺寸。
         * 基础能力，无需声明或授权。
         */
        setHeight(height: number): Promise<boolean>;
        /** Move this plugin's existing view to the desktop without reloading it. */
        openInShell(): Promise<boolean>;
        /**
         * 把本插件现有视图迁入置顶悬浮窗（不重载、不重建实例）：无标题栏、可拖动、可缩放、
         * 不进任务栏，默认位于其它应用之上。需要 `pin.create` 授权。
         * 布局模式保持 shell；宿主随后推送 placement-change 事件。
         */
        enterFloat(options?: FloatWindowOptions): Promise<boolean>;
        /** 退出悬浮窗，视图迁回主窗 Tab（不重载）；非悬浮挂载时为无操作。 */
        exitFloat(): Promise<boolean>;
        /** 当前挂载位置；事件订阅之外的同步查询入口。 */
        getPlacement(): Promise<PluginPlacementKind>;
        /** 订阅挂载位置变更（shell / quick / detached / float 间迁移，不重载页面）。 */
        onPlacementChange(cb: (event: PluginPlacementChangeEvent) => void): Unsubscribe;
        openSettings(): Promise<boolean>;
        /** Focused editor/terminal/overlay owns keys that Quick otherwise intercepts. */
        setInputContext(context: PluginInputContext): Promise<boolean>;
        focus(): Promise<boolean>;
        /** Return focus to the Quick global search without closing this plugin. */
        focusSearch(): Promise<boolean>;
        /**
         * 提交即收起 Quick 小窗（如回车回贴/复制完成后的「选中即走」）。
         * 仅当本插件正挂载于 Quick 容器时生效，其余容器为无操作；
         * 收起走统一隐藏语义，下次呼出仍恢复本插件。基础能力，无需声明或授权。
         */
        dismissQuick(): Promise<boolean>;
        /**
         * 插件主动让出前台（如开始录屏时切回桌面）：Quick 挂载收起小窗，
         * 主窗挂载最小化主窗。不改变挂载关系，下次唤起恢复本插件视图。
         * 基础 UI 能力，无需声明或授权。
         */
        hide(): Promise<boolean>;
        /** 原生容器中的安全富文本通知；兼容 message/type，不需要额外授权。 */
        toast(payload: PluginToastOptions): Promise<boolean>;
        /** 读取当前主题变量（themeAware 插件可主动拉取） */
        getThemeTokens(): Promise<{
            mode: 'light' | 'dark';
            tokens: PluginThemeTokens;
        }>;
        /** 订阅主题变更；壳子 setTheme / OS 主题切换时推送 */
        onThemeChange(cb: (event: PluginThemeChangeEvent) => void): Unsubscribe;
    };
    /** 水滴屏在屏幕顶部显示消息和活动，空闲时自动隐藏。开关关闭时所有方法拒绝。 */
    droplet: {
        /** 在水滴上显示一条消息；返回消息 id。带 code 时点击会以该功能码打开本插件。 */
        notify(input: DropletNotifyInput): Promise<string>;
        /** 开始一个进行中的活动，常驻显示到结束；返回活动 id。 */
        startActivity(input: DropletActivityInput): Promise<string>;
        /** 更新活动的标题或进度；活动不存在或已结束时返回 false。 */
        updateActivity(id: string, patch: DropletActivityPatch): Promise<boolean>;
        /** 结束活动；带 result 时转成一条完成消息。 */
        endActivity(id: string, result?: DropletActivityResult): Promise<boolean>;
    };
    /** 主题命名空间：enest.theme.getTokens() / register() */
    theme: {
        getTokens(): Promise<{
            mode: 'light' | 'dark';
            tokens: PluginThemeTokens;
        }>;
        /** Phase 1 read-only semantic appearance; home references are availability only. */
        getAppearance(): Promise<ResolvedAppearance>;
        /** Subscribe to semantic appearance changes; returns an unsubscribe function. */
        onAppearanceChange(cb: (appearance: ResolvedAppearance) => void): Unsubscribe;
        /**
         * 注册主题包到壳子设置 → 主题 下拉列表。
         * V1 ThemePack or ThemePackV2; source is host-bound and ignored in requests.
         */
        register(pack: ThemePackRegistrationInput): Promise<unknown>;
    };
    /** Confirm an own, installed and enabled manifest home entry; never activates it. */
    home: {
        register(contribution: HomePageRegistrationInput): Promise<HomePageRegistrationResult>;
    };
    openWith: {
        register(contribution: OpenWithContribution): Promise<void>;
        unregister(id: string): Promise<boolean>;
    };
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
        register(accelerator: string,
        /**
         * label：该快捷键对应的功能名（最多 48 字符）。会显示在宿主「设置 → 快捷键」
         * 及其他插件撞键时的冲突提示里，让用户知道去哪关闭；省略则只显示插件名。
         */
        opts?: {
            label?: string;
        }): Promise<PluginHotkeyRegisterResult>;
        /** 注销本插件已注册的热键；未注册时也返回 ok */
        unregister(accelerator: string): Promise<boolean>;
        /** 订阅热键触发；等价 enest.on('hotkey', cb) */
        onHotkey(cb: (event: PluginHotkeyEvent) => void): Unsubscribe;
    };
    /** 多语言命名空间：读壳子界面语言并订阅变更 */
    i18n: {
        /** 当前壳子语言（settings.general.locale） */
        getLocale(): Promise<AppLocale>;
        /** 订阅语言变更；壳子设置页切换语言时推送 */
        onLocaleChange(cb: (event: PluginLocaleChangeEvent) => void): Unsubscribe;
    };
    /**
     * 贡献点命名空间（插槽化架构）：Quick 搜索 provider 运行时注册与查询回传。
     * 注册后会接收 Quick 全局搜索文本。
     */
    contribute: {
        /** Atomically replace this plugin's durable search directory; no global query access. */
        replaceLaunchIndex(entries: PluginLaunchIndexEntry[]): Promise<{
            revision: number;
        }>;
        launchIndexState(): Promise<PluginLaunchIndexState>;
        markLaunchIndexDirty(): Promise<void>;
        /**
         * 注册 Quick 搜索 provider：注册后壳子搜索时推送 quick-query 事件，
         * 插件在 onQuickQuery 回调中计算结果并 respondQuickQuery 回传（500ms 超时丢弃）。
         */
        registerQuickProvider(meta: PluginQuickProviderMeta): Promise<{
            ok: true;
        } | {
            ok: false;
            error?: string;
        }>;
        /** 注销本插件的某个 provider */
        unregisterQuickProvider(providerId: string): Promise<boolean>;
        /** 订阅 Quick 搜索查询；等价 enest.on('quick-query', cb) */
        onQuickQuery(cb: (event: PluginQuickQueryEvent) => void): Unsubscribe;
        /** 回传查询结果（reqId 来自 onQuickQuery；items 为命令项数组） */
        respondQuickQuery(reqId: string, items: PluginQuickQueryItem[]): Promise<boolean>;
    };
    /**
     * 托盘贡献的运行时入口。菜单项与卡片在清单里声明（contributes.trayMenu / trayCards），
     * 这里只负责运行时状态；基础能力，无需声明或授权。
     */
    tray: {
        /**
         * 改写本插件某个菜单项的文案或勾选状态；只对清单里已声明的 id 生效。
         * 插件实例退役后状态不保留，重新打开时回到清单声明。
         */
        setMenuState(id: string, state: {
            label?: string;
            labels?: TrayLocalizedText;
            checked?: boolean;
        }): Promise<boolean>;
        /** 改托盘图标的悬停提示；最长 64 个字符，空串恢复默认。多个插件同时设置时以后写为准。 */
        setToolTip(text: string): Promise<boolean>;
        /** 订阅托盘动作：用户点击菜单项，或卡片请求打开主界面；等价 enest.on('tray-action', cb) */
        onAction(cb: (event: PluginTrayActionEvent) => void): Unsubscribe;
        /** 订阅卡片查询：面板打开时宿主请本插件提供卡片内容；等价 enest.on('tray-card-query', cb) */
        onCardQuery(cb: (event: PluginTrayCardQueryEvent) => void): Unsubscribe;
        /** 回传卡片内容（reqId 来自 onCardQuery）；宿主原样转给卡片页面，超过 256KB 拒收。 */
        respondCard(reqId: string, data: unknown): Promise<boolean>;
    };
    settings: {
        register(section: SettingsSectionContribution): Promise<boolean>;
        get(key: string): Promise<unknown>;
        set(key: string, value: unknown): Promise<boolean>;
        onChange(cb: (event: {
            key: string;
            value: unknown;
        }) => void): Unsubscribe;
    };
    quickInput: {
        configure(config: QuickInputConfig): Promise<boolean>;
        release(): Promise<boolean>;
        escape(): Promise<boolean>;
        /** 读取本次 Quick 打开注入的输入上下文（文本/图片 dataUrl/只读文件句柄）；无则 null */
        readContext(): Promise<QuickEnterInput | null>;
        onChange(cb: (value: string) => void): Unsubscribe;
        onAction(cb: (action: QuickInputAction) => void): Unsubscribe;
    };
    deadlineTasks: {
        start(input: DeadlineTaskStart): Promise<DeadlineTaskSnapshot>;
        get(id: string): Promise<DeadlineTaskSnapshot>;
        pause(id: string): Promise<DeadlineTaskSnapshot>;
        resume(id: string): Promise<DeadlineTaskSnapshot>;
        skip(id: string): Promise<DeadlineTaskSnapshot>;
        cancel(id: string): Promise<DeadlineTaskSnapshot>;
        onChange(cb: (event: {
            taskId: string;
        }) => void): Unsubscribe;
    };
    storage: PluginStorageApi;
    background: {
        call<T = unknown>(method: string, args?: unknown[], options?: {
            timeoutMs?: number;
        }): Promise<T>;
    };
    auxiliary: AuxiliaryApi;
    files: {
        stream: FileStreamsApi;
    };
    clipboard: {
        capabilities(): Promise<ClipboardCapabilities>;
        requestPermission(): Promise<ClipboardCapabilities>;
        readText(): Promise<string>;
        /** Host writes never feed back into the native change observer. */
        writeText(text: string, options?: {
            excludeFromHistory?: boolean;
        }): Promise<boolean>;
        readImage(): Promise<{
            dataUrl: string;
            width: number;
            height: number;
        } | null>;
        writeImage(dataUrl: string): Promise<boolean>;
        writeFiles(paths: string[]): Promise<boolean>;
        paste(): Promise<{
            pasted: boolean;
            reason?: string;
        }>;
        /** Unknown paths are not inspected; only previously user-granted targets have existence data. */
        inspectFiles(paths: string[]): Promise<ClipboardFileInspection[]>;
        /** Opens a native target-confirmation dialog before revealing the selected path. */
        revealFile(path: string): Promise<boolean>;
    };
    screen: {
        capture(opts?: {
            displayId?: number;
            bounds?: ScreenBounds;
        }): Promise<ScreenCaptureResult>;
        displays(): Promise<CaptureDisplay[]>;
        /** 截图选区的吸附候选（目标屏上各窗口的可见矩形）。不支持枚举的平台返回空数组。 */
        windows(displayId?: number): Promise<ScreenWindowCandidate[]>;
    };
    net: {
        /**
         * 受控 HTTP(S) 请求：GET/POST/PUT/PATCH/DELETE/HEAD；明文 http 需 manifest
         * `net.allowInsecure`。stream:true 时立即返回元信息，响应体经 net.chunk
         * 分片推送（上限 32MB）；text/event-stream 按 data: 行转发。
         */
        fetch(req: {
            url: string;
            method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
            headers?: Record<string, string>;
            body?: string;
            /** 二进制请求体（base64）：优先于 body，解码后原样发送（multipart 上传等场景，≤8MB） */
            bodyBase64?: string;
            /** 鉴权注入：主进程从本插件 vault 解引用后写入请求头，密钥不回到页面 */
            auth?: {
                secretRef: string;
                header?: string;
                scheme?: 'bearer' | 'raw';
            };
            timeoutMs?: number;
            /** 流式响应 / SSE 模式（分片走 onChunk） */
            stream?: boolean;
        }): Promise<NetFetchResult>;
        websocket: {
            connect(input: {
                url: string;
                protocols?: string[];
            }): Promise<{
                socketId: string;
            }>;
            send(socketId: string, data: string, binary?: boolean): Promise<{
                sent: number;
            }>;
            close(socketId: string): Promise<boolean>;
            /** Binary messages carry base64 data; text messages carry UTF-8 text. */
            onMessage(cb: (event: {
                socketId: string;
                data: string;
                binary: boolean;
            }) => void): Unsubscribe;
            onClose(cb: (event: {
                socketId: string;
                code: number;
                reason: string;
            }) => void): Unsubscribe;
        };
        socket: {
            /**
             * 建立出站 TCP / TLS 连接（仅 outgoing）。host 可为 127.0.0.1 衔接
             * 插件私有后端打开的本地隧道口。
             */
            connect(input: {
                sessionId?: string;
                host: string;
                port: number;
                tls?: boolean;
                timeoutMs?: number;
            }): Promise<NetSocketHandle>;
            /** 默认 UTF-8 文本；二进制须显式指定 base64。受 1MB/s 令牌桶限速。 */
            send(socketId: string, data: string, encoding?: 'utf8' | 'base64'): Promise<{
                sent: number;
            }>;
            /** 关闭连接（插件侧主动关闭；插件关闭时宿主自动释放） */
            close(socketId: string): Promise<boolean>;
            /** 本插件全部 socket 概览（含 ws 桥端口） */
            list(): Promise<NetSocketListItem[]>;
            /**
             * 为已连接 socket 起本地 WebSocket 桥（仅 127.0.0.1 随机端口，
             * 一次性 token）：插件页内 new WebSocket(url) 直连该 TCP 流的
             * 双向二进制通道（noVNC / ironrdp-wasm 场景，避免逐帧 IPC）。
             */
            serveWs(socketId: string): Promise<NetWsEndpoint>;
        };
        /** 订阅 socket 数据分片（base64）；等价 enest.on('net.data') */
        onNetData(cb: (event: NetDataEvent) => void): Unsubscribe;
        /** 订阅 socket 关闭；等价 enest.on('net.close') */
        onNetClose(cb: (event: NetCloseEvent) => void): Unsubscribe;
        /** 订阅 fetch 流式分片 / SSE data 行；等价 enest.on('net.chunk') */
        onChunk(cb: (event: NetChunkEvent) => void): Unsubscribe;
    };
    /**
     * 本地文件改名：仅对 localFiles 句柄白名单内文件做同目录改名；
     * newName 必须是纯文件名（禁路径分隔符 / .. / 盘符）。
     */
    fs: {
        /** 单文件改名；返回 { oldName, newName } */
        rename(input: {
            handleId: string;
            newName: string;
        }): Promise<{
            handleId: string;
            oldName: string;
            newName: string;
        }>;
        /** 批量改名；必须 confirmed: true（危险操作二次确认）；逐项返回 ok/error */
        renameBatch(input: {
            items: Array<{
                handleId: string;
                newName: string;
            }>;
            confirmed?: boolean;
        }): Promise<{
            results: Array<{
                handleId: string;
                oldName: string;
                newName: string;
                ok: boolean;
                error?: string;
            }>;
            succeeded: number;
            failed: number;
        }>;
    };
    /** 本机进程、端口与 CPU 查看（sys.inspect，1s 缓存）/ 终止（sys.control） */
    sys: {
        processes(): Promise<SysProcessInfo[]>;
        ports(): Promise<SysPortInfo[]>;
        cpuUsage(): Promise<number | null>;
        /**
         * 结束进程：执行前有宿主原生确认（保护壳子进程、父进程与 PID 1）。
         * signal：TERM（缺省）/ KILL / INT。
         */
        kill(pid: number, opts?: {
            signal?: 'TERM' | 'KILL' | 'INT';
            confirmed?: boolean;
        }): Promise<boolean>;
    };
    /**
     * 系统权限（屏幕录制、辅助功能、麦克风、摄像头、通知）。
     * 系统授权由 macOS/Windows 直接管，插件只能查询状态和发起引导，不能代替用户点「允许」。
     */
    permission: SystemPermissionApi;
    shell: {
        saveFile(input: {
            defaultName: string;
            dataUrl: string;
        }): Promise<PluginFileSaveResult | null>;
        openExternal(url: string): Promise<boolean>;
        /**
         * 在应用内窗口登录外部站点（站点必须先在清单 `net.loginOrigins` 里声明）。
         * 窗口里加载 `url`，用户登录；主框架到达 `successUrlPrefix` 开头的地址即成功，
         * 这次会话的全部 cookie 交回本页面。用户中途关窗时 `ok` 为 false。
         */
        login(request: WebLoginRequest): Promise<WebLoginResult>;
        saveTextFile(payload: {
            defaultName?: string;
            filename?: string;
            content: string;
        }): Promise<{
            ok: boolean;
            path: string;
        } | null>;
        /**
         * 统一路径解析：把 `~/x`、`./x`、裸相对路径与绝对路径归一成绝对路径。
         * 只做词法归一与存在性探测，不授予读写权限（真实文件访问仍需 localFiles 句柄）。
         */
        resolvePath(input: PluginPathResolveInput): Promise<PluginPathResolveResult>;
    };
    notify(payload: {
        title?: string;
        body?: string;
    }): Promise<boolean>;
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
        write(payload: {
            level: LogLevel;
            source?: string;
            message: string;
        }): Promise<boolean>;
    };
    /** 插件私有密钥保险库：set→secretRef；无明文 get。基础能力，无需声明或授权；系统加密不可用时保存失败。 */
    vault: {
        set(key: string, secret: string): Promise<VaultSetResult>;
        has(keyOrRef: string): Promise<boolean>;
        remove(keyOrRef: string): Promise<boolean>;
    };
    /** User-selected local file handles, isolated to the calling plugin. */
    localFiles: {
        /** Read a chosen file; UTF-8 text or a base64 data URL. Hard limit 32 MiB, two simultaneous reads. */
        read(input: {
            handleId: string;
            encoding?: 'text' | 'dataUrl';
            maxBytes?: number;
        }): Promise<string>;
        pick(options?: LocalFilePickOptions): Promise<LocalFileHandle[]>;
        /** The plugin may suggest a filename; omitted/empty uses the native dialog default. */
        pickSave(options?: {
            defaultName?: string;
        }): Promise<LocalFileHandle | null>;
        fromDrop(files: File[]): Promise<LocalFileHandle[]>;
        confirmPaths(paths: string[]): Promise<LocalFileHandle[]>;
        release(handleIds: string[]): Promise<void>;
        imageInbox(action: 'choose' | 'start' | 'stop' | 'revoke' | 'status'): Promise<LocalImageInboxState>;
        onInbox(callback: (event: LocalImageInboxEvent) => void): Unsubscribe;
        takeInboxImage(token: string): Promise<ImportedPrivateFile>;
        list(input: {
            handleId: string;
            relativePath?: string;
        }): Promise<{
            directory: LocalFileHandle;
            entries: LocalFileHandle[];
        }>;
        reveal(handleId: string): Promise<boolean>;
        /** 用系统默认应用打开授权目标（普通文件或目录）；需亲手操作，拒绝可执行文件与快捷方式。 */
        open(handleId: string): Promise<boolean>;
        /** 将授权目标移入系统回收站/废纸篓并吊销相关句柄；需亲手操作，不再额外弹确认框。 */
        trash(handleId: string): Promise<boolean>;
        /** 凭可写目录句柄逐个移入系统回收站，最多 500 项。返回成功项在输入中的下标。 */
        trashChildren(entries: {
            handleId: string;
            relativePath: string;
            identity: string;
        }[]): Promise<number[]>;
        /**
         * 监听已授权文件或目录，每实例共 8 个。单文件只传 `handleId`，事件只报告该文件名，支持同名原子替换。
         * 目录默认只监听直接子项，可用 `relativePath` 指定子目录。`recursive: true` 递归监听，每实例最多 4 个。
         */
        watch(input: {
            handleId: string;
            relativePath?: string;
            recursive?: boolean;
        }): Promise<{
            watchId: string;
        }>;
        unwatch(watchId: string): Promise<boolean>;
        onWatch(callback: (event: LocalFileWatchEvent) => void): Unsubscribe;
        /**
         * 持续目录授权：让用户在原生目录选择框里确认一个目录，授权跨实例、跨重启长期有效。
         * `path` 只是建议，最终以用户选中的为准。会弹系统窗口，需亲手操作。
         * 授权文件系统根目录或 Windows 系统盘时，宿主先弹警告再让用户确认。
         */
        grantDirectory(options?: LocalDirectoryGrantOptions): Promise<LocalDirectoryGrantState>;
        /** 查询当前实例的持续目录授权状态。后台也可调用。 */
        directoryGrant(): Promise<LocalDirectoryGrantState>;
        /** 撤销持续目录授权并清掉记录；需亲手操作。 */
        revokeDirectory(key?: string): Promise<void>;
        /** 查询本插件全部命名目录授权，含离线目录。 */
        directoryGrants(): Promise<LocalDirectoryGrantState[]>;
        prepareDrag(input: {
            handleIds: string[];
        }): Promise<{
            exportId: string;
        }>;
        startDrag(exportId: string): Promise<boolean>;
        endDrag(): Promise<boolean>;
    };
    on(event: string, cb: Listener): void;
    off(event: string, cb: Listener): void;
    // —— 生命周期（对标 uTools onPluginEnter / onPluginOut）——
    /** 进入插件：首次加载完成后 + 每次 Tab 激活；与 onOut 成对，可 pause/resume */
    onEnter(cb: (event: PluginEnterEvent) => void): Unsubscribe;
    /** 退到后台：其它 Tab 成为 active；isKill 恒 false */
    onOut(cb: (event: PluginOutEvent) => void): Unsubscribe;
    /** 即将销毁：可在此 flush 草稿；回调返回 Promise 时 preload 等其 settle 再 ack */
    onBeforeSuspend(cb: () => void | Promise<unknown>): Unsubscribe;
    /** Explicit activity leases: at most 128 per runtime, 4096 globally; released with the owning runtime. */
    runtime: {
        acquireActivity(reason?: string): Promise<string>;
        releaseActivity(token: string): Promise<void>;
    };
    /** Calls the plugin-owned Node backend after explicit backend.node consent. */
    backend: {
        call<T = unknown>(method: string, args?: unknown[], options?: {
            timeoutMs?: number;
        }): Promise<T>;
        stop(): Promise<void>;
    };
    /**
     * 本插件声明的常驻服务（`backend.service`）的运行状态。服务不依赖当前页面实例，
     * 状态变化经 `service.changed` 事件推送；没有声明服务时返回 stopped 且 enabled 为 false。
     */
    service: {
        status(): Promise<PluginServiceStatus>;
    };
    onBeforeClose(cb: (event: PluginBeforeCloseEvent) => void | Promise<unknown>): Unsubscribe;
    /** 关闭已开始（best-effort），通常已在 beforeClose 完成清理 */
    onDestroy(cb: () => void): Unsubscribe;
    /** 当前插件 id（与 query pid 一致） */
    getPluginId(): string;
    /** URL query 中的 code；完整载荷以 onEnter 为准 */
    getEnterCode(): string | undefined;
    /**
     * 当前启动方式：quick = Quick 小窗内嵌（小窗适配样式）/ shell = 主窗大窗
     * （桌面适配样式）。初始值来自
     * URL ?mode=，容器迁移时经 mode-change
     * 事件实时更新——插件据此在多套入口样式间切换。
     */
    getLaunchMode(): PluginLaunchMode;
    /** 启动方式变更（quick / shell 间迁移，不重载页面）；立即生效后回调 */
    onModeChange(cb: (mode: PluginLaunchMode) => void): Unsubscribe;
}

/** Present only in a dedicated Home WebContentsView, never an ordinary business plugin. */
export interface EnestHomeApi extends WorkspaceCatalogReader {
    ready(payload?: HomeReadyPayload): Promise<void>;
    ackNavigation(payload: WorkspaceNavigationAck): Promise<void>;
    getAppearance(): Promise<HomeAppearanceSnapshot>;
    getConfig(): Promise<HomeRuntimeConfig>;
    search(request: HomeSearchRequest): Promise<HomeSearchResult>;
    openFileSearch?(): Promise<boolean>;
    action(request: HomeAction): Promise<HomeActionResponse>;
    /** 请求宿主展开安装管理面板；面板内容由宿主持有，首页不读安装记录。 */
    openInstallPanel?(): void;
    /** 启动或重载时读取宿主的插件会话，后续变化通过 onTabs 下发。 */
    getTabs(): Promise<HomeTabsSnapshot>;
    onTabs(listener: (payload: HomeTabsSnapshot) => void): () => void;
    onAppearance(listener: (payload: HomeAppearanceSnapshot) => void): () => void;
    onCommand(listener: (payload: HomeCommand) => void): () => void;
}

/** The full workspace bridge. enestHome remains an alias for existing providers. */
export type EnestWorkspaceApi = EnestHomeApi;

/** 仅隔离的 Quick 主题页可用，普通插件页没有此接口。 */
export interface EnestQuickApi {
    ready(): void;
    getState(): Promise<QuickThemeSnapshot>;
    onState(listener: (state: QuickThemeSnapshot) => void): () => void;
    onFocus(listener: (request: {
        selectAll: boolean;
    }) => void): () => void;
    action(action: QuickThemeAction): Promise<QuickThemeActionResult>;
    state: {
        read(): Promise<QuickStateSnapshot>;
        write(value: unknown, expectedRevision: number): Promise<QuickStateSnapshot>;
    };
}

export interface ThemeChromeApi {
    getSnapshot(): Promise<ThemeChromeSnapshot>;
    onSnapshot(listener: (snapshot: ThemeChromeSnapshot) => void): () => void;
    dispatch(action: ThemeChromeAction): Promise<void>;
    /** 首帧可用后才确认就绪；收到回执前宿主保留内置控件兜底。 */
    ready(): Promise<void>;
}

/** 隔离设置页只读宿主公布的字段描述并请求操作，不接触原始设置、授权或账号凭据。 */
export interface EnestSettingsApi {
    ready(): void;
    getState(): Promise<ThemeSettingsSnapshot>;
    onState(listener: (snapshot: ThemeSettingsSnapshot) => void): () => void;
    action(action: ThemeSettingsAction): Promise<ThemeSettingsActionResult>;
}

export interface PluginBackgroundBridge {
    host: PluginBackgroundHost;
    /** 每个文档只注册一次；处理器完成或失败后才会发送操作回执。 */
    register(handlers: PluginBackgroundHandlers): void;
}

export interface AuxiliaryPageApi {
    /** 当前客户区的 DIP 矩形；只在原生用户点击或键盘激活期间调用。 */
    placeWidget(rect: DesktopDipBounds): Promise<WidgetPlacementResult>;
    setHitRegions(regions: DesktopDipBounds[]): Promise<void>;
    fromDrop(files?: File[]): Promise<LocalFileHandle[]>;
    resourceUrl(key: string): string;
    prepareDrag(key: string): Promise<void>;
    startDrag(key: string): Promise<boolean>;
    getContext(): Promise<AuxiliaryContext>;
    onMessage(callback: (data: unknown) => void): () => void;
    post(data: unknown): Promise<void>;
    close(): Promise<void>;
}

export interface McpToolDeclaration {
    id: string;
    description: string;
    inputSchema: McpJsonSchema;
    title?: string;
    outputSchema?: McpJsonSchema;
    annotations?: McpToolAnnotations;
}

/** 工具声明、调用和回执共用的 MCP 协议，不依赖 Electron 或 MCP SDK 的运行时。 */
export type McpErrorCode = 'busy' | 'permission-denied' | 'interaction-required' | 'not-found' | 'invalid-arguments' | 'not-ready' | 'timeout' | 'cancelled' | 'unavailable' | 'internal-error' | 'result-too-large';

/**
 * 「打开方式」贡献（contributes.openWith 或 enest.openWith.register）。
 * 插件只登记能处理的扩展名 / MIME / URL scheme，系统注册与文件→插件
 * 路由由壳统一负责（插件是壳内视图，OS 关联目标只能是 eNest 本体）。
 * 打开时壳以 enter.code='open-file'|'open-url' + payload{paths,url} 唤起插件。
 */
export interface OpenWithContribution {
    id: string;
    /** 设置页里这条声明的显示名（如「SQL 脚本」）；缺省回退为扩展名列表 */
    label?: string;
    /** 小写、不含点的文件扩展名，如 'md' */
    extensions?: string[];
    /** MIME 类型，如 'text/markdown' */
    mimeTypes?: string[];
    /** URL scheme，小写不含 ://，如 'enest-md'；保留字 enest/http/https/file 与跨插件重复拒绝 */
    schemes?: string[];
    /** macOS CFBundleDocumentTypes 语义 */
    role?: 'Editor' | 'Viewer' | 'Browser';
    /** 贡献点 schema 版本；缺省视为当前版本 */
    schemaVersion?: string;
}

/**
 * 进入载荷（壳 → 插件）：双击文件 / 点击链接命中路由后，壳以
 * enter.code='open-file'|'open-url'、payload=OpenWithEnterPayload 唤起插件。
 */
export interface OpenWithEnterPayload {
    /** 绝对路径列表（展示用）；同类型多文件合并为一次进入 */
    paths?: string[];
    /** 宿主签发的只读文件句柄（插件经 localFiles.read 读取，不能拿裸路径绕开授权） */
    handles?: LocalFileHandle[];
    /** open-url 时的完整 URL */
    url?: string;
}

export interface PluginFeature {
    code: string;
    title?: string;
    explain?: string;
    cmds: PluginFeatureCommand[];
    /** Omitted: an unrestricted over declaration enables compatible prefix input; other names stay unchanged. */
    input?: PluginFeatureInput;
    activation?: PluginFeatureActivation;
    /** 只从原生小组件选择器执行；须声明 command activation，cmds 留空。 */
    widget?: true;
}

/** 宿主启动受信后端时提供的上下文；原生路径不经普通插件页的桥暴露。 */
export interface PluginBackendContext {
    protocolVersion: 1;
    pluginId: string;
    appDataPath: string;
    /** 当前插件各实例和常驻服务共享的私有后端目录。旧宿主可能缺失。 */
    pluginDataPath?: string;
    allowLegacyHomeMigration?: boolean;
    packagePath: string;
    appExecPath: string;
    pageOrigin: string | null;
    extensionRoot: string;
    /** `service` 表示这次进程是声明的常驻服务：没有页面实例，wcId 恒为 0。缺省为页面实例后端。 */
    mode?: 'service';
}

export interface WidgetActivationPayload {
    widgetPlacement: WidgetPlacement;
}

/**
 * 插件声明的默认全局快捷键。用户在「设置 → 快捷键」里可以开关每一条，
 * 但不能删除：manifest 声明是这条绑定的所有权来源，删掉会在下次扫描时重新播种。
 * 与用户在设置里手动新建的绑定不同，这里不需要插件声明 `hotkey` 权限——
 * 注册、冲突探测和回滚都由宿主统一处理。
 */
export interface PluginShortcutContribution {
    /** 插件内唯一；与 pluginId 一起构成绑定 id。 */
    id: string;
    /** 功能名，最多 48 字符；显示在设置页和冲突提示里。 */
    label: string;
    /** Electron accelerator；无修饰键会被拒绝，避免吞掉普通打字。 */
    accelerator: string;
    /** 触发后把小窗口还是主窗口带到前台。 */
    mode: 'quick' | 'shell';
    /** 触发后透传给插件的 feature code；缺省走插件的默认入口。 */
    code?: string;
    /** 仅原生按键触发时直接执行该功能，不打开插件视图。 */
    activation?: 'command';
    /** 首次登记是否启用，默认启用；用户修改后的设置优先。 */
    enabled?: boolean;
    /** 按键时预取静帧，或允许本屏一次选区确认后取流、直接取流。 */
    screen?: 'snapshot' | 'select-stream' | 'stream';
}

/**
 * 托盘右键菜单项（manifest.contributes.trayMenu）。菜单由宿主绘制，插件只提供文案；
 * 点击后宿主以命令激活唤起插件并下发 code。菜单项与卡片共用同一组配额上限。
 */
export interface TrayMenuContribution {
    /** 插件内唯一。 */
    id: string;
    /** 默认文案（中文）。 */
    label: string;
    /** 按语言码覆盖文案。 */
    labels?: TrayLocalizedText;
    /** 可切换项：点击后宿主自动翻转勾选状态。 */
    toggle?: boolean;
    /** 点击后传给插件的功能码，必须是 activation.type=command 的功能。 */
    code: string;
    /** 贡献点 schema 版本；缺省视为当前版本 */
    schemaVersion?: string;
}

/**
 * 托盘卡片（manifest.contributes.trayCards）。卡片页面是插件包内的隔离文档，
 * 由宿主限定最大宽高并渲染；数据由插件页面经宿主的查询往返提供。
 */
export interface TrayCardContribution {
    /** 插件内唯一。 */
    id: string;
    /** 默认标题（中文），加载中与出错时显示。 */
    title: string;
    /** 按语言码覆盖标题。 */
    titles?: TrayLocalizedText;
    /** 包内 HTML 入口，必须位于 assets/ 下。 */
    file: string;
    /** 打开面板时唤起插件用的功能码，必须是 activation.type=command 的功能。 */
    code: string;
    /** 面板打开期间自动刷新间隔，3000–60000 毫秒。省略则只在首次就绪时请求。 */
    refreshIntervalMs?: number;
    /** half 可与另一张半宽卡片并排，缺省或落单时占满一行。 */
    width?: 'half' | 'full';
    /** 贡献点 schema 版本；缺省视为当前版本 */
    schemaVersion?: string;
}

/** 隔离卡片页可用的桥；运行在不可信页面，没有 IPC 权限。 */
export interface EnestTrayCardApi {
    /** 握手：告诉宿主桥已就绪。必须在监听都注册完之后调用，只生效一次。 */
    ready(): void;
    /** 上报页面自然高度；宿主据此定卡片在面板里占的高度，上限由宿主决定。 */
    setHeight(height: number): void;
    /** 宿主送来了这张卡片的内容；data 为 null 表示本次取不到。 */
    onData(listener: (reqId: string, data: unknown) => void): () => void;
    /** 请求打开插件主界面，宿主会收起面板；code 必须是该插件声明过的命令功能码，缺省用卡片自己的 code。 */
    open(options?: {
        code?: string;
    }): Promise<TrayPanelResult>;
    /** 当前主题；握手后才有值。 */
    theme(): TrayCardTheme | null;
    onTheme(listener: (theme: TrayCardTheme) => void): () => void;
}

/** V2 以各模式和设置声明为准；保留 V1 字段供旧消费者读取。 */
export interface ThemePackV2 extends ThemePack {
    schemaVersion: 2;
    version: number;
    description?: string;
    /** English pack name; the host falls back to `name` when absent. */
    nameEn?: string;
    /** English pack description; falls back to `description` when absent. */
    descriptionEn?: string;
    variants: Record<AppearanceColorMode, ThemeVariant>;
    settings: ThemeSettingsSchema;
    /** Extra atmosphere presets usable from `background.palette`; ids never shadow host presets. */
    palettes?: ThemeBackgroundPaletteDeclaration[];
    /** Omission uses the built-in workspace; a supplied provider must support Workspace V1. */
    home?: ThemeHomeReference;
    /** Isolated Quick presentation. Omission keeps the host's built-in launcher. */
    quick?: ThemeQuickReference;
    /** Optional sandboxed navigation renderers. The host retains geometry and lifecycle. */
    chrome?: ThemeChromeReference;
    /** Optional isolated settings presentation; protected actions stay native. */
    settingsPage?: ThemeSettingsReference;
}

export interface ResolvedAppearance {
    version: 2;
    revision: number;
    theme: ThemeIdentity & {
        name: string;
        version: number;
        legacy: boolean;
    };
    requestedMode: ThemeMode;
    mode: AppearanceColorMode;
    tokens: Record<string, string>;
    fonts: AppearanceFonts;
    components: AppearanceComponents;
    background: AppearanceBackground;
    splash: AppearanceSplash;
    layout: AppearanceLayout;
    notifications: ThemeNotificationStyle;
    animation: AppearanceAnimation;
    home: ThemeHomeReference;
    quick?: ThemeQuickReference;
    chrome?: ThemeChromeReference;
    settingsPage?: ThemeSettingsReference;
    diagnostics: AppearanceDiagnostic[];
    /** Host-owned public font handles; no local paths or custom-font metadata. */
    resources?: {
        fonts: Array<{
            family: string;
            url: string;
        }>;
    };
}

export interface AuxiliaryApi {
    open(options: AuxiliaryOpen): Promise<{
        windowId: string;
    }>;
    send(windowId: string, data: unknown, options?: AuxiliaryUpdate): Promise<void>;
    close(windowId: string): Promise<boolean>;
    list(): Promise<Array<{
        windowId: string;
        entry: string;
    }>>;
}

/** 受限游标用于恢复任务进度，也允许插件导入自己过去的暂停状态。 */
export interface DeadlineTaskStart extends DeadlineTaskPlan {
    paused?: boolean;
    cursor?: {
        stepIndex: number;
        iteration: number;
        remainingMs: number;
        startedAt?: number | null;
    };
}

export interface DeadlineTaskSnapshot {
    task: DeadlineTaskState | null;
    receipts: DeadlineTaskReceipt[];
}

/** 插件能提交给宿主的内容；字段在服务层逐项校验，不接受透传对象。 */
export interface DropletNotifyInput {
    title: string;
    body?: string;
    level?: DropletLevel;
    /** 点击时以这个功能码打开本插件；必须是本插件声明过的命令功能。 */
    code?: string;
    icon?: DropletIcon;
}

export interface DropletActivityInput {
    title: string;
    /** 0 到 1；不传表示不确定进度。 */
    progress?: number;
    code?: string;
    icon?: DropletIcon;
}

export interface DropletActivityPatch {
    title?: string;
    /** 0 到 1；传 null 表示改回不确定进度。 */
    progress?: number | null;
}

export interface DropletActivityResult {
    title: string;
}

export interface FileStreamsApi {
    open(options: FileStreamOpen): Promise<{
        streamId: string;
    }>;
    write(streamId: string, sequence: number, bytes: ArrayBuffer): Promise<void>;
    finish(streamId: string): Promise<FileStreamResult>;
    abort(streamId: string): Promise<boolean>;
}

export interface ImportedPrivateFile {
    id: string;
    name: string;
    size: number;
    hash: string;
}

/** Runtime registration confirms an exact manifest declaration; source is host-bound. */
export type HomePageRegistrationInput = Omit<HomePageContribution, 'source'> & {
    source?: string;
};

export type HomePageRegistrationResult = {
    ok: true;
    contribution: HomePageContribution;
} | {
    ok: false;
    error: string;
};

/** 句柄只授予当前插件访问用户已选择的本地目标；`displayPath` 不构成授权。 */
export interface LocalFileHandle {
    id: string;
    name: string;
    kind: 'file' | 'directory';
    size: number;
    displayPath: string;
}

export interface LocalFilePickOptions {
    kind?: 'file' | 'directory' | 'any';
    multiple?: boolean;
    /** 默认只读；写入能力由用户在选择目标时单独授权。 */
    access?: 'read' | 'write';
}

export type PluginInputContext = 'workbench' | 'terminal' | 'editor' | 'overlay';

/** 用户选定的单层新图片收件目录；路径及身份只保存在本机宿主。 */
export interface LocalImageInboxState {
    name: string | null;
    active: boolean;
}

export type LocalImageInboxEvent = {
    token: string;
    name: string;
} | {
    error: string;
};

/**
 * 持续目录授权的申请选项。`path` 只是插件给用户的建议，不构成授权：
 * 最终授权的是用户在原生目录选择框里确认的目录。`access` 默认只读。
 */
export interface LocalDirectoryGrantOptions {
    /** 独立授权槽，1～48 位英文字母、数字、短横线或下划线。省略时使用原来的单目录授权。 */
    key?: string;
    /** 建议授权的绝对路径，选择框会预定位到这里 */
    path?: string;
    /** 默认只读；`write` 由用户在选择框标题里单独看到并确认 */
    access?: 'read' | 'write';
    /** 插件说明用途，显示在确认框里 */
    purpose?: string;
}

/** 持续目录授权的当前状态。`path` 只用于显示，不构成授权。 */
export interface LocalDirectoryGrantState {
    /** 命名授权通过 directory-grant:<key> 引用，真实句柄只存在于当前运行实例。 */
    key?: string;
    /** 已授权目录的绝对路径；未授权时为 null */
    path: string | null;
    writable: boolean;
    /** 本实例里是否已能通过 `list` 读取；目录被替换或不可读时为 false */
    active: boolean;
}

/** 已授权目标的只读监听事件。文件事件的 `relativePath` 只含该文件名。
 *  目录事件默认只含直接子项名，递归时是相对被监听目录的 `/` 分隔相对路径。 */
export type LocalFileWatchEvent = {
    watchId: string;
    kind: 'changed' | 'created' | 'removed' | 'overflow';
    relativePath?: string;
} | {
    watchId: string;
    kind: 'closed';
    reason: 'released' | 'changed' | 'closed';
};

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type McpToolHandlers = Record<string, McpToolHandler>;

/**
 * v1 已注册 topic → data 类型映射。
 * 扩展约定：topic 命名 `<域>.<节点>`；新增关键节点在此追加条目，
 * 并同步 docs/site/plugin/api.md 的「壳通知」topic 表。
 */
export interface ShellNoticeDataMap {
    /** 检查到新版本（尚未下载） */
    'update.available': {
        currentVersion: string;
        latestVersion: string;
    };
    /** 更新包下载完成，可安装 */
    'update.downloaded': {
        version: string;
    };
    /** 即将退出并安装（最后保存机会；随后 before-quit / beforeClose 还会各来一次） */
    'update.installing': {
        version: string;
    };
    /** 检查 / 下载 / 安装出错 */
    'update.error': {
        message: string;
    };
    /**
     * 壳请求插件立即保存数据（更新重启 / 退出前 / 手触发）。
     * 插件在 enest.onSaveRequested 回调里持久化并返回 Promise；
     * Promise settle 后 preload 自动 ack，主进程等待（超时兜底）。
     */
    'save.requested': {
        reason: ShellSaveReason;
        operationId: string;
        deadlineMs: number;
    };
    /** 应用即将退出（before-quit；插件随后还会收到 beforeClose(app-quit)） */
    'app.before-quit': {
        reason: string;
    };
    /** 主题 / 字体 / 动画档变更（theme 细节另见 theme-change 事件） */
    'appearance.changed': {
        kind: ShellAppearanceKind;
    };
}

/** topic 字面量联合（新增 DataMap 条目后自动收窄） */
export type ShellNoticeTopic = keyof ShellNoticeDataMap;

/** 壳统一通知信封（v1） */
export interface ShellNotice<T extends ShellNoticeTopic = ShellNoticeTopic> {
    /** 信封结构版本；插件遇到不认识的版本应忽略该通知 */
    v: 1;
    /** 会话内单调递增序号（主进程内存计数器，重启归零；仅用于排序/去重诊断） */
    seq: number;
    /** 事件产生时间（ISO 8601） */
    ts: string;
    /** 来源标识；v1 恒为 'shell'，预留给未来非壳来源 */
    source: 'shell';
    /** 通知主题（点分命名空间，如 'update.available'） */
    topic: T;
    /** 按 topic 约定的负载；未知 topic 时插件应忽略 */
    data: ShellNoticeDataMap[T];
}

/** enest.onSaveRequested 回调参数 */
export interface SaveRequestedEvent {
    reason: ShellSaveReason;
    /** 建议完成保存的时限（ms，与主进程等待窗口一致） */
    deadlineMs: number;
    /** 本次保存请求的唯一标识（诊断用） */
    operationId: string;
}

/** 新旧 toast 调用共用同一载荷与渲染链路，旧字段仅为兼容别名。 */
export interface PluginToastOptions extends NotificationOptions {
    /** @deprecated Use body. */
    message?: string;
    /** @deprecated Use level. */
    type?: PluginToastType;
}

/**
 * `tab-next` / `tab-previous`：Quick 里按 Tab 把焦点交给插件，由插件决定含义
 * （如剪贴板在分类之间循环）。它不再表示「把插件分离成独立窗口」。
 */
export type QuickInputAction = 'next' | 'previous' | 'submit' | 'clear' | 'tab-next' | 'tab-previous';

export interface QuickInputConfig {
    placeholder: string;
    value: string;
}

export interface PluginFileSaveResult {
    ok: boolean;
    path: string;
}

export interface ClipboardCapabilities {
    files: boolean;
    sourceApp: boolean;
    paste: boolean;
    permissionRequired: boolean;
    reason?: string;
}

export interface ClipboardFileInspection {
    path: string;
    exists: boolean | null;
    directory?: boolean;
}

/** Float window request from a plugin page; every field is optional and clamped by the host. */
export interface FloatWindowOptions {
    /** Initial outer size in DIP; ignored when a previous float geometry exists. */
    width?: number;
    height?: number;
    minWidth?: number;
    minHeight?: number;
    /** Start above other applications. Requires `pin.create`; default true. */
    alwaysOnTop?: boolean;
}

/** Where the plugin's own view is currently mounted; mirrors PluginPlacement without host-only ids. */
export type PluginPlacementKind = 'shell' | 'quick' | 'detached' | 'float';

export interface PluginPlacementChangeEvent {
    placement: PluginPlacementKind;
    /** Only meaningful while floating. */
    alwaysOnTop?: boolean;
}

/** 壳子支持的界面语言（settings.general.locale / enest.i18n） */
export type AppLocale = 'zh-CN' | 'en-US';

/** 屏幕区域（设备像素，相对 capture 的 display） */
export interface ScreenBounds {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** 截图结果：PNG dataURL 和实际编码的像素尺寸。 */
export interface ScreenCaptureResult {
    dataUrl: string;
    width: number;
    height: number;
    displayId?: number;
}

export interface CaptureDisplay {
    id: number;
    bounds: DesktopDipBounds;
    workArea: DesktopDipBounds;
    scaleFactor: number;
    primary: boolean;
}

/**
 * 截图选区的吸附候选：目标屏上某个窗口落在屏内的可见矩形。
 * 坐标相对目标屏左上角，单位是桌面逻辑像素（DIP），可直接除以 scaleFactor 换成选区页的 CSS 像素。
 * 数组按窗口叠放顺序从前到后排列：同一位置命中多个窗口时，越靠前的候选越位于上层。
 */
export interface ScreenWindowCandidate {
    /** 系统窗口号，只用于同一屏内区分候选，不能当长期标识保存。 */
    id: number;
    /** 窗口标题；系统未授予屏幕录制时退回进程名。 */
    name: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * 插件布局模式，与宿主窗口位置分离：
 * - quick：Quick 小窗内嵌，渲染在输入框下方（小窗适配样式）
 * - shell：主窗大窗 Tab / 独立窗口（桌面适配样式）
 * 不再有「大小插件」类型区分：同一插件多套入口样式并存，
 * 壳子启动时经 URL ?mode= / onEnter 载荷 / getLaunchMode() 传给插件，插件自选渲染样式。
 * 拖出独立窗口保留原模式；收回 Quick / 主窗时切换为接收位置的布局；
 * 普通启动未适配目标布局时回落 manifest views.default。
 */
export type PluginLaunchMode = 'quick' | 'shell';

/** 声明式设置 section（manifest.contributes.settings；持久化，重启即显示） */
export interface SettingsSectionContribution {
    id: string;
    title: string;
    items: SettingsSectionContributionItem[];
    /** 贡献点 schema 版本；缺省视为当前版本 */
    schemaVersion?: string;
}

/** 托盘菜单项的多语言文案：键是语言码，缺省回退 label。 */
export type TrayLocalizedText = Record<string, string>;

/** 可由主题插件动态注册的主题包（V2 完整契约见 types/appearance.ts） */
export interface ThemePack {
    id: string;
    name: string;
    /** 来源插件 id，内置为 'enest.builtin' */
    source: string;
    mode: ThemeMode;
    tokens: Record<string, string>;
    background?: BackgroundConfig;
    /** 最多 8 个声明式动效；随主题包来源注册、禁用和卸载。 */
    backgroundEffects?: BackgroundEffectDefinition[];
}

export type ThemePackRegistrationInput = Omit<ThemePack, 'source' | 'mode' | 'background'> & {
    mode?: ThemeMode;
    source?: string;
    background?: ThemePackV2['background'];
} | ThemePackV2Input;

export interface PluginPathResolveInput {
    /** 用户输入或插件配置里的路径；支持 `~`、`~/x`、`./x` 与裸相对写法 */
    input: string;
    /** 相对路径的基准，缺省 home（`./` 与裸相对路径都按此展开） */
    base?: PluginPathBase;
}

export interface PluginPathResolveResult {
    /** 归一化后的绝对路径；解析失败为 null */
    path: string | null;
    /** 输入是否本来就是绝对路径 */
    absolute: boolean;
    /** 实际使用的基准目录（home / data / cwd 之一对应的绝对路径） */
    base: string;
    /** 目标是否存在（只读探测，不创建） */
    exists: boolean;
    /** 失败原因（面向用户，可直接展示） */
    error?: string;
}

export interface PluginServiceStatus {
    state: PluginServiceState;
    /** 服务进程上报的实际监听地址；未运行时为空串。 */
    address: string;
    /** 最近一次失败原因；没有失败时为空串。 */
    error: string;
    /** 当前是否由用户开启（与 state 分开：开着但启动失败时 enabled 仍为 true）。 */
    enabled: boolean;
    /** 最近一次状态变化的毫秒时间戳。 */
    updatedAt: number;
}

export type Listener = (data: unknown) => void;

/** enter 事件载荷；mode = 本次进入的启动方式（quick 小窗 / shell 主窗） */
export type PluginEnterEvent = PluginEnterPayload & {
    tabId: string;
    mode: PluginLaunchMode;
};

/** out 事件载荷；isKill 恒为 false（杀死走 beforeClose/destroy） */
export type PluginOutEvent = {
    isKill: false;
};

/** beforeClose 事件载荷 */
export type PluginBeforeCloseEvent = {
    reason: PluginCloseReason;
};

/** 主题变量集合（壳子解析后的 CSS 自定义属性值） */
export type PluginThemeTokens = Record<string, string>;

/** 主题变更事件（enest.ui.onThemeChange） */
export type PluginThemeChangeEvent = {
    mode: 'light' | 'dark';
    tokens: PluginThemeTokens;
};

/** 热键触发事件（enest.hotkey.register 的回调 / enest.on('hotkey')） */
export type PluginHotkeyEvent = {
    accelerator: string;
};

/** 语言变更事件（enest.i18n.onLocaleChange） */
export type PluginLocaleChangeEvent = {
    locale: AppLocale;
};

/** 托盘动作事件（enest.on('tray-action')）：用户点击了菜单项，或卡片请求打开主界面。 */
export type PluginTrayActionEvent = TrayActionEvent;

/** 托盘卡片查询事件（enest.on('tray-card-query')）：面板打开时宿主向插件取卡片内容。 */
export type PluginTrayCardQueryEvent = TrayCardQueryEvent;

/** Quick 搜索查询事件（enest.contribute.onQuickQuery） */
export type PluginQuickQueryEvent = {
    reqId: string;
    query: string;
};

/** Quick provider 回传项（enest.contribute.respondQuickQuery 的 items 元素） */
export type PluginQuickQueryItem = {
    id?: string;
    title?: string;
    subtitle?: string;
    explain?: string;
    code?: string;
    /** 选择此业务结果时随 onEnter 传回；应为可通过 IPC 克隆的数据。 */
    payload?: unknown;
};

/** Quick provider 注册元数据 */
export type PluginQuickProviderMeta = {
    fallbackFor?: 'file-names';
    id: string;
    explain?: string;
    schemaVersion?: string;
};

/** hotkey.register 结果：ok=false 时 error 携带冲突/失败原因 */
export type PluginHotkeyRegisterResult = {
    ok: boolean;
    error?: string;
};

/** net.socket 数据事件（enest.net.onNetData / enest.on('net.data')） */
export type NetDataEvent = {
    socketId: string;
    /** base64 编码的分片（64KB / 20ms 双阈值节流合并） */
    chunk: string;
};

/** net.socket 关闭事件（enest.net.onNetClose / enest.on('net.close')） */
export type NetCloseEvent = {
    socketId: string;
    reason: string;
};

/** net.fetch 流式分片事件（enest.net.onChunk / enest.on('net.chunk')） */
export type NetChunkEvent = {
    reqId: string;
    /** base64（流式响应）或 utf8 文本（SSE data: 行） */
    chunk: string;
    done?: boolean;
    error?: string;
};

/** net.socket.connect 返回 */
export type NetSocketHandle = {
    socketId: string;
};

/** net.socket.serveWs 返回：插件页内 new WebSocket(url) 直连 */
export type NetWsEndpoint = {
    url: string;
    /** 一次性 token（已含在 url query；单独暴露便于自定义拼装） */
    token: string;
    port: number;
};

/** net.socket.list 条目 */
export type NetSocketListItem = {
    socketId: string;
    host: string;
    port: number;
    tls: boolean;
    sessionId?: string;
    status: string;
    openedAt: number;
    rxBytes: number;
    txBytes: number;
    ws?: {
        port: number;
        url: string;
    } | null;
};

/** net.fetch 返回（stream:true 时 body 为空、分片走 net.chunk） */
export type NetFetchResult = {
    status: number;
    headers: Record<string, string>;
    body: string;
    streamed?: boolean;
    reqId?: string;
};

/** sys.processes 条目 */
export type SysProcessInfo = {
    pid: number;
    pcpu: number;
    pmem: number;
    /** 常驻内存（KB） */
    rss: number;
    user: string;
    command: string;
};

/** sys.ports 条目 */
export type SysPortInfo = {
    command: string;
    pid: number;
    user: string;
    protocol: string;
    /** 监听地址（IPv4/IPv6 原样） */
    address: string;
    port: number;
    name: string;
};

export type Unsubscribe = () => void;

export interface LauncherTarget {
    id: string;
    title: string;
    kind: 'app' | 'plugin';
    icon?: string;
}

/**
 * 系统权限入口（`enest.permission`）。
 * 系统授权由 macOS/Windows 直接管，插件只能查询状态和发起引导，不能代替用户点「允许」。
 */
export interface SystemPermissionApi {
    /** 只读查询：不弹说明框、不打开系统设置；后台与 MCP 调用也可用。 */
    status(kind: SystemPermissionKind): Promise<SystemPermissionSnapshot>;
    /**
     * 主动请求：缺权限时由宿主弹说明框并引导打开系统设置，用户完成授权后返回最新状态。
     * 会弹窗，只能在用户亲手点击时调用；后台与 MCP 调用直接拒绝。
     */
    request(kind: SystemPermissionKind): Promise<SystemPermissionSnapshot>;
}

/** Public searchable text and a private, small business reference; never credentials. */
export interface PluginLaunchIndexEntry {
    id: string;
    code: string;
    title: string;
    subtitle?: string;
    aliases?: string[];
    payload?: unknown;
}

export interface PluginLaunchIndexState {
    revision: number;
    dirty: boolean;
}

export interface PluginLaunchApi {
    getContext(): PluginActivationContext;
    /** One registration per document. Resolves only after the host acknowledges this incarnation. */
    registerHandlers(handlers: PluginActivationHandlers): Promise<void>;
}

/**
 * Bounded enter input handed to a plugin with the launch.
 * Images carry full data URLs (host-validated budgets); files carry a host-minted
 * read-only handle plus display metadata — the path is informational, reading goes via handleId.
 */
export interface QuickEnterInput {
    text?: string;
    /** Host-derived search text; raw and text are bounded to 4096 UTF-16 code units. */
    query?: {
        raw: string;
        trigger?: string;
    };
    images?: Array<{
        dataUrl: string;
        width: number;
        height: number;
    }>;
    files?: Array<{
        handleId: string;
        path: string;
        name: string;
        size: number;
        kind: 'file' | 'directory';
    }>;
}

export interface PluginStorageApi extends PluginKeyValueStorageApi {
    /** @deprecated Use assets. Compatibility adapter over the same private image service. */
    blobs: PluginBlobsApi;
    assets: PluginAssetsApi;
    /** Completed private outputs created by files.stream; no raw paths are accepted. */
    files: PluginStoredFilesApi;
    /** 等待当前插件先前排队的 KV 写入通过 SQLite FULL WAL 同步持久化。 */
    flush(): Promise<PluginStorageCommitReceipt>;
    /** 将 1–100 个不重复键的变更与此前排队的 KV 写入一并原子提交。 */
    commit(operations: PluginStorageOperation[]): Promise<PluginStorageCommitReceipt>;
    /** Clears persistent KV only; images, settings, session data and secrets are not removed. */
    clear(): Promise<boolean>;
    /** In-memory KV, cleared on explicit plugin close; hibernation may restore its snapshot. */
    session: PluginKeyValueStorageApi;
}

/** 不透明的密钥引用；只有同一插件的受信后端能解析其内容。 */
export interface VaultSetResult {
    secretRef: string;
}

/**
 * 网页登录窗口：插件让用户在一个独立会话的窗口里登录某个外部站点。
 *
 * 安全边界（宿主保证）：
 * - 窗口里加载的是外部站点，其页面脚本不可信：窗口不挂任何 preload，没有 enest 桥接、没有 IPC；
 * - 只接受 https，且主机必须是插件 manifest 里为 web.login 声明过的 origin；
 * - 会话是这次登录专用的（不落宿主磁盘、不与壳和其它插件共享），窗口关闭即销毁；
 * - 登录页面的 cookie 只交回发起调用的那个插件页面，宿主不留存。
 */
export interface WebLoginRequest {
    /** 登录页地址，必须是 https 且主机已声明 */
    url: string;
    /** 登录成功后页面会跳到的地址前缀；主框架导航到它开头的地址即视为成功 */
    successUrlPrefix: string;
    title?: string;
    width?: number;
    height?: number;
    /**
     * 登录页按多少 CSS 像素排版（例如页面主容器写了 `min-width: 1280px`）。
     * 给出时宿主在窗口更窄的情况下等比缩小页面，避免内容溢出、右侧露出空白背景。
     * 只是布局提示，不影响窗口几何；不给则按窗口实际宽度 1:1 渲染。
     */
    contentWidth?: number;
}

export type WebLoginResult =
/** 登录成功：带上这次会话里的全部 cookie */
{
    ok: true;
    url: string;
    cookies: WebLoginCookie[];
}
/** 用户在登录成功前关掉了窗口 */
 | {
    ok: false;
    reason: 'cancelled';
};

export interface HomeAppearanceSnapshot {
    appearance: HomeResolvedAppearance;
    generation?: number;
    resources?: {
        fonts: Array<{
            family: string;
            url: string;
        }>;
    };
}

export interface HomeSearchResult {
    items: HomeSearchEntry[];
    revision: number;
    directoryRevision?: string;
    unchanged?: boolean;
    queryRevision?: number;
}

export interface HomeSearchRequest {
    query: string;
    scope?: HomeSearchScope;
    limit?: number;
    /**
     * `catalog`：本机目录快照；`providers`：插件动态搜索；
     * `enriched`：只为已列出的 handle 回填原生图标（应用图标由宿主抽取，
     * 首页拿不到路径，也拿不到任意文件读取权）。
     */
    phase?: 'catalog' | 'providers' | 'enriched';
    /** enriched 专用：要回填图标的搜索结果 handle，未知 handle 不会成为文件目标。 */
    ids?: string[];
    knownRevision?: string;
    queryRevision?: number;
}

export interface WorkspaceCatalogReader {
    getCatalog(): Promise<HomeCatalog>;
    getDetail(id: string): Promise<HomeDetail | null>;
    refresh(request?: {
        reason?: 'manual' | 'boot';
    }): Promise<HomeCatalog>;
}

export interface HomeRuntimeConfig {
    fileSearchEnabled?: boolean;
    locale: 'zh-CN' | 'en-US';
    installedFirst: boolean;
    offline: boolean;
    warmInstall: boolean;
    revision: number;
}

export type HomeAction = {
    type: 'navigate';
    route: WorkspaceRoute;
} | {
    type: 'activateSearchResult';
    handle: string;
    query?: string;
    input?: QuickInputSelection;
} | {
    type: 'searchInput';
    operation: 'read-clipboard' | 'list' | 'clear';
    id?: string;
} | {
    type: 'searchState';
    operation: 'read' | 'write';
    expectedRevision?: number;
    value?: unknown;
} | {
    type: 'cancelSearch';
    queryRevision: number;
} | {
    type: 'openPlugin';
    pluginId: string;
} | {
    type: 'openHomeCard';
    pluginId: string;
    cardId: string;
} | {
    type: 'openMarket';
    pluginId?: string;
} | {
    type: 'openSettings';
} | {
    type: 'refreshApps';
} | {
    type: 'installPlugin';
    pluginId: string;
} | {
    type: 'updatePlugin';
    pluginId: string;
} | {
    type: 'setPluginEnabled';
    pluginId: string;
    enabled: boolean;
} | {
    type: 'uninstallPlugin';
    pluginId: string;
} | {
    type: 'refreshCatalog';
    reason?: 'manual' | 'boot';
} | {
    type: 'installSource';
    kind: HomeInstallSourceKind;
    source?: string;
} | {
    type: 'setHomeVisible';
    visible: boolean;
}
/** 首页按会话快照中的标签标识请求宿主切回或关闭插件。 */
 | {
    type: 'tabActivate';
    tabId: string;
} | {
    type: 'tabClose';
    tabId: string;
}
/**
 * 窗口控制：首页铺满整窗、盖住主壳标题栏，Windows/Linux 上没有系统原生红绿灯，
 * 只能由首页自己画在左上角并回传这三种语义。macOS 用原生按钮，不走这里。
 */
 | {
    type: 'window';
    control: 'close' | 'minimize' | 'zoom';
};

export interface HomeActionResponse {
    ok: boolean;
    error?: string;
    input?: QuickImageContext[];
    state?: QuickStateSnapshot;
    opened?: {
        stateKey: string;
        at: number;
    };
    /** 已入队的安装任务；进度与结果改由 install 命令推送，这里不等待安装完成 */
    job?: {
        id: string;
        name: string;
    };
}

export interface HomeReadyPayload {
    revision?: number;
    workspaceVersion?: 1;
    routes?: WorkspacePage[];
}

export type HomeCommand = {
    type: 'settingsChanged';
} | {
    type: 'searchDirectoryChanged';
} | {
    type: 'navigate';
    route: WorkspaceRoute;
    requestId: string;
    generation: number;
    revision: number;
} | {
    type: 'prepareFrame';
    generation: number;
    revision: number;
} | {
    type: 'visibility';
    visible: boolean;
    revision: number;
} | {
    type: 'refresh';
    reason: 'manual' | 'boot';
    revision: number;
} | {
    type: 'openMarket';
    pluginId?: string;
    revision: number;
    generation: number;
} | {
    type: 'install';
    pluginId?: string;
    jobId?: string;
    name?: string;
    status: 'queued' | 'progress' | 'done' | 'error';
    progress?: number;
    /** 当前阶段的文字（如「安装依赖」）；逐行日志只在宿主安装浮层显示 */
    step?: string;
    error?: string;
};

/** 两种导航共用的只读会话快照。默认首页据此显示已打开状态和切回操作。 */
export interface HomeTabsSnapshot {
    tabStyle: 'classic' | 'orb';
    view: 'home' | 'plugin' | 'settings';
    activeTabId: string | null;
    tabs: Array<{
        id: string;
        title: string;
        color: string;
        glyph: string;
        icon?: string | null;
        badge?: string;
        /** 与主窗标签同步的运行状态。旧版宿主可省略。 */
        status?: PluginTabStatus;
        lazy?: boolean;
        crashed?: boolean;
    }>;
}

/** 回执必须匹配本次导航的请求 ID 和页面代次；过期回执不确认新页面。 */
export interface WorkspaceNavigationAck {
    generation: number;
    requestId: string;
    ok: boolean;
}

/** 受配额限制的提供者私有 JSON；宿主只用 revision 比较写入，不解释内容结构。 */
export interface QuickStateSnapshot {
    revision: number;
    value: unknown;
}

export interface QuickThemeSnapshot {
    fileSearchEnabled?: boolean;
    version: 1;
    revision: number;
    query: string;
    filter: QuickCommandKind | null;
    searching: boolean;
    loading: boolean;
    busy: boolean;
    /** 列表正在打开的当前条目，仅用于显示启动反馈。焦点可能在另一项。 */
    openingItemId?: string;
    composing: boolean;
    error: string | null;
    items: QuickThemeItem[];
    catalog: QuickThemeCatalogItem[];
    catalogRevision: number;
    queryRevision: number;
    shown: number;
    availableUpdateVersion?: string | null;
    selectedId: string | null;
    expanded: boolean;
    hiddenCount: number;
    emptyMarket: boolean;
    plugin: (QuickPluginPresentation & {
        loading: boolean;
        placeholder: string;
        acceptsInput: boolean;
    }) | null;
    /**
     * Host-held paste context (bounded thumbnails only; full bytes stay in main).
     * Null when nothing is attached. Items ≤12.
     */
    input: {
        items: QuickImageContext[];
        hasText: boolean;
    } | null;
    appearance: QuickThemeAppearance;
    bounds: {
        width: number;
        height: number;
        inputHeight: number;
        pluginGripSize?: number;
    };
    opened?: QuickThemeOpenedReceipt | null;
}

export type QuickThemeAction = {
    type: 'state-read';
} | {
    type: 'open-files';
} | {
    type: 'state-write';
    expectedRevision: number;
    value: unknown;
} | {
    type: 'query';
    query: string;
} | {
    type: 'filter';
    kind: QuickCommandKind | null;
} | {
    type: 'select';
    id: string;
}
/** 提供者只用当前目录句柄选择、排序，不能自编启动数据。 */
 | {
    type: 'results';
    catalogRevision: number;
    queryRevision: number;
    items: Array<{
        id: string;
        title?: string;
        group?: string;
    }>;
    selectedId?: string | null;
    hiddenCount?: number;
    emptyMarket?: boolean;
    expanded?: boolean;
} | {
    type: 'composition';
    active: boolean;
} | {
    type: 'open';
    id: string;
    container?: 'quick' | 'shell';
} | {
    type: 'expand';
    expanded: boolean;
}
/** Request the host read clipboard image/file into the paste context; needs a one-shot native gesture. */
 | {
    type: 'paste';
}
/** Remove one paste-context entry by opaque id; omit id to clear the whole context. */
 | {
    type: 'input-clear';
    id?: string;
} | {
    type: 'open-market' | 'open-settings' | 'open-update' | 'refresh-apps' | 'retry' | 'hide' | 'plugin-back' | 'plugin-pin' | 'plugin-focus' | 'plugin-detach';
} | {
    type: 'layout';
    columns: number;
    height: number;
    pluginGrip?: {
        x: number;
        y: number;
    };
} | {
    type: 'key';
    key: string;
    shift?: boolean;
    meta?: boolean;
    ctrl?: boolean;
    alt?: boolean;
};

export interface QuickThemeActionResult {
    ok: boolean;
    error?: string;
    state?: QuickStateSnapshot;
}

export interface ThemeChromeSnapshot {
    version: 1;
    surface: ThemeChromePart;
    tabStyle: TabStyle;
    view: ShellView;
    activeTabId: string | null;
    animationLevel: AnimationLevel;
    theme: {
        mode: 'light' | 'dark';
        tokens: Record<string, string>;
        /** Trusted builtin adapter only; custom chrome receives the token allowlist. */
        appearance?: ResolvedAppearance;
    };
    /** Trusted builtin adapter only; custom chrome never receives account data. */
    profile?: {
        name: string | null;
        avatar: string | null;
    } | null;
    tabs: Array<{
        id: string;
        pluginId: string;
        title: string;
        color: string;
        glyph: string;
        badge?: string;
        icon?: string | null;
        lazy?: boolean;
        crashed?: boolean;
    }>;
    /** Entry ids are opaque host-issued keys bound to their declaring source, not manifest-local ids. */
    contribEntries: Array<{
        id: string;
        pluginId: string;
        title: string;
        glyph: string;
        color: string;
    }>;
}

export type ThemeChromeAction = {
    type: 'home' | 'settings';
} | {
    type: 'activate';
    tabId: string;
} | {
    type: 'close';
    tabId: string;
} | {
    type: 'detach';
    tabId: string;
} | {
    type: 'reorder';
    tabId: string;
    index: number;
} | {
    type: 'contribution';
    id: string;
} | {
    type: 'expand';
    expanded: boolean;
}
/** 圆轨换边：只允许 left/right，由宿主校验并持久化到内置主题 profile。 */
 | {
    type: 'dock';
    dock: 'left' | 'right';
}
/** 圆轨悬停名称浮层：宿主据此临时拓宽原生视图，让名称画在视图内部。 */
 | {
    type: 'caption';
    open: boolean;
};

export interface ThemeSettingsSnapshot {
    version: 1;
    revision: number;
    locale: 'zh-CN' | 'en-US';
    appearance: QuickThemeAppearance;
    /**
     * 布局与外观的只读投影，供主题自绘预览。
     * 只给语义值（不透明字段 ID 之外没有路径、账号或凭据）。
     */
    presentation?: {
        layout: {
            tabStyle: string;
            density: number;
            gap: number;
            contentWidth: number;
            columns: number;
            settingsTransition: string;
            detailTransition: string;
        };
        splash: {
            type: string;
            opacity: number;
        };
    };
    groups: Array<{
        id: string;
        title: string;
        fields: ThemeSettingsFieldDescriptor[];
    }>;
    nativeSections: Array<{
        id: NativeSettingsSection;
        title: string;
    }>;
}

export type ThemeSettingsAction = {
    type: 'set';
    fieldId: string;
    value: ThemeSettingsValue;
} | {
    type: 'native';
    section: NativeSettingsSection;
};

export interface ThemeSettingsActionResult {
    ok: boolean;
    error?: string;
    nativeSection?: NativeSettingsSection;
}

export interface PluginBackgroundHost {
    private: {
        readDocument(key: string): Promise<unknown | null>;
        /** 原子替换私有文档；成功表示已持久化，而非仅进入写入队列。 */
        writeDocument(key: string, value: unknown): Promise<void>;
        getBlob(id: string): Promise<{
            dataUrl: string;
            bytes: number;
        } | null>;
        /** Optional stable ID makes interrupted imports retryable without duplicating blobs. */
        putBlob(input: {
            id?: string;
            dataUrl: string;
        }): Promise<PluginBackgroundBlob>;
        removeBlob(id: string): Promise<boolean>;
    };
    settings: {
        get(): Promise<Record<string, unknown>>;
    };
    /** Event is delivered only to the same plugin's live UI. It does not wake another background. */
    emit(event: string, data?: unknown): Promise<void>;
    legacy: {
        /** `source` 只能引用宿主固定的迁移入口，不能是插件任意提供的路径。 */
        read(source: string): Promise<PluginBackgroundLegacyDocument | null>;
        getBlob(source: string, token: string, name: string): Promise<{
            dataUrl: string;
            bytes: number;
        } | null>;
        /** Writes a one-way marker after the plugin has durably committed its private document. */
        commit(source: string, token: string): Promise<void>;
    };
}

export interface PluginBackgroundHandlers {
    onEvent?(event: string, data: unknown): void | Promise<void>;
    call(method: string, args: unknown[]): unknown | Promise<unknown>;
    search?(query: string, limit: number, context: PluginBackgroundSearchContext): PluginBackgroundSearchItem[] | Promise<PluginBackgroundSearchItem[]>;
}

export interface AuxiliaryContext {
    edgeMode?: 'native' | 'window';
    windowId: string;
    data: unknown;
    display: DesktopDipBounds & {
        id: number;
        scaleFactor: number;
    };
    viewportBounds?: DesktopDipBounds;
    capture?: {
        withAudio: boolean;
    };
}

export type WidgetPlacementResult = 'placed' | 'cancelled' | 'unavailable';

export interface DesktopDipBounds {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** A self-contained JSON Schema 2020-12 document; references must stay local. */
export type McpJsonSchema = Record<string, unknown>;

/** Descriptive hints only; these never grant host permissions. */
export interface McpToolAnnotations {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
}

/** 声明式内容处理指令；字符串指令继续保持兼容。img/files 对应 Quick 粘贴的图片/文件上下文。 */
export type PluginFeatureCommand = string | {
    type: 'regex';
    label: string;
    match?: string;
    regex?: string;
    minLength?: number;
} | {
    type: 'over';
    label: string;
    exclude?: string;
    minLength?: number;
    maxLength?: number;
} | {
    type: 'img';
    label: string;
    extensions?: string[];
} | {
    type: 'files';
    label: string;
    extensions?: string[];
    minCount?: number;
    maxCount?: number;
    allowDirectory?: boolean;
};

/** Text input semantics are independent of feature activation and window placement. */
export interface PluginFeatureInput {
    type: 'text';
    /** prefix consumes an exact declared alias followed by whitespace and nonempty text. */
    trigger: 'prefix' | 'none';
}

/** 激活方式决定执行命令还是显示视图，与真正呈现视图时选用的布局独立。 */
export type PluginFeatureActivation = {
    type: 'view';
    target?: PluginLaunchTarget;
} | {
    type: 'command';
};

/** 交给原生选择所确认的命令；bounds 是该显示器上的绝对 DIP。 */
export interface WidgetPlacement {
    displayId: number;
    bounds: DesktopDipBounds;
}

export interface TrayPanelResult {
    ok: boolean;
    error?: string;
}

/** 隔离卡片页收到的数据；内容由插件页面决定，宿主不解释。 */
export interface TrayCardTheme {
    mode: 'light' | 'dark';
    tokens: Record<string, string>;
}

export type AppearanceColorMode = 'light' | 'dark';

/** A pack-declared atmosphere preset; both paints are validated before the pack is accepted. */
export interface ThemeBackgroundPaletteDeclaration {
    id: string;
    name: string;
    /** English label; the host falls back to `name` when absent. */
    nameEn?: string;
    css: string;
    swatch?: string;
}

export interface ThemeSettingsSchema {
    version: number;
    groups: ThemeSettingsGroup[];
}

export interface ThemeHomeReference {
    source: string;
    id: string;
    variant: string;
}

export interface ThemeVariant {
    tokens: Partial<Record<ThemeColorToken, string>>;
    fonts: AppearanceFonts;
    components: AppearanceComponents;
    background: AppearanceBackground;
    layout: AppearanceLayout;
    /** Host-authored notification structure; omission retains host defaults. */
    notifications?: ThemeNotificationStyle;
    /** Independent startup fallback, after any shared effect/atmosphere precedence. */
    splash?: AppearanceSplash;
    animation: AnimationLevel;
}

/** 入口相对主题包且归声明方所有；原生窗口几何仍由宿主控制。 */
export interface ThemeQuickReference {
    version: 1;
    entry: string;
}

/** 主题可自定义窗口导航的呈现；入口只接受声明方已安装包内的资源，不接受远程 URL。 */
export interface ThemeChromeReference {
    version: 1;
    classic?: {
        entry: string;
    };
    rail?: {
        entry: string;
    };
    dock?: {
        entry: string;
    };
}

export interface ThemeSettingsReference {
    version: 1;
    entry: string;
}

/** 来源由宿主根据贡献归属确定，不采信插件请求里的同名字段。 */
export interface ThemeIdentity {
    source: string;
    id: string;
}

export interface ThemeNotificationStyle {
    layout: 'card' | 'compact' | 'banner';
    accent: 'stripe' | 'icon' | 'none';
    radius: number;
    borderWidth: number;
    density: number;
    shadow: 'none' | 'soft' | 'raised';
}

export interface AppearanceAnimation {
    requested: AnimationLevel;
    effective: AnimationLevel;
    continuous: boolean;
    runner?: LoadingRunner;
}

export interface AppearanceFonts {
    body: string;
    heading: string;
    mono: string;
    scale: number;
    /** Latin precedes CJK in the composed body stack; empty slots use the authored body. */
    cjk?: string;
    latin?: string;
}

export interface AppearanceComponents {
    controlRadius: number;
    cardRadius: number;
    panelRadius: number;
    borderWidth: number;
}

export interface AppearanceLayout {
    /**
     * 主题的首页布局标识，经 `data-appearance-layout` 和首页外观快照透传。
     * 主题可用 select 字段绑定 variant，具体版式由各自的首页实现。
     */
    variant: string;
    tabStyle?: TabStyle;
    settingsTransition?: SettingsPageTransition;
    detailTransition?: PluginDetailTransition;
    /** Titlebar background opacity, 0–1; labels, icons and window controls stay opaque. */
    tabOpacity?: number;
    /** Setting-card background opacity, 0–1; text and controls stay opaque. */
    cardOpacity?: number;
    /** 首页插件卡片的背景不透明度，0.6–1，默认 0.82。 */
    marketCardOpacity?: number;
    /** 下载管理面板的背景不透明度，0.8–1，默认 0.92。 */
    downloadOpacity?: number;
    /** Classic titlebar collapses to an 8px host-owned reveal strip. */
    tabAutoHide?: boolean;
    /** Window edge the orb rail docks to; the native overlay view mirrors this side. */
    orbDock?: 'left' | 'right';
    density: number;
    gap: number;
    /**
     * 侧栏宽度（px），以 `--appearance-sidebar-width` 下发并进入首页面快照。
     * 内置默认 Workspace 没有侧栏，不读它；第三方 `home` 提供者可以用。
     */
    sidebarWidth: number;
    contentWidth: number;
    columns: number;
}

export interface AppearanceBackground {
    media: BackgroundConfig | null;
    effect: string;
    texture: string;
    intensity: number;
    speed: number;
    direction: number;
    /** Independent material controls; omitted V2 fields retain host defaults. */
    warmth?: number;
    grain?: number;
    scale?: number;
    wash?: number;
    kind?: ThemeBackgroundKind;
    /** Built-in preset id, or an id the active pack declared in `ThemePackV2.palettes`. */
    palette?: ThemeBackgroundPalette | (string & {});
    color?: string;
    opacity?: number;
    fit?: 'cover' | 'contain';
}

export interface AppearanceSplash {
    type: 'brand' | 'none' | 'image' | 'paper';
    media: BackgroundConfig | null;
    opacity: number;
    /** 主题声明的编排参数；缺省全部走宿主默认。 */
    choreography?: SplashChoreography;
}

export interface AppearanceDiagnostic {
    path: string;
    code: string;
    message: string;
}

/** 主题模式：浅色 / 深色 / 跟随系统 */
export type ThemeMode = 'light' | 'dark' | 'system';

/** 辅助窗口加载不可信的插件包内资源，不因此获得完整插件 API。 */
export interface AuxiliaryOpen {
    entry: string;
    data?: unknown;
    title?: string;
    bounds?: {
        x?: number;
        y?: number;
        width?: number;
        height?: number;
    };
    /** overlay 是显示器内不抢焦点的原位浮层，按全局逻辑像素给出 bounds，不避开任务栏。 */
    placement?: 'window' | 'display' | 'top-edge' | 'overlay';
    acceptFileDrop?: boolean;
    resources?: AuxiliaryResource[];
    displayId?: number;
    visible?: boolean;
    transparent?: boolean;
    resizable?: boolean;
    movable?: boolean;
    alwaysOnTop?: boolean;
    /** Default true. Passive restored surfaces must not steal desktop focus. */
    focus?: boolean;
    /** Native mouse routing; CSS pointer-events cannot pass clicks to other apps. */
    interaction?: 'capture' | 'passthrough';
    /**
     * Exclude this surface from screen capture. Windows 10 2004+ uses
     * WDA_EXCLUDEFROMCAPTURE; macOS sets NSWindowSharingNone (ScreenCaptureKit
     * tools may still see it). Linux has no equivalent and ignores this flag.
     */
    contentProtection?: boolean;
    /** 父窗口须属于同一运行实例，不能指向其他插件的窗口。 */
    parentWindowId?: string;
    capture?: {
        displayId?: number;
        withAudio?: boolean;
        /**
         * 由调用方声明「打开后立刻取流」。只对紧随用户手势打开的 capture 窗口有效，
         * 且只放宽到「不需要窗口内的第二次点击」：宿主仍校验打开动作本身是亲手操作。
         * 用于选区页确认后直接开录，不再让用户点第二个「开始」。
         */
        autoStart?: boolean;
    };
}

export interface AuxiliaryUpdate {
    resources?: AuxiliaryResource[];
    visible?: boolean;
    focus?: boolean;
    interaction?: 'capture' | 'passthrough';
    bounds?: {
        x?: number;
        y?: number;
        width?: number;
        height?: number;
    };
}

export interface DeadlineTaskPlan {
    id: string;
    steps: DeadlineTaskStep[];
    repeat?: boolean;
    autoAdvance?: boolean;
    data?: DeadlineTaskData;
}

export interface DeadlineTaskState {
    id: string;
    runId: string;
    plan: DeadlineTaskPlan;
    status: 'idle' | 'running' | 'paused' | 'completed';
    stepIndex: number;
    iteration: number;
    remainingMs: number;
    deadline: number | null;
    startedAt: number | null;
    updatedAt: number;
}

/** 宿主回执只记录实际执行事实，不可修改；业务解释和编辑历史由插件管理。 */
export interface DeadlineTaskReceipt {
    id: string;
    taskId: string;
    runId: string;
    stepId: string;
    stepIndex: number;
    iteration: number;
    startedAt: number;
    endedAt: number;
    elapsedMs: number;
    outcome: 'completed' | 'skipped' | 'cancelled';
    data?: DeadlineTaskData;
    stepData?: DeadlineTaskData;
}

export type DropletLevel = 'info' | 'success' | 'warn' | 'error';

/** 图标只支持「用插件自己的清单图标」：传 true。不接受包内路径或网址。 */
export type DropletIcon = true;

/** 有序写入插件私有的临时输出，不接收调用方指定的文件路径。 */
export interface FileStreamOpen {
    /** 1..12 lowercase letters/digits; "part" is reserved for incomplete streams. */
    extension: string;
}

export interface FileStreamResult {
    /** 完成后返回稳定的私有输出 ID，可交给 `storage.files`。 */
    id: string;
    /** @deprecated 仅用于旧界面显示；读、删、导出用 `storage.files`。 */
    path: string;
    size: number;
}

export interface HomePageContribution {
    id: string;
    source: string;
    version: number;
    /** Package-relative HTML entry. No remote URLs or traversal. */
    entry: string;
    variants: string[];
}

export type McpToolHandler = (argumentsValue: Record<string, unknown>, context: McpHandlerContext) => McpToolResult | Promise<McpToolResult>;

/**
 * 壳统一通知（ShellNotice）— 壳软件关键节点事件的标准信封。
 *
 * 设计目标：壳的所有关键节点（更新、保存、退出、外观……）按同一 JSON 结构广播，
 * 插件按 topic 订阅自己关心的通知；未来新增节点只在 ShellNoticeDataMap 上扩展，
 * 不改变信封字段。插件收到未知 topic / 未知版本时应忽略。
 *
 * 通道：主进程 → 插件 webContents（plugin:event，payload.type === 'shell-notice'）。
 * 消费：enest.onNotice(cb) / enest.onNotice(topic, cb) / enest.on('shell-notice', cb)。
 */
/** 通知触发保存的原因 */
export type ShellSaveReason = 'update' | 'app-quit' | 'manual';

/** 外观关键节点类型（appearance.changed 的 kind） */
export type ShellAppearanceKind = 'theme' | 'font' | 'animation';

export type PluginToastType = NotificationLevel;

export interface NotificationOptions {
    title?: string;
    body?: string;
    format?: NotificationFormat;
    /** Defaults to bottom-right. top remains available for older host callers. */
    position?: NotificationPosition;
    level?: NotificationLevel;
    /** 0 keeps the card until dismissed; otherwise 1500–60000 ms. */
    duration?: number;
    /** 默认 in-app：宿主覆盖窗卡片。system 走操作系统通知，不进覆盖窗队列。 */
    channel?: NotificationChannel;
    /** @deprecated Use channel: 'system'. 等价于 channel:'system'。 */
    system?: boolean;
}

/** 插件布局模式兼容 SDK；真正挂载到哪个原生容器只由宿主决定。 */
export type PluginPlacement = {
    kind: 'shell';
} | {
    kind: 'quick';
} | {
    kind: 'detached';
    windowId: number;
}
/** Chrome-less, topmost, user-resizable window holding the plugin's own view. */
 | {
    kind: 'float';
    windowId: number;
};

/** 设置 section 贡献项：manifest、主进程设置桥和动态渲染共用。 */
export interface SettingsSectionContributionItem {
    key: string;
    /** Explicit public presentation opt-in. Text, credentials and undeclared fields remain private. */
    shareWithThemes?: boolean;
    /**
     * 控件类型（10 种）：text / string / switch / boolean / bool / select /
     * number / slider / color / page。
     * - string/bool 为 text/switch 的别名（对齐插件侧声明习惯）；
     * - slider 需 min/max/step；color 渲染颜色输入；page 打开插件内独立设置页。
     * - 非法类型渲染层回退 text。
     */
    type: string;
    label: string;
    /** type=page：打开本插件并发送入口事件；缺省 code=settings。 */
    entry?: {
        code: string;
        payload?: unknown;
    };
    default?: unknown;
    options?: Array<{
        label: string;
        value: unknown;
    }>;
    /** type=slider：范围与步长 */
    min?: number;
    max?: number;
    step?: number;
}

export interface BackgroundConfig {
    type: BackgroundType;
    /** color: hex；image/video: 本地绝对路径或 enest:// 资源 URL */
    value: string;
    /** 0–1，视频/图片透明度 */
    opacity: number;
    /** cover | contain */
    fit: 'cover' | 'contain';
}

export type BackgroundEffectDefinition = BackgroundEffectBase & ({
    renderer: 'preset';
    preset: BackgroundEffectPreset;
    /** 三个六位 hex 颜色：背景主色、次色、高光色。 */
    colors?: [
        string,
        string,
        string
    ];
    /** 速度倍率，0.25–2；缺省为 1。 */
    speed?: number;
} | {
    renderer: 'video';
    /** 仅允许本插件 enest://plugin/<id>/assets/... 的 mp4/webm。 */
    video: string;
    /** 本插件的 png/jpeg/webp/avif/gif 静态封面。 */
    poster?: string;
});

export interface ThemePackV2Input extends Omit<ThemePackV2, 'source' | 'mode'> {
    source?: string;
    mode?: ThemeMode;
}

/** 插件填写的路径基准：home=用户目录，data=该插件持久化目录，cwd=进程工作目录 */
export type PluginPathBase = 'home' | 'data' | 'cwd';

export type PluginServiceState = 'stopped' | 'starting' | 'running' | 'failed';

// —— 插件生命周期（对标 uTools onPluginEnter / onPluginOut）——
/**
 * openPlugin 可选进入载荷：code 对应 feature 指令，payload 为任意透传数据；
 * input 为 Quick 粘贴上下文（文本/图片/文件），由宿主按会话预算签发。
 */
export interface PluginEnterPayload {
    code?: string;
    type?: 'text' | 'regex' | 'over' | 'img' | 'files';
    payload?: unknown;
    input?: QuickEnterInput;
    /**
     * 本次进入的来由（quick / shortcut / open-with / mcp / launcher …）。
     *
     * 带 code 的进入有两种语义：用户从搜索、快捷键或「打开方式」里**明确选了**这个功能，
     * 应当直接执行；插件自己切页面、Tab 重新激活时只是恢复视图，不该重放动作。
     * 插件据此区分，避免「搜截图 → 打开插件首页还要再点一次」。
     */
    reason?: string;
}

/** 关闭原因：用户关 Tab / 卸载插件 / 应用退出 */
export type PluginCloseReason = 'tab-close' | 'update' | 'uninstall' | 'app-quit';

/** 主进程 → 插件页面：用户点了菜单项，或卡片请求打开主界面。 */
export interface TrayActionEvent {
    /** 菜单项 id 或卡片 id。 */
    id: string;
    /** 事件来源，插件据此区分点击与打开请求。 */
    source: 'menu' | 'card';
}

/** 插件页面回传给卡片的查询结果；宿主按请求编号转交，不解释内容。 */
export interface TrayCardQueryEvent {
    /** 请求编号，回传时原样带回。 */
    reqId: string;
    cardId: string;
}

/**
 * 系统权限的跨端类型：主进程、preload 与插件页面共用同一套名称。
 * 系统授权由 macOS/Windows 直接管，宿主只解释缺什么、去哪开，不能代替用户点「允许」。
 */
/** 系统权限类型；新增类型时同步主进程的说明文案表、设置页地址表和本文件。 */
export type SystemPermissionKind = 'screen' | 'accessibility' | 'microphone' | 'camera' | 'notification';

export interface SystemPermissionSnapshot {
    kind: SystemPermissionKind;
    status: SystemPermissionStatus;
    /** 面向用户的一句说明：缺什么、去哪开、为什么现在不能用。放行状态为空。 */
    reason?: string;
}

export type PluginActivationContext = 'view' | 'command' | 'index-sync' | 'resident';

export interface PluginActivationHandlers {
    command?(request: PluginActivationRequest): PluginCommandOutcome | Promise<PluginCommandOutcome>;
    indexSync?(request: PluginActivationRequest): PluginLaunchIndexEntry[] | Promise<PluginLaunchIndexEntry[]>;
    /** Install view listeners and finish lazy business initialization before enter is sent. */
    prepareView?(request: PluginActivationRequest): void | Promise<void>;
}

export interface PluginStoredFilesApi {
    /** 从当代已授权的普通文件分片复制；不转移或修改原件。 */
    import(handleId: string): Promise<ImportedPrivateFile>;
    /** UUID-ordered pages, default 100 and at most 200 entries. Pass nextCursor back unchanged. */
    list(options?: PluginStoredFileListOptions): Promise<PluginStoredFilePage>;
    get(id: string, options?: PluginStoredFileReadOptions): Promise<PluginStoredFileChunk | null>;
    /** Removes the completed private file and releases its storage quota. Missing IDs return false. */
    remove(id: string): Promise<boolean>;
    /** 只向用户在原生保存对话框确认的目标导出；取消返回 `null`。 */
    export(id: string, options?: PluginStoredFileExportOptions): Promise<PluginStoredFileExportResult | null>;
    /** 在系统文件管理器中定位已完成的私有文件；不返回路径，需亲手操作，不存在返回 `false`。 */
    reveal(id: string): Promise<boolean>;
}

export interface PluginAssetsApi {
    put(input: PluginAssetPutInput): Promise<PluginAssetPutResult>;
    /** Includes this plugin's legacy attachments; no startup migration is required. */
    list(): Promise<PluginAsset[]>;
    get(assetId: string): Promise<PluginAssetGetResult | null>;
    remove(assetId: string): Promise<boolean>;
    /** @deprecated Use remove(). This is an alias with identical behavior. */
    delete(assetId: string): Promise<boolean>;
}

export interface PluginBlobsApi {
    put(input: {
        dataUrl: string;
        name?: string;
    }): Promise<PluginBlob>;
    get(id: string): Promise<{
        dataUrl: string;
        bytes: number;
    } | null>;
    remove(id: string): Promise<boolean>;
}

export interface PluginKeyValueStorageApi {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<boolean>;
    remove(key: string): Promise<boolean>;
    clear(): Promise<boolean>;
}

export type PluginStorageOperation = {
    op: 'set';
    key: string;
    value: unknown;
} | {
    op: 'remove';
    key: string;
    value?: never;
};

export interface PluginStorageCommitReceipt {
    /** 唯一提交回执，不是比较写入令牌，也不标记跨资源事务。 */
    commitId: string;
    committedAt: number;
    /** Distinct keys committed, including the plugin's previously queued changes. */
    committedKeys: number;
}

export interface WebLoginCookie {
    name: string;
    value: string;
    domain: string;
    path: string;
    /** 过期时间（Unix 秒）；会话 cookie 没有这个值 */
    expirationDate?: number;
    secure: boolean;
    httpOnly: boolean;
}

/**
 * Workspace 只获得用于绘制的外观快照；原始主题配置和档案、完整的自定义字体元数据、
 * 诊断信息和本地媒体路径均留在宿主。
 */
export interface HomeResolvedAppearance {
    version: 2;
    revision: number;
    theme: ThemeIdentity & {
        name: string;
        version: number;
        legacy: boolean;
    };
    requestedMode: ThemeMode;
    mode: AppearanceColorMode;
    tokens: Record<string, string>;
    fonts: AppearanceFonts;
    components: {
        controlRadius: number;
        cardRadius: number;
        panelRadius: number;
        borderWidth: number;
    };
    notifications: ThemeNotificationStyle;
    background: AppearanceBackground;
    splash?: AppearanceSplash;
    layout: {
        variant: string;
        density: number;
        gap: number;
        sidebarWidth: number;
        contentWidth: number;
        columns: number;
        tabStyle?: 'classic' | 'orb';
        tabOpacity?: number;
        marketCardOpacity?: number;
        downloadOpacity?: number;
        detailTransition?: PluginDetailTransition;
    };
    animation: AppearanceAnimation;
}

export interface HomeSearchEntry {
    handle: string;
    stateKey?: string;
    provider?: boolean;
    kind?: 'app' | 'plugin' | 'market' | 'action';
    title: string;
    subtitle?: string;
    icon?: string | null;
    color?: string;
    glyph?: string;
    pluginId?: string;
    installed?: boolean;
    enabled?: boolean;
    disabled?: boolean;
    tags?: string[];
    aliases?: string[];
    action?: QuickActionId;
    content?: QuickContentMatch;
    textInput?: PluginFeatureInput;
}

export type HomeSearchScope = 'all' | 'installed' | 'market' | 'action' | 'app' | 'plugin';

export interface HomeCatalog {
    items: HomeCatalogItem[];
    revision: number;
    /**
     * 远程市场最近一次加载的状态。旧提供者可以省略该字段；
     * `loading` 表示本地快照已可读，宿主仍在拉取远程目录。
     */
    marketState?: 'loading' | 'ready' | 'error';
}

export interface HomeDetail {
    pluginId: string;
    name: string;
    description?: string;
    category?: string;
    author?: string;
    version?: string;
    latestVersion?: string;
    installs?: string;
    installed?: boolean;
    enabled?: boolean;
    icon?: string | null;
    color?: string;
    glyph?: string;
    tags?: string[];
    packageSize?: number;
    readmeUrl?: string;
    /** Authored README image references mapped only to declared screenshot resource slots. */
    readmeImages?: Record<string, string>;
    screenshots?: string[];
}

/**
 * 安装来源。首页只提交来源种类与来源字符串，不获得路径授权：
 * 省略 source 的本地来源由宿主打开系统选择器，选中的目标即授权；
 * 仓库来源由宿主克隆到自己的临时目录。
 */
export type HomeInstallSourceKind = 'repository' | 'folder' | 'package' | 'auto';

/**
 * Opaque selection of host-held paste-context entries sent with an open request.
 * Only ids the host published in this session resolve; paths and bytes never travel from renderers.
 */
export interface QuickInputSelection {
    imageIds?: string[];
    fileIds?: string[];
    /** Host echo of the current query for the enter input; bounded and re-sliced in main. */
    text?: string;
}

export type WorkspaceRoute = {
    page: 'catalog';
} | {
    page: 'detail';
    pluginId: string;
};

/**
 * Host-held paste-context entry projected into renderers and themes.
 * Full image bytes never enter the theme snapshot: thumbnails are bounded data URLs.
 */
export interface QuickImageContext {
    /** Opaque session handle; valid only until the context is cleared. */
    id: string;
    kind: 'image' | 'file' | 'directory';
    name?: string;
    size?: number;
    width?: number;
    height?: number;
    /** Bounded PNG data URL for preview (≤64 KiB). */
    thumbnail: string;
}

/**
 * 宿主只持有崩溃或切换提供者后仍需重放的目录/详情导航。
 * 市场与已安装筛选、分类和搜索范围都留在提供者本地，不扩成宿主路由。
 */
export type WorkspacePage = 'catalog' | 'detail';

/** 主窗标签和其他窗口共用同一组页面加载状态。 */
export type PluginTabStatus = 'queued' | 'loading' | 'ready' | 'error' | 'hibernated';

/**
 * shared/types/quick — 快捷启动（Quick Launcher）跨进程类型
 * 职责：定义命令项、本地应用、热键配置与搜索/打开请求体。
 * 被 main/hotkey、main/launcher、quickHandlers、preload、Quick 渲染层共同引用。
 */
export type QuickCommandKind = 'app' | 'plugin' | 'action';

export interface QuickPluginPresentation {
    title: string;
    glyph?: string;
    icon?: string;
}

export interface QuickThemeAppearance {
    mode: AppearanceColorMode;
    tokens: Record<string, string>;
    fonts: AppearanceFonts;
    components: AppearanceComponents;
    animation: AnimationLevel;
    resources: {
        fonts: Array<{
            family: string;
            url: string;
        }>;
    };
}

/** 只记录原生启动成功的事实，不限定提供者如何维护最近使用。 */
export interface QuickThemeOpenedReceipt {
    sequence: number;
    stateKey: string;
    at: number;
    query: string;
}

/** 结果更新后旧句柄失效；不会向主题泄露启动路径或载荷。 */
export interface QuickThemeItem {
    id: string;
    kind: QuickCommandKind;
    title: string;
    subtitle: string;
    group: string;
    /** Host-published image bytes only, never filesystem or plugin package paths. */
    icon?: string;
    action?: QuickActionId;
}

/** A native directory descriptor. IDs are session capabilities, not launch targets. */
export interface QuickThemeCatalogItem extends Omit<QuickThemeItem, 'group'> {
    /** Stable opaque identity for private state, never a launch capability or local path. */
    stateKey: string;
    aliases: string[];
    content?: QuickContentMatch;
    textInput?: PluginFeatureInput;
    provider?: boolean;
}

export type ShellView = 'home' | 'settings' | 'plugin';

/** Tab 呈现方式：classic 顶栏条 / orb 左侧悬浮圆形轨道 */
export type TabStyle = 'classic' | 'orb';

/** 动画效果强度：low 静态开屏（内置主题默认） / medium 标准动效 / high 加强动效 */
export type AnimationLevel = 'low' | 'medium' | 'high';

export type ThemeChromePart = 'classic' | 'rail' | 'dock';

export interface ThemeSettingsFieldDescriptor {
    /** 仅当前会话有效的不透明 ID，不编码设置键或文件目标。 */
    id: string;
    label: string;
    type: 'switch' | 'select' | 'number' | 'color';
    value: ThemeSettingsValue;
    options?: Array<{
        label: string;
        value: ThemeSettingsValue;
        description?: string;
    }>;
    min?: number;
    max?: number;
    step?: number;
    /** 说明文本；与原生默认页展示的同一份文案。 */
    help?: string;
    /** 字段级说明（比 help 更短，用于标题旁的补充）。 */
    description?: string;
    /** 当前值被其它字段锁定时为 true；隔离页应把它渲染成不可编辑。 */
    disabled?: boolean;
    /** 主题声明的呈现偏好；隔离页可自行选择是否采纳。 */
    presentation?: ThemeSettingPresentation;
    /** Editing another plugin's preferences always requires a native confirmation. */
    confirmation?: boolean;
}

export type NativeSettingsSection = 'general' | 'theme' | 'dev' | `p:${string}`;

export type ThemeSettingsValue = string | number | boolean | null;

export interface PluginBackgroundBlob {
    id: string;
    bytes: number;
}

export interface PluginBackgroundLegacyDocument {
    /** Opaque source identity. Commit must reject a changed source. */
    token: string;
    document: string;
}

export interface PluginBackgroundSearchItem {
    id: string;
    title: string;
    subtitle?: string;
    code?: string;
    payload?: unknown;
}

export interface PluginBackgroundSearchContext {
    requestId: number;
    deadlineAt: number;
    signal: {
        isAborted(): boolean;
        throwIfAborted(): void;
        onAbort(callback: () => void): () => void;
    };
    onCancel(callback: () => void): () => void;
}

/** 普通启动入口的原生目标。 */
export type PluginLaunchTarget = 'quick' | 'shell';

export interface ThemeSettingsGroup {
    id: string;
    title: string;
    /** English title; the host falls back to `title` when absent. */
    titleEn?: string;
    description?: string;
    /** English description; falls back to `description` when absent. */
    descriptionEn?: string;
    fields: ThemeSettingsField[];
}

export type ThemeColorToken = '--bg' | '--surface' | '--surface-2' | '--surface-3' | '--text' | '--text-2' | '--text-3' | '--accent' | '--ok' | '--warning' | '--danger' | '--border' | '--border-strong' | '--link';

/** 页面加载与任务进度使用的角色标识。软件开屏由主题的 splash 配置控制。 */
export type LoadingRunner = 'sprout' | 'courier';

export type SettingsPageTransition = 'slide' | 'fade' | 'none';

export type PluginDetailTransition = 'pop' | 'card' | 'fade' | 'none';

export type ThemeBackgroundKind = 'none' | 'gradient' | 'color' | 'image' | 'video';

export type ThemeBackgroundPalette = 'theme' | 'dawn' | 'mint' | 'linen' | 'peach' | 'ocean' | 'forest' | 'ink';

/**
 * 开屏编排参数：只描述「怎么播」，不携带可执行代码或外部页面。
 *
 * 开屏是启动第一屏，若允许主题加载自己的 HTML，启动就要多一层原生表面和握手，
 * 首屏变慢的风险直接转成白屏风险。所以这里做成纯参数：主题决定标识怎么组装、
 * 副标题写什么、退场怎么走，渲染仍由壳完成，启动路径不增加任何加载。
 */
export interface SplashChoreography {
    /** 标识组装方式；缺省 inherit。 */
    markStyle?: SplashMarkStyle;
    /** 退场方式；缺省 fade。 */
    exitStyle?: SplashExitStyle;
    /** 标题下方一行说明，最长 40 字；缺省不显示。 */
    subtitle?: string;
    /** 整段编排时长倍率（0.6–1.6）；缺省 1。 */
    tempo?: number;
}

/** 所有者只将指定的已完成私有文件或后台图片委派给这一个窗口。 */
export interface AuxiliaryResource {
    key: string;
    kind: 'file' | 'backgroundImage';
    id: string;
    name: string;
}

export type DeadlineTaskData = null | boolean | number | string | DeadlineTaskData[] | {
    [key: string]: DeadlineTaskData;
};

export interface DeadlineTaskStep {
    id: string;
    durationMs: number;
    data?: DeadlineTaskData;
    notification?: {
        title: string;
        body: string;
    };
}

export interface McpToolResult {
    content: McpContentBlock[];
    /** Must be JSON-serializable. False, zero and null are meaningful results. */
    structuredContent?: unknown;
    isError?: boolean;
}

export interface McpHandlerContext {
    requestId: string;
    /** Absolute Unix time in milliseconds. */
    deadlineAt: number;
    /** Runs immediately if already cancelled; returns an unsubscribe function. */
    onCancel(callback: () => void): () => void;
}

export type NotificationLevel = 'info' | 'success' | 'warn' | 'error';

export type NotificationFormat = 'text' | 'html' | 'markdown';

export type NotificationPosition = 'top' | 'center' | 'bottom-right';

/** 通知投递渠道：应用内覆盖窗卡片，或操作系统通知。 */
export type NotificationChannel = 'in-app' | 'system';

/** 背景类型：无 / 纯色 / 静态图 / 动效视频（mp4/webm，类 Wallpaper Engine） */
export type BackgroundType = 'none' | 'color' | 'image' | 'video';

/** 宿主提供的背景动效与启动 Logo 编排。插件不能注入脚本或 shader。 */
export type BackgroundEffectPreset = 'fold' | 'aurora' | 'orbit' | 'ripple' | 'tunnel';

export interface BackgroundEffectBase {
    /** 主题包内唯一的安全短 ID（字母开头，最多 48 字符）。 */
    id: string;
    name: string;
    description?: string;
    /** 启动 Logo 的编排；未指定时由宿主按背景选择。 */
    logoStyle?: BackgroundEffectPreset;
}

/**
 * 系统权限状态：
 *  - granted 已授权
 *  - not-determined 尚未询问过（首次实际使用时系统会弹授权窗）
 *  - denied 已被用户在系统设置里拒绝
 *  - restricted 被管理策略锁定，用户自己改不了
 *  - unknown 本平台查不到状态（不拦截）
 *  - not-applicable 本平台或本场景不需要该授权
 */
export type SystemPermissionStatus = 'granted' | 'not-determined' | 'denied' | 'restricted' | 'unknown' | 'not-applicable';

export interface PluginActivationRequest extends PluginEnterPayload {
    requestId: string;
    reason: PluginActivationReason;
    /** 屏幕快捷命令按下时的指针所在屏；不支持指针定位的平台为主屏。 */
    shortcutDisplayId?: number;
    entryId?: string;
    enabled?: boolean;
    deadlineAt: number;
    signal: PluginActivationSignal;
    onCancel(callback: () => void): () => void;
}

export type PluginCommandOutcome = {
    type: 'done';
} | {
    type: 'view';
    target: PluginLaunchTarget;
};

export interface PluginStoredFileListOptions {
    cursor?: string;
    limit?: number;
}

export interface PluginStoredFilePage {
    items: PluginStoredFile[];
    nextCursor: string | null;
}

export interface PluginStoredFileReadOptions {
    /** Nonnegative safe integer. At or beyond EOF returns an empty buffer. */
    offset?: number;
    /** 1..524288 bytes; defaults to 524288. Zero is not a valid read length. */
    length?: number;
}

export interface PluginStoredFileChunk {
    file: PluginStoredFile;
    offset: number;
    bytes: ArrayBuffer;
    nextOffset: number | null;
}

export interface PluginStoredFileExportOptions {
    defaultName?: string;
}

export interface PluginStoredFileExportResult {
    ok: true;
    path: string;
    size: number;
}

export type PluginAsset = PluginAssetMeta;

/** Supply exactly one representation; data URLs carry their own MIME type. */
export type PluginAssetPutInput = {
    name?: string;
    assetId?: string;
} & ({
    bytes: ArrayBuffer;
    mime: PluginAssetMime;
    dataUrl?: never;
} | {
    dataUrl: string;
    bytes?: never;
    mime?: never;
});

export interface PluginAssetPutResult extends PluginAsset {
    /** @deprecated Compatibility only. Render with assets.get(); this path grants no filesystem access. */
    path: string;
}

export interface PluginAssetGetResult {
    dataUrl: string;
    mime: string;
    bytes: number;
}

/** 插件私有存储使用不透明 ID 定位资源；文件系统路径不是访问凭据。 */
export interface PluginBlob {
    id: string;
    bytes: number;
}

export type QuickActionId = 'open-market' | 'open-settings' | 'refresh-apps';

export interface QuickContentMatch {
    type: QuickContentType;
    source?: string;
    flags?: string;
    minLength: number;
    maxLength?: number;
    /** img/files: lowercase extension allowlist (no dot). Empty means any supported type. */
    extensions?: string[];
    /** files only: accept directory entries. */
    allowDirectory?: boolean;
    /** files only: accepted entry count bounds (defaults 1..20). */
    minCount?: number;
    maxCount?: number;
}

export interface HomeCatalogItem {
    pluginId: string;
    name: string;
    description?: string;
    category?: string;
    author?: string;
    version?: string;
    /** 当前市场快照中是否收录该插件，与是否已安装或加载开发版相互独立。旧宿主可省略。 */
    inMarket?: boolean;
    installed?: boolean;
    enabled?: boolean;
    icon?: string | null;
    color?: string;
    glyph?: string;
    tags?: string[];
    featured?: boolean;
    screenshots?: string[];
    packageSize?: number;
    installs?: string;
    latestVersion?: string;
    /** At most 16 validated cards from this installed, enabled plugin. */
    homeCards?: HomeCatalogCard[];
}

/**
 * 主题包只声明控件呈现偏好；具体交互与样式由宿主负责，不支持时回退到标准控件。
 */
export type ThemeSettingPresentation = 'segmented' | 'cards' | 'dropdown' | 'slider-cluster' | 'transparency';

export interface ThemeSettingsField {
    key: string;
    label: string;
    /** English label; the host falls back to `label` when absent. */
    labelEn?: string;
    type: 'color' | 'slider' | 'switch' | 'select' | 'font' | 'media' | 'token';
    default: ThemeSettingValue;
    binding: ThemeSettingBinding;
    min?: number;
    max?: number;
    step?: number;
    options?: ThemeSettingOption[];
    /** Preferred widget shape; the host validates it against the field's type and binding. */
    presentation?: ThemeSettingPresentation;
    help?: string;
    /** English help text; falls back to `help` when absent. */
    helpEn?: string;
    visibleWhen?: {
        field: string;
        equals: string | number | boolean;
    };
    /**
     * Kept visible but not editable while any listed condition holds; stored values are preserved.
     * `not` inverts one condition, which is how mutually exclusive settings are declared.
     */
    disabledWhen?: ThemeFieldCondition | ThemeFieldCondition[];
}

/** 开屏标识的组装方式；`inherit` 表示沿用背景效果声明的 logoStyle 或宿主默认。 */
export type SplashMarkStyle = 'inherit' | 'fold' | 'aurora' | 'orbit' | 'ripple' | 'tunnel' | 'none';

/** 开屏退场方式：整屏淡出、横向擦除、轻微缩小后淡出。 */
export type SplashExitStyle = 'fade' | 'wipe' | 'scale';

export type McpContentBlock = ({
    type: 'text';
    text: string;
} | {
    type: 'image';
    data: string;
    mimeType: string;
} | {
    type: 'audio';
    data: string;
    mimeType: string;
} | {
    type: 'resource_link';
    uri: string;
    name: string;
    title?: string;
    description?: string;
    mimeType?: string;
    size?: number;
} | {
    type: 'resource';
    resource: {
        uri: string;
        mimeType?: string;
    } & ({
        text: string;
    } | {
        blob: string;
    });
}) & {
    annotations?: McpContentAnnotations;
};

export type PluginActivationReason = 'quick' | 'workspace' | 'shortcut' | 'settings' | 'open-with' | 'launcher' | 'mcp' | 'index-sync' | 'resident-restore' | 'resident-setting' | 'widget';

/** Function-based cancellation survives Electron's isolated contextBridge. */
export interface PluginActivationSignal {
    isAborted(): boolean;
    throwIfAborted(): void;
    onAbort(callback: () => void): () => void;
}

export interface PluginStoredFile {
    id: string;
    extension: string;
    size: number;
    createdAt: number;
}

export interface PluginAssetMeta {
    /** Opaque identifier. Pass it back unchanged, including any existing suffix. */
    assetId: string;
    name: string;
    mime: string;
    bytes: number;
    createdAt: number;
}

export type PluginAssetMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

/** Validated declaration, not an evaluated match. The selected theme owns matching. */
export type QuickContentType = 'text' | 'regex' | 'over' | 'img' | 'files';

/** Public presentation only; the host resolves the current declaration's launch code. */
export interface HomeCatalogCard {
    id: string;
    title: string;
    glyph?: string;
    color?: string;
    explain?: string;
}

export type ThemeSettingValue = string | number | boolean | BackgroundConfig | null;

/** 绑定只能指向宿主定义的外观语义，不能携带 CSS 选择器或可执行表达式。 */
export type ThemeSettingBinding = {
    target: 'token';
    key: ThemeColorToken;
} | {
    target: 'layout';
    key: ThemeLayoutKey;
} | {
    target: 'background';
    key: ThemeBackgroundKey;
} | {
    target: 'component';
    key: ThemeComponentKey;
} | {
    target: 'font';
    key: ThemeFontKey;
} | {
    target: 'splash';
    key: ThemeSplashKey;
} | {
    target: 'notification';
    key: ThemeNotificationKey;
} | {
    target: 'animation';
    key: 'level' | 'runner';
};

export interface ThemeSettingOption {
    label: string;
    /** English label; the host falls back to `label` when absent. */
    labelEn?: string;
    value: string | number | boolean;
    description?: string;
    /** English description; falls back to `description` when absent. */
    descriptionEn?: string;
    /** Host-rendered thumbnail; omitted options render a text-only card. */
    preview?: ThemeSettingOptionPreview;
}

export interface ThemeFieldCondition {
    field: string;
    equals: string | number | boolean;
    not?: boolean;
}

export interface McpContentAnnotations {
    audience?: Array<'user' | 'assistant'>;
    priority?: number;
    lastModified?: string;
}

export type ThemeLayoutKey = 'variant' | 'density' | 'gap' | 'sidebarWidth' | 'contentWidth' | 'columns' | 'tabStyle' | 'cardOpacity' | 'marketCardOpacity' | 'downloadOpacity' | 'settingsTransition' | 'detailTransition' | ThemeTabStripKey | ThemeOrbKey;

export type ThemeBackgroundKey = 'texture' | 'intensity' | 'speed' | 'direction' | 'effect' | 'media' | 'warmth' | 'grain' | 'scale' | 'wash' | 'kind' | 'palette' | 'color' | 'opacity' | 'fit';

export type ThemeComponentKey = 'controlRadius' | 'cardRadius' | 'panelRadius' | 'borderWidth';

export type ThemeFontKey = 'body' | 'heading' | 'mono' | 'scale' | 'cjk' | 'latin';

/**
 * 可作为主题设置绑定目标的 splash 键。
 * `choreography` 是整块编排对象，不是标量，因此不参与逐字段绑定。
 */
export type ThemeSplashKey = 'type' | 'media' | 'opacity';

export type ThemeNotificationKey = keyof ThemeNotificationStyle;

/** 选项缩略图仅接受已校验的色块或声明插件包内资源，不执行内容。 */
export type ThemeSettingOptionPreview = {
    kind: 'swatch';
    stops: [
        string,
        string
    ];
} | {
    kind: 'asset';
    src: string;
};

/** Options a theme can expose for the classic top tab strip. */
export type ThemeTabStripKey = 'tabOpacity' | 'tabAutoHide';

/** Which window edge the orb rail docks to. The native view bounds mirror this value. */
export type ThemeOrbKey = 'orbDock';

declare global { interface Window { enest: EnestPluginApi; /** @deprecated Use enest. */ zapi: EnestPluginApi; /** Dedicated workspace surfaces only. */ enestWorkspace?: EnestWorkspaceApi; /** Compatibility alias for enestWorkspace. */ enestHome?: EnestHomeApi; /** Isolated Quick theme pages only. */ enestQuick?: EnestQuickApi; /** Isolated theme chrome renderers only. */ enestChrome?: ThemeChromeApi; /** Isolated settings pages only. */ enestSettings?: EnestSettingsApi; /** Sandboxed background pages only. */ enestBackground?: PluginBackgroundBridge; /** Auxiliary pages only. */ enestAux?: AuxiliaryPageApi; /** Sandboxed tray card pages only. */ enestTray?: EnestTrayCardApi } }
export {}
```
