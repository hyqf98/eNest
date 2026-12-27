# enest API 完整参考

eNest 在普通插件主页面注入 **`window.enest`**，同时通过 **`window.zapi`** 暴露相同的 API。两者供调用的能力相同，不要依赖跨 `contextBridge` 后的对象引用相等。沙箱后台、辅助页和隔离主题页只获得各自的专用桥，不获得此完整 API。

> **`zapi` 为 deprecated 历史别名**：当前保留兼容，新代码统一使用 `enest.*`。普通插件页面使用 `window.enest`；不要将别名当作旧宿主缺失新能力的兜底，也不承诺尚未发布的移除版本。

跨进程能力调用进入主进程，完成 **窗口 / 主 frame / 精确 origin / 运行代次校验 → pluginId 匹配 → 亲手操作资格检查 → 方法分发**。会弹系统窗口、抢用户焦点的操作只认亲手的点击；其余能力后台同样可用。同步读取当前模式、注册本地事件监听等 preload 操作不因此获得新的原生能力。

```js
const api = window.enest
```

?> **命名约定**：文档与示例统一以 `enest.*` 书写。

## 公开方法的契约说明

新增或修改公开方法时，用下面的字段写方法说明。调用者应当能仅凭这份说明判断：能不能调、调用成功做成了什么、失败后能否重试。不要从 TypeScript 声明推导是否需要亲手操作，也不要据此推断目标平台可用性。

| 字段 | 必须交代的内容 |
| --- | --- |
| 调用入口与亲手操作 | 完整方法名、在哪种页面或后端可用、是否需要用户亲手点击，以及是否受系统权限限制。MCP 不代替用户点击。 |
| 输入与预算 | 必填/可选、默认值、单位、合法范围，以及适用的字节数、条数、并发或分页上限。路径和短期句柄不能互换。 |
| 成功语义 | 返回值和事件各代表什么：已接收、当前实例可见、持久化提交或任务完成。回执与真正的完成点不同时，两者分别写。 |
| 失败、取消与清理 | 拒绝、无数据、不支持平台如何区分；说明能否安全重试，以及任务、句柄、监听或流由谁释放。不能把超时或回执丢失当作没有副作用。 |
| 平台与兼容 | 指明 OS、架构、桌面会话或系统授权的限制；说明能力不存在时的处理、兼容别名及迁移方式。没有原生验证时，不写“全平台通过”。 |

例如 `enest.storage.set` 的 Promise 成功表示缓冲写已接受，不是磁盘提交回执；在关闭前需要确认提交时应等待 `enest.storage.flush()`，一组 KV 操作需要一次提交时用 `enest.storage.commit(operations)`。不要把该保证扩展到图片和文件。见[存储标准](storage.md)、[错误说明](errors.md)及[宿主端接入链路](host-development.md#扩展公共-api-的完整链路)。

---

## 隔离主题页面 API

普通插件页面使用 `window.enest`；Workspace 使用专用 `window.enestWorkspace`；V2 主题包声明 `quick: { version: 1, entry }` 的 Quick 页面只获得 **`window.enestQuick`**，不可复用普通插件或壳子 API。

`enestQuick.ready()` 通知首帧就绪；`getState()` 与 `onState(listener)` 获取当次展示快照；`onFocus(listener)` 处理宿主焦点请求；`action(request)` 提交受限查询、过滤、选中、打开、展开、市场入口、隐藏、业务插件返回／固定／聚焦及有界布局请求。`state.read()/state.write(value, expectedRevision)` 提供当前提供者有界 JSON/CAS 私有存储；目录 `stateKey` 与成功启动 `opened` 回执供其实现自己的近期/偏好模型，不接受 stable key 作为启动授权。结果 ID 是短期不透明句柄；真实启动请求、文件路径、全量设置与其它提供者历史不出桥。主题页不能凭自己发送的按键消息伪造用户授权。详细声明、可运行示例、原生几何限制及失败回退见[主题包标准](themes.md#quick-自绘页面-v1)，参数以自动生成的 `EnestQuickApi` 为准。

主题自绘设置页使用 `window.enestSettings` 的 `ready/getState/onState/action`，只获得安全字段描述符与可进入的原生分组；Workspace 没有完整设置读取权。主题导航使用 `window.enestChrome`，不能通过该桥获得普通插件的业务能力。各桥的入口、手势、归属与清理规则见[设置页面](settings-and-windows.md)、[Workspace](home.md)与[Chrome](chrome.md)。

## MCP 工具处理器

普通插件通过 `contributes.mcpTools` 声明工具，在业务初始化后调用一次 `enest.mcp.registerHandlers(handlers)`；处理器键集合须与 manifest 完全一致，不得依赖前台 `onEnter` 才注册。MCP 调用不弹系统窗口，也不能代替用户点击。服务默认关闭，管理入口位于可信宿主设置页「通用 → MCP 服务」；普通插件与隔离主题页不获得管理接口，第三方主题快照不发布 MCP 原生分组。完整声明、结果、取消、限额与目标平台验收边界见 [MCP 工具贡献](mcp.md)。

## 调用模型

```text
插件页                          主进程
──────                          ──────
await enest.ui.setTitle('x')
        │
        ▼
preload call('ui.setTitle', ['x'])
        │  ipc invoke  plugin:call
        ▼
                              sender ∈ PluginHost? ──否──► unauthorized sender
                              request.pluginId 匹配? ──否──► plugin id mismatch
                              method 已知?          ──否──► unknown method
                              需要亲手操作且无手势? ──是──► interaction-required
                              缺系统权限?           ──是──► permission-denied
                              dispatch(method, args)
        │
        ▼
resolve({ ok: true, data })
```

失败时 Promise **reject**，`Error.message` 为上图中的错误字符串（见 [错误码](errors.md)）。

**能力按是否打断用户分类**：会弹系统窗口、抢焦点的操作（文件选择与保存、拖入确认、外部浏览器、网页登录、回贴、置顶与悬浮、辅助窗口、呼出小窗、启动栏、打开宿主设置、结束进程）只在用户亲手点击时执行；后台运行和 MCP 调用返回 `interaction-required`。不弹窗口的能力（截图、录屏、剪贴板读写、联网、通知、存储、设置、热键、贡献点、密钥库）在任何运行方式下都可用。宿主不会弹插件的权限询问框，设置页也没有插件权限页；插件清单不声明权限。操作系统层的授权由宿主统一处理，见 [系统能力与系统权限](permissions.md)。

?> **开发态差异**：开发者控制台只有开发模式，壳按 `package.json` 自动识别源码形态（框架 HMR / 静态源码 / 离线产物预览），没有 dev/prod 切换。连接开发服务时放宽 script CSP 并放行该 origin 的 HMR WebSocket；静态源码或按产物目录预览时使用与正式安装一致的生产 CSP 与标准产物路径。开发服务下可用的内联脚本等宽松行为，只有在按产物目录预览（或解包 `.enestplugin`）时才会被生产 CSP 拒绝，从而暴露问题。声明 `backend` 或 `background` 的插件，首次打开或重载时若产物入口缺失，壳会按 `package.json` 的构建命令自动构建一次；构建失败不阻止页面打开，`backend.call` / `background.call` 返回缺失产物与构建命令。启动命令解析与自动识别见[开发加载](debug.md)。

---

## 方法索引

插件自绘设置、`page` 入口与 Quick / 桌面原生容器的职责划分见[自绘设置与窗口边界](settings-and-windows.md)。普通插件不获得全量壳设置或原生窗口管理 API。

AI 配置、局域网分享、数据库、中间件和 SSH 使用插件自己的适配器及 `enest.backend.call`；壳不提供 `agent`、`net.share`、`db`、`mw`、`ssh` 专用 API。番茄钟周期/统计位于插件，通用后台计划用 `deadlineTasks`。旧开发包须更新到配套版本，见[本机后端与迁移](backend.md)。

剪贴板历史属于 clipboard 插件的沙箱后台；选区、录制和贴图属于插件仓的 `@enest/native-surfaces`。原生 `window.enest` 不提供 `clipboard.history.*`、`screen.selectRegion`、`screen.record.*` 或 `pin.*`。宿主保留剪贴板原生读写/观察、`screen.capture/displays/windows`、通用 `background`、`auxiliary` 与私有 `files.stream`；历史上的能力名不对应同名业务 API。

| 命名空间 | 方法 | 说明 |
|---------|------|------|
| `backend` | `call(method, args?, { timeoutMs? }?)` | 调用本插件的 Node 后端；事件经 backend.event 接收，见[后端协议与预算](backend.md) |
| `backend` | `stop()` | 终止本实例的后端与在途请求；确认回收后才可重建，不控制其它插件 |
| `service` | `status()` | 本插件声明的常驻服务（`backend.service`）的运行状态；状态变化经 `service.changed` 推送，见[常驻服务](backend.md#常驻服务) |
| `mcp` | `registerHandlers(handlers)` | 注册当前普通插件页面的工具处理器，不启用服务、不授予管理权，见[MCP 工具贡献](mcp.md) |
| `ui` | `setTitle(title)` | 设置 Tab 标题 |
| `ui` | `setIcon(icon)` | 设置 Tab 图标 |
| `ui` | `setBadge(badge)` | 设置角标 |
| `ui` | `resize(size)` | 兼容尺寸建议，保持容器尺寸 |
| `ui` | `setHeight(height)` | 兼容高度建议，保持容器尺寸 |
| `ui` | `openInShell()` | 需亲手操作。将本插件现有 View 移到主窗，不新建实例或重载，见[布局与位置](settings-and-windows.md#布局模式与原生位置) |
| `ui` | `openSettings()` | 需亲手操作。打开可信宿主设置并定位本插件，不返回全量设置 |
| `ui` | `setInputContext(context)` | 声明编辑器、终端或弹层的输入归属，避免 Quick 抢占按键 |
| `ui` | `focus()` / `focusSearch()` | 均需亲手操作。聚焦当前插件，或返回 Quick 全局搜索；不创建新实例 |
| `ui` | `dismissQuick()` | 需亲手操作。提交即收起 Quick 小窗（仅 quick 挂载者生效） |
| `ui` | `hide()` | 需亲手操作。让出前台：Quick 挂载收起小窗，主窗挂载最小化，不改变挂载关系 |
| `ui` | `enterFloat(options?)` | 请求置顶时需亲手操作；`alwaysOnTop: false` 不受限。把本插件现有 View 迁入悬浮窗：无标题栏、可拖动缩放、不进任务栏，见[布局与位置](settings-and-windows.md#布局模式与原生位置) |
| `ui` | `exitFloat()` | 需亲手操作。退出悬浮窗，View 迁回主窗 Tab（不重载） |
| `ui` | `getPlacement()` / `onPlacementChange(cb)` | 当前挂载位置 `shell` / `quick` / `detached` / `float` 及其变更 |
| `ui` | `toast({ title?, body?, format?, position?, level?, duration?, channel? })` | 当前原生容器内的安全富文本通知，或系统通知 |
| `ui` | `getThemeTokens()` | 读主题变量（别名） |
| `ui` | `onThemeChange(cb)` | 订阅主题变更 |
| `theme` | `getTokens()` | 读当前主题变量 |
| `theme` | `register(pack)` | 注册主题包（≤8 个/插件） |
| `theme` | `getAppearance()` / `onAppearanceChange(cb)` | 读取、订阅带 revision 的统一外观；订阅先于初始读取 |
| `home` | `register(contribution)` | 确认本插件当前 manifest 的精确首页声明；来源由宿主绑定，不激活主题或首页，见[完整首页](home.md) |
| `hotkey` | `register(acc, opts?)` | 注册全局热键 |
| `hotkey` | `unregister(acc)` | 注销全局热键 |
| `hotkey` | `onHotkey(cb)` | 订阅热键触发 |
| `i18n` | `getLocale()` | 读壳子语言 |
| `i18n` | `onLocaleChange(cb)` | 订阅语言变更 |
| `launch` | `getContext()` / `registerHandlers(handlers)` | 区分 view/command/index-sync/resident；登记实际完成后才 ACK 的启动处理器 |
| `contribute` | `replaceLaunchIndex(entries)` | 原子替换本插件的持久化可搜索条目；不接收全局查询 |
| `contribute` | `launchIndexState()` / `markLaunchIndexDirty()` | 读取 revision/dirty；业务持久化前标脏，避免崩溃后保留旧目录 |
| `contribute` | `registerQuickProvider(meta)` | 注册会接收全局搜索文本的动态 Quick provider |
| `contribute` | `unregisterQuickProvider(id)` | 注销 provider |
| `contribute` | `onQuickQuery(cb)` | 订阅 Quick 搜索查询（资格来自 `registerQuickProvider`，纯订阅不额外校验） |
| `contribute` | `respondQuickQuery(reqId, items)` | 回传当前 provider 的查询结果 |
| `tray` | `onCardQuery(cb)` / `respondCard(reqId, data)` | 订阅面板打开时的卡片内容请求并回传；资格来自清单 `contributes.trayCards` |
| `tray` | `onAction(cb)` | 订阅托盘动作（卡片请求打开主界面时） |
| `tray` | `setMenuState(id, state)` | 改写本插件清单里已声明菜单项的文案或勾选 |
| `tray` | `setToolTip(text)` | 改托盘图标的悬停提示 |
| `settings` | `register(section)` | 注册设置分组 |
| `settings` | `get(key)` | 读插件设置 |
| `settings` | `set(key, value)` | 写插件设置 |
| `settings` | `onChange(cb)` | 订阅本插件设置的已确认变更，返回取消订阅函数 |
| `storage` | `get/set/remove/clear/flush/commit` | 持久化 KV；set/remove 入队，flush/commit 返回显式提交回执 |
| `storage.session` | `get/set/remove/clear` | 会话态 KV |
| `storage.blobs` | `put/get/remove` | deprecated 兼容适配，与 assets 使用同一图片服务与配额，旧 ID 继续可用 |
| `storage.assets` | `put/list/get/remove` | 推荐图片入口；互斥接收 `{bytes,mime}` 或 `{dataUrl}`，可选 `name/assetId`；单文件32MiB、每插件合计1GiB/10,000项，含旧附件；稳定ID可原样覆盖，`delete`为remove兼容别名，见[存储标准](storage.md) |
| `storage.files` | `import/list/get/remove/export/reveal` | 从已授权句柄导入；按私有 ID 分页、分块读取、删除；`export` 需亲手操作，经原生保存对话框选定位置后导出；`reveal` 需亲手操作，在系统文件管理器中定位私有文件，均不接收路径 |
| `background` | `call(method, args?, { timeoutMs? }?)` | 调用本插件沙箱后台的私有方法，不是 Node 后端 |
| `auxiliary` | `open/send/close/list` | `open` 需亲手操作；`send/close/list` 不受限。辅助页只有 `enestAux` |
| `enestAux` | `placeWidget(rect)` | 选择已启用插件声明的小组件；不返回插件清单或数据 |
| `files.stream` | `open/write/finish/abort` | 当前实例的有界私有输出流，不接受目标路径 |
| `runtime` | `acquireActivity(reason?)` / `releaseActivity(token)` | 当前运行代次的显式活动租约；每实例128份、全局4096份，不阻止显式关闭 |
| `clipboard` | `capabilities()` / `requestPermission()` | 查询平台能力 / 请求辅助功能的系统权限；`requestPermission` 需亲手操作 |
| `clipboard` | `readText()` | 读纯文本 |
| `clipboard` | `writeText(text, options?)` / `writeFiles(paths)` | 写纯文本 / 文件引用 |
| `clipboard` | `readImage()` | 读图片 dataURL |
| `clipboard` | `writeImage(dataUrl)` | 写图片 |
| `clipboard` | `paste()` | 需亲手操作。将已复制内容回贴到宿主捕获的原应用 |
| `clipboard` | `inspectFiles(paths)` / `revealFile(path)` | `revealFile` 需亲手操作。只检查已授权文件；定位前由原生选择确认签发能力 |
| `screen` | `capture({ displayId?, bounds? })` | 截图；后台同样可用，缺系统屏幕录制权限时宿主提示 |
| `screen` | `displays()` | 显示器几何、缩放与主屏标记，不读取屏幕内容 |
| `screen` | `windows(displayId?)` | 截图选区吸附候选（窗口可见矩形，相对目标屏 DIP）；只读边界，仅 macOS 有值 |
| `permission` | `status(kind)` | 只查系统权限状态，不弹任何窗口；后台同样可用 |
| `permission` | `request(kind)` | 查状态，缺权限时弹宿主说明框；需亲手操作 |
| `net` | `fetch({ url, method?, headers?, body?, bodyBase64?, auth?, timeoutMs?, stream? })` | 受控 HTTP(S) / 流式 / SSE；`bodyBase64` 为二进制请求体（≤8MB，multipart 上传等）；`auth.secretRef` 由主进程从本插件 vault 解引用注入鉴权头（默认 `Authorization: Bearer`，可改 header/scheme），密钥不回到页面 |
| `net.websocket` | `connect/send/close` | 走宿主代理的受控 WebSocket，连接绑定当前实例，见[文件句柄与 WebSocket](#文件句柄与-websocket-新接口) |
| `net.websocket` | `onMessage(cb)` / `onClose(cb)` | 订阅本插件连接的消息与关闭事件；二进制消息以 base64 传输 |
| `net.socket` | `connect/send/close/list` / `serveWs(socketId)` | 出站 TCP + 本地 ws 桥 |
| `net` | `onNetData(cb)` / `onNetClose(cb)` / `onChunk(cb)` | `net.data` / `net.close` / `net.chunk` 事件 |
| `fs` | `rename(input)` / `renameBatch(input)` | 仅可写句柄对应文件的同目录改名；批量操作需宿主确认，见[系统文件](permissions.md#系统文件句柄不是路径) |
| `localFiles` | `pick(options?)` / `pickSave(options?)` | 需亲手操作。获取当前实例的文件或目录句柄；保存位置由原生选择器确定，见[系统文件](permissions.md#系统文件句柄不是路径) |
| `localFiles` | `imageInbox(choose/start/stop/revoke/status)` | `choose` 与 `revoke` 需亲手操作；`start`、`stop`、`status` 不受限。管理本机单目录的新图片授权 |
| `localFiles` | `fromDrop(files)` | 需亲手操作。将本机拖入文件交由用户确认后签发句柄，不将路径字符串当作授权 |
| `localFiles` | `read(input)` / `list(input)` / `reveal(handleId)` | `reveal` 需亲手操作。读取已选文件、列出授权目录或在文件管理器定位；不支持任意路径访问 |
| `localFiles` | `open(handleId)` / `trash(handleId)` | 均需亲手操作。用系统默认应用打开或移入回收站；只接受当前实例的普通文件/目录句柄，打开拒绝执行文件与快捷方式，移入回收站不再额外弹确认框 |
| `localFiles` | `trashChildren(entries)` | 需亲手操作。按可写目录句柄和文件身份把子项移入系统回收站，返回成功下标 |
| `localFiles` | `watch({ handleId, relativePath?, recursive? })` / `unwatch(watchId)` / `onWatch(cb)` | 非交互。监听已授权目录，加 `recursive` 连子目录一起；每实例最多 8 个（递归 4 个），事件带相对路径 |
| `localFiles` | `grantDirectory({ key?, path?, access?, purpose? })` / `directoryGrant()` / `directoryGrants()` / `revokeDirectory(key?)` | 授权和撤销需亲手点击，查询非交互。用户在原生选择框里确认一个目录，授权跨实例、跨重启长期有效 |
| `localFiles` | `prepareDrag(input)` / `startDrag(exportId)` / `endDrag()` | `startDrag` 需亲手操作。为已授权句柄准备并启动系统拖出，结束后回收拖出状态 |
| `sys` | `processes()` / `ports()` / `cpuUsage()` / `kill(pid, opts)` | 本机进程 / 端口 / CPU 占用；`kill` 需亲手操作，执行前弹一次原生确认框，插件的 `confirmed` 参数不能代替 |
| `shell` | `openExternal(url)` | 需亲手操作。系统浏览器打开 |
| `shell` | `login(request)` | 需亲手操作。应用内窗口登录外部站点，会话 cookie 交回插件 |
| `shell` | `saveFile(payload)` / `saveTextFile(payload)` | 需亲手操作。用户经原生对话框选定保存位置后写入 |
| `shell` | `resolvePath(input)` | 本地路径词法归一与存在性探测；不读取文件内容、不授予读写能力 |
| `launcher` | `pickTarget()` / `authorizeSession()` | 需亲手操作。原生菜单选择要固定的程序或插件，或为本次会话授权启动栏，见[固定程序与呼出 Quick](#固定程序与呼出-quick) |
| `launcher` | `showQuick()` / `showWorkspace()` | 需亲手操作。呼出宿主检索窗口，或回到本插件已有窗口 |
| `launcher` | `activateTarget(id)` / `forgetTarget(id)` / `endSession()` | 启动已选目标、取消固定、结束启动栏会话 |
| `deadlineTasks` | `start/get/pause/resume/skip/cancel/onChange` | 插件自定义持久化步骤计划；不含业务周期/统计 |
| `droplet` | `notify/startActivity/updateActivity/endActivity` | 在屏幕顶部的水滴屏上显示消息与进行中的活动；开关默认关闭，关闭时全部拒绝 |
| `quickInput` | `configure({placeholder?,value?})` / `release()` / `escape()` / `readContext()` / `onChange(cb)` / `onAction(cb)` | 当前 Quick 插件接管小窗顶部输入；`escape` 需亲手操作，`readContext` 读取本次进入携带的文本/图片/文件上下文 |
| `vault` | `set(key, secret)` | 存密钥，返回引用 |
| `vault` | `has(keyOrRef)` | 判断密钥是否存在 |
| `vault` | `remove(keyOrRef)` | 删除密钥 |
| — | `notify({ title?, body? })` | 系统通知；后台同样可用，系统通知权限由宿主处理 |
| `log` | `write({ level, source?, message })` | 写一条运行日志到宿主的统一日志，见[运行日志](#log--运行日志) |
| — | `on(event, cb)` / `off(event, cb)` | 通用事件 |
| — | `onEnter / onOut / onBeforeSuspend / onBeforeClose / onDestroy` | 生命周期；关闭或休眠前的保存回调可返回 Promise，见[生命周期](lifecycle.md) |
| — | `setDirty(dirty)` | 上报未保存数据标记（更新重启前脏检测与一键保存） |
| — | `onNotice(topic?, cb)` | 订阅壳统一通知（ShellNotice 标准信封） |
| — | `onSaveRequested(cb)` | 壳请求立即保存数据（回调可返回 Promise） |
| — | `getLaunchMode()` / `onModeChange(cb)` | 读 / 订阅布局模式（quick / shell），不是原生挂载位置 |
| — | `getPluginId()` / `getEnterCode()` | 插件身份 |

顶层还保留兼容扁平别名：`enest.setTitle` ≡ `enest.ui.setTitle`（icon / badge / resize 同理）。

---

## ui — 界面集成

### `ui.setTitle(title)`

修改当前插件 Tab 的标题（壳子顶栏 / 侧栏轨道同步更新）。

| | |
|--|--|
| **参数** | `title: string` — 最多 120 个 Unicode 码点，不含控制字符；空白字符串恢复 manifest 名称 |
| **返回** | `Promise<boolean>` — 当前实例的展示状态是否更新 |
| **错误** | 标题过长或包含控制字符 |

```js
await enest.ui.setTitle('待办 · 3 项')
```



---

### `ui.setIcon(icon)`

临时以文字图形覆盖 classic / orb Tab 的包内图标。默认图标始终来自当前插件安装包。

| | |
|--|--|
| **参数** | `icon: string` — 1–2 个可见 Unicode 码点，例如 `✓` 或 `★`；不接受 URL、路径、空白或控制字符。空字符串恢复包内图标 |
| **返回** | `Promise<boolean>` |
| **错误** | 文本过长或非法图标值 |

```js
await enest.ui.setIcon('✓')
await enest.ui.setIcon('') // 恢复本插件 assets/market/icon.svg
```

---

### `ui.setBadge(badge)`

设置 classic / orb Tab 角标。标题、图标覆盖与角标经宿主统一快照同步，切换和休眠时保留，最终关闭后清除。

| | |
|--|--|
| **参数** | `badge: string \| number` — 0–999999 的整数或最多 8 个 Unicode 码点的文本，不含控制字符；传 `''` 清除 |
| **返回** | `Promise<boolean>` |
| **错误** | 数字越界、文本过长或包含控制字符 |

```js
await enest.ui.setBadge(3)
await enest.ui.setBadge('9+')
await enest.ui.setBadge('') // 清除
```

---

### `ui.resize(size)`

兼容旧插件的内容区尺寸建议接口。

| | |
|--|--|
| **参数** | `size: { width?: number; height?: number }` |
| **返回** | `Promise<boolean>` |

进入插件后，Quick 外框统一展开为 720 × 545px，顶部输入区 64px，插件内容区为 718 × 480px，仅在显示器工作区不足时缩小。此接口保留参数校验和成功返回，不改变 Quick、主窗或独立窗口尺寸；manifest 的 `window` 尺寸建议也不会改变 Quick。插件应按实际 viewport 响应式布局，超出部分内部滚动；width / height 必须是正有限数。

```js
await enest.ui.resize({ width: 960, height: 640 })
```

---

### `ui.setHeight(height)`

兼容旧插件的内容高度建议接口，与 `resize({ height })` 等价。

| | |
|--|--|
| **参数** | `height: number` — 期望高度 px（正数） |
| **返回** | `Promise<boolean>` |
| **错误** | `invalid height`（非正数） |

?> 调用成功表示参数已接受，不表示窗口高度改变。Quick 插件态保持固定内容区，主窗尺寸由用户控制。

```js
await enest.ui.setHeight(420)
```

---

### `ui.dismissQuick()`

提交即收起 Quick 小窗，适合「选中即走」类交互（如回车回贴/复制完成后）。

| | |
|--|--|
| **参数** | 无 |
| **返回** | `Promise<boolean>` — 是否因本次调用收起了小窗 |

- 仅当本插件**当前挂载于 Quick 容器**时生效；主窗 / 独立窗口 / 后台实例调用返回 `false`，不做任何事。
- 收起走壳子统一隐藏语义：插件进程保留，用户再次呼出 Quick 时**直接恢复本插件**（与失焦隐藏一致）。
- 与 `quickInput.escape()` 分工：escape 是退出插件回全局搜索列表；dismissQuick 是收起整个小窗。

```js
// 纯复制完成后收起。
await enest.clipboard.writeText(resultText)
await enest.ui.dismissQuick()
```

没有 `enest.quick.hide()`。回贴使用 `enest.clipboard.paste()`：先由插件复制内容，宿主再验证原应用并按回贴流程隐藏 Quick；失败时可能恢复 Quick，插件应展示返回的 `reason`，不要无条件再次隐藏。

---

### `ui.enterFloat(options?)`

把本插件**现有的 View** 迁入一个悬浮窗：没有标题栏、不进任务栏、可拖动、可缩放，默认位于其它应用之上。页面不重载，业务状态、会话和后台实例全部保留。

| | |
|--|--|
| **亲手操作** | 请求置顶（默认）时只认用户亲手点击；后台与 MCP 调用返回 `interaction-required`。显式传 `alwaysOnTop: false` 的普通放置不受此限制 |
| **参数** | `options` 全部可选：`width` / `height` 初始外框尺寸（DIP），`minWidth` / `minHeight` 最小尺寸，`alwaysOnTop` 是否置顶（默认 `true`） |
| **返回** | `Promise<boolean>` — 是否已处于悬浮窗 |

- 尺寸由宿主钳制：最小尺寸不低于 240×160、不高于 1600×1200，初始尺寸不小于最小尺寸、不高于屏幕工作区。
- 同一插件再次调用只应用置顶变化；从 Quick 小窗调用会先迁出小窗。
- 上次退出悬浮窗时的位置和尺寸会被记住，下次在同一位置打开；`width` / `height` 仅在没有历史时生效。
- 悬浮窗没有宿主标题栏。**拖动区由插件自己提供**：在页面顶部放一条 `-webkit-app-region: drag` 的区域，其中的按钮声明 `no-drag`。
- 关闭悬浮窗（例如系统手势或插件自绘的关闭按钮）等同「退出悬浮窗」，View 迁回主窗 Tab，**不会关闭插件**。
- 悬浮窗不跨重启恢复：应用重启后插件回到主窗 Tab，只保留上次的几何。
- 悬浮期间布局模式不变（仍是 `shell`），用 `onPlacementChange` 而不是 `onModeChange` 感知。

```js
await enest.ui.enterFloat({ width: 480, height: 320, minWidth: 320, minHeight: 200 })
```

### `ui.exitFloat()`

退出悬浮窗，View 迁回主窗口并激活对应 Tab，页面不重载。

| | |
|--|--|
| **参数** | 无 |
| **返回** | `Promise<boolean>` — 是否因本次调用离开了悬浮窗 |

非悬浮挂载时调用返回 `false`，不做任何事。

### `ui.getPlacement()` / `ui.onPlacementChange(cb)`

当前 View 的挂载位置：`shell`（主窗口 Tab）、`quick`（Quick 小窗）、`detached`（独立窗口）或 `float`（悬浮窗）。

- `getPlacement()` 返回 `Promise<PluginPlacementKind>`，适合初始化时读取一次。
- `onPlacementChange(cb)` 在位置实际变化后推送 `{ placement, alwaysOnTop? }`；`alwaysOnTop` 仅在 `float` 下有意义，窗口置顶状态变化时也会推送。
- 两者都不需要声明或授权。位置由宿主维护，不要从 `window.innerWidth` 或 URL 推断。

```js
const off = enest.ui.onPlacementChange(({ placement }) => {
  document.documentElement.dataset.placement = placement
})
enest.ui.getPlacement().then(placement => { /* 初始状态 */ })
```

---

### `ui.toast(payload)`

由宿主管理的原生通知层渲染，显示在当前插件所属的主窗口、Quick 或独立窗口中，位于插件内容之上。未指定位置时跟随用户的设置（默认居中）；居中通知没有遮罩，不冻结插件，均有关闭按钮。

| 参数 | 说明 |
|--|--|
| `title` | 可选纯文本标题，最多 120 个字符；无标题时使用级别名称 |
| `body` | 正文，最多 16000 个字符；标题与正文至少一个非空 |
| `format` | `text`（默认）、`html` 或 `markdown` |
| `position` | `bottom-right` 或 `center`；不传则跟随用户设置；保留旧宿主 `top` 兼容 |
| `level` | `info`、`success`、`warn`、`error`，默认 `info` |
| `duration` | 自动关闭毫秒，范围 1500–60000；`0` 手动关闭。默认纯文本 3000、富文本 5000；超过 500 字符默认手动关闭 |
| `channel` | `in-app`（默认，宿主覆盖窗卡片）或 `system`（操作系统通知，不进覆盖窗队列）。`system` 时 `position`、`duration` 不生效，由系统决定展示与消失；平台不支持时退回应用内卡片 |
| `message` / `type` | 兼容旧 API，分别等价于 `body` / `level`；新字段优先 |
| `system` | 兼容旧 API，等价于 `channel: 'system'`；与 `channel` 同时给出时以 `channel` 为准 |

返回 `Promise<boolean>`。不需要声明或授权，后台同样可用。参数非法、内容超限、容器不可用或超过频率/队列上限时拒绝 Promise。每个运行实例最多每 10 秒 10 次，每个容器最多排队 8 条；右下最多同时显示 3 条，居中/顶部各 1 条。新通知不抢焦点；悬停、键盘聚焦、窗口隐藏时暂停计时，长内容可滚动。聚焦通知后 Esc 可关闭；也可点击关闭按钮。

卡片宽度跟随内容：短消息只占内容所需宽度，长内容在宽度上限处换行（居中 476、顶部 460、右下 400 像素），正文超过高度上限后出现滚动条。

HTML 采用白名单重建，仅保留段落、强调、标题、列表、引用、代码、表格、分隔线和安全链接。`script`、`iframe`、SVG、样式、事件处理器、表单、媒体与图片均不加载；任意 class/id/style/data 属性被丢弃。Markdown 复用宿主的安全渲染器，不执行原始 HTML、不加载图片。链接仅允许无凭据的 HTTP(S)/mailto，经宿主打开系统浏览器，不导航插件或通知页面。插件来源名称由宿主填写，插件不能指定其它来源。

```js
// 旧调用继续可用
await enest.ui.toast({ message: '已保存', type: 'success' })

await enest.ui.toast({
  title: '导入完成', body: '**成功 24 项**\n\n- 数据已写入本地\n- 可继续编辑',
  format: 'markdown', level: 'success'
})

await enest.ui.toast({
  title: '操作说明', body: '<p>请先选择文件，再点击 <strong>开始转换</strong>。</p>',
  format: 'html', position: 'center', duration: 0
})
```

| | 应用内 Toast | 系统通知 |
|--|-----------|----------|
| 渲染方 | 壳子应用内 Toast | 操作系统通知 |
| 场景 | 当前窗口内轻反馈 | 可后台触发、系统级 |
| 需要亲手操作 | 否 | 否 |

---

### `ui.getThemeTokens()`

读取壳子当前生效的主题变量。**规范入口是 `enest.theme.getTokens()`**，此方法为兼容别名，行为完全一致。

| | |
|--|--|
| **返回** | `Promise<{ mode: 'light' \| 'dark'; tokens: Record<string, string> }>` |

```js
const { mode, tokens } = await enest.ui.getThemeTokens()
console.log(mode, tokens['--accent'])
```

---

### `ui.onThemeChange(cb)`

订阅主题变更。壳子 `setTheme`、系统主题切换、主题包切换时推送。

| | |
|--|--|
| **参数** | `cb: (event: { mode: 'light' \| 'dark'; tokens: Record<string, string> }) => void` |
| **返回** | `() => void` — 取消订阅函数 |

```js
const off = enest.ui.onThemeChange(({ mode, tokens }) => {
  console.log('主题切换为', mode)
  // 重绘 Canvas / 更新 WebGL uniform
})
// 不再需要时
off()
```

等价通用写法：

```js
enest.on('theme-change', handler)
enest.off('theme-change', handler)
```

---

## theme — 主题

### `theme.getTokens()`

按插件 `manifest.ui.preferredColorScheme` 解析 **最终生效** 的主题变量。

| | |
|--|--|
| **返回** | `Promise<{ mode: 'light' \| 'dark'; tokens: Record<string, string> }>` |

取色顺序为 **基础色 → 活动主题 → 生效画景的配色 → 用户保存的颜色字段 → 当前模式的颜色微调**。同一颜色以后者为准。默认主题的七幅画景使用各自的[画景配色](themes.md#画景与配色)。`preferredColorScheme` 为 `light` / `dark` 时强制使用对应模式，`auto` 跟随宿主（含系统主题）。

```js
const { mode, tokens } = await enest.theme.getTokens()
```

`tokens` 提供 `--bg`、`--surface`、`--text`、`--accent`、`--accent-contrast` 等颜色，详见 [UI 集成标准](ui-standard.md#主题变量完整列表)。布局、字体和[背景透明度](themes.md#背景透明度)从 `enest.theme.getAppearance()` 的 `layout`、`fonts` 和 `background` 读取，不要把页面注入的全部样式变量当成 `getTokens()` 的返回字段。

**主题跟随**：`ui.themeAware` 缺省 `true`，插件应通过 `enest.theme.getTokens()`（首屏/Canvas）与 `enest.ui.onThemeChange`（运行时）读取主题变量。插件还 **建议** 在设置中注册布尔项 `followShellTheme`（缺省 `true`，经 `enest.settings.register` 或 `contributes.settings`）：为 `true` 时跟随壳子主题；为 `false` 时由插件钉住自有 `preferredColorScheme` 并自行绘制。设计规范与检查清单见 [UI 集成标准](ui-standard.md)。

---

### `theme.register(pack)`

把主题包注册进壳子「设置 → 主题」下拉列表。主题插件的主入口能力。

| | |
|--|--|
| **参数** | `pack: ThemePack` |
| **返回** | `Promise<unknown>` — 注册后的主题包对象 |
| **错误** | `invalid theme pack: require id and name`；`theme pack id already registered by <src>`；`theme pack limit reached` 等（见 [错误码](errors.md)） |

```js
await enest.theme.register({
  id: 'com.example.forest',
  name: '森林',
  mode: 'dark',
  tokens: {
    '--bg': '#0a1f1c',
    '--surface': '#0f2924',
    '--surface-2': '#14352f',
    '--text': '#e8fff8',
    '--text-2': '#9ccfc0',
    '--text-3': '#6a9a8c',
    '--accent': '#2dd4a8',
    '--border': 'rgba(255,255,255,0.08)',
    '--border-strong': 'rgba(255,255,255,0.14)',
    '--ok': '#3dd68c',
    '--danger': '#ff7a8e'
  },
  background: {
    type: 'color',
    value: '#0a1f1c',
    opacity: 0.9
  }
})
```

**ThemePack 契约**（`@shared/types/appearanceRegistration`）：

| 字段 | 必填 | 类型 | 说明 |
|------|------|------|------|
| `id` | ✓ | `string` | 全局唯一；同 id 覆盖注册（仅限自己的来源） |
| `name` | ✓ | `string` | 设置页下拉显示名 |
| `mode` | | `'light' \| 'dark' \| 'system'` | 主题模式（可选） |
| `tokens` | ✓ | `Record<string, string>` | CSS 变量覆盖，键名与壳子一致 |
| `source` | 自动 | `string` | 缺省为当前插件 id；内置为 `enest.builtin` |
| `background` | | `{ type, value, opacity?, fit? }` | 可选壳子背景 |

注册成功后主进程推送 `theme-packs-changed`，设置页 **即时刷新**，无需重启。

?> 每个插件最多注册 **8** 个主题包；只能修改自己注册的包；主题包取值会做安全校验，非法值会被忽略。

---

## hotkey — 全局热键

### `hotkey.register(accelerator, opts?)`

注册全局快捷键（Electron accelerator，如 `Control+Alt+P`）。

| | |
|--|--|
| **参数** | `accelerator: string`；`opts?: { label?: string }` — `label` 是该快捷键对应的功能名，最多 48 字符 |
| **返回** | `Promise<{ ok: boolean; error?: string }>` — 冲突/失败 **不 reject**，用 `ok: false` 携带原因 |
| **限制** | 每插件最多 4 个；与 Quick 当前生效热键、其它插件启动热键、其它插件运行时热键及系统/其它应用占用互斥 |

```js
const res = await enest.hotkey.register('Control+Alt+P', { label: '切换面板' })
if (!res.ok) console.warn('注册失败', res.error)

enest.hotkey.onHotkey(({ accelerator }) => {
  if (accelerator === 'Control+Alt+P') togglePanel()
})
```

`label` 会显示在宿主「设置 → 快捷键」中该插件的分组下（标注为「插件注册」，只读），以及其他插件撞键时的冲突提示里，让用户知道该去哪个插件关闭。省略 `label` 时只显示插件名，所以建议始终提供。

与用户在设置里手动绑定不同，`hotkey.register()` **不强制修饰键**：功能键（如 `F1`）可以单独注册。但无修饰键的字母或符号会全局吞掉普通打字，应当带上 `Ctrl` / `Alt` / `Command`。

插件运行时热键与用户配置的插件启动快捷键、Quick 快捷键共用全局热键空间。用户启动绑定统一保存在 `pluginShortcuts`，可为同一插件分别绑定小窗口 / 主窗口入口，在宿主「设置 → 快捷键」中管理；旧 `pluginLaunch[id].hotkey` 仅用于数据迁移。运行时热键的生命周期属于插件：宿主只展示，不在设置页提供开关、编辑或删除，插件关闭时自动全部注销。可信宿主在保存前探测归属并在提交时再次核验：其它用户启动绑定或 Quick 快捷键可经用户确认接管，原绑定会停用并保留配置；插件运行时键、系统及其它应用占用不能直接覆盖。插件的 `hotkey.register()` 不提供接管能力，冲突时应提示用户修改组合键或先在原归属处解除绑定。

### `hotkey.unregister(accelerator)` / `hotkey.onHotkey(cb)`

注销热键（幂等，未注册也返回 `true`）；`onHotkey` 返回取消订阅函数。插件关闭时壳子自动批量注销其全部热键。

---

## i18n — 多语言

### `i18n.getLocale()`

| | |
|--|--|
| **返回** | `Promise<'zh-CN' \| 'en-US'>` — 当前壳子界面语言 |

### `i18n.onLocaleChange(cb)`

订阅语言变更（壳子设置页切换语言时推送）。

| | |
|--|--|
| **参数** | `cb: (event: { locale: 'zh-CN' \| 'en-US' }) => void` |
| **返回** | `() => void` |

```js
const locale = await enest.i18n.getLocale()
const off = enest.i18n.onLocaleChange(({ locale }) => switchDict(locale))
```

---

## launch — 功能启动、持久目录与常驻

功能执行与页面布局是两回事。`features[].activation` 可以声明 `{ "type": "view", "target": "shell" }` 或 `{ "type": "command" }`；`target` 只有 `quick/shell`，省略时沿用入口与用户启动偏好。未声明 activation 的旧功能仍是页面入口。只有显式声明 activation 的功能可以使用空 `cmds`：此类功能不进入静态搜索目录；除 `widget: true` 的原生专用入口外，可由持久条目引用其 `code`。

```json
{
  "activation": { "indexSync": true },
  "features": [
    { "code": "main", "cmds": ["连接管理"], "activation": { "type": "view" } },
    { "code": "connect", "cmds": [], "activation": { "type": "view", "target": "shell" } }
  ]
}
```

### `launch.getContext()` / `launch.registerHandlers(handlers)`

`getContext()` 同步返回 `view | command | index-sync | resident`。它是初始化提示，不是能力凭据，也不表示窗口位置。入口应尽早登记处理器，不能等到 `onEnter` 才登记；每个页面代次只登记一次，Promise 只在宿主确认当前实例后完成。

- `command(request)` 执行业务动作，返回 `{ type: 'done' }` 或 `{ type: 'view', target: 'quick' | 'shell' }`。`done` 不创建主插件 Tab；返回 `view` 后仍须完成页面准备，才由宿主呈现同一实例。
- `prepareView(request)` 安装 `onEnter` 等监听器并等待延迟加载完成。宿主等真实 Promise 完成后才发送进入载荷，不用固定延时猜测 UI 已就绪；已初始化时应幂等返回。
- `indexSync(request)` 读取已落盘的本插件数据并返回完整条目数组。不要导入业务 UI、Monaco、连接驱动或后端模块。

在 [默认快捷键](manifest.md#默认快捷键contributesshortcuts) 中声明 `activation: "command"` 后，按键直接触发 `command`，`request.reason` 为 `shortcut`。宿主不先显示插件窗口，也不会在失败时改开窗口。功能就绪后返回 `{ type: 'done' }`，不能返回 `view`。例如，截图等选区首帧可见即可返回，无需等用户保存；全屏录屏要等控制条确认开始。收到取消信号时应关闭尚未交付的窗口、停止采集并释放资源。

仅声明 `screen` 的原生快捷命令会收到 `request.shortcutDisplayId`，值为按键时指针所在的显示器编号，不含指针坐标。无法定位指针时使用主屏。编号可能是 `0`，用 `!== undefined` 判断。该字段只供定位，插件传入同名值不能获得快捷键的授权。

```js
let viewReady
const prepareView = () => viewReady ??= import('./view.js').then(module => module.initialize())
await enest.launch.registerHandlers({
  prepareView,
  async indexSync(request) {
    request.signal.throwIfAborted()
    const rows = await enest.storage.get('connections') ?? []
    request.signal.throwIfAborted()
    return rows.map(row => ({ id: row.id, code: 'connect', title: row.name,
      subtitle: row.group, aliases: row.aliases, payload: { connectionId: row.id } }))
  }
})
if (enest.launch.getContext() === 'view') await prepareView()
```

`request` 带 `code/type/payload/input`、`requestId/reason/entryId?/enabled?/deadlineAt` 与取消接口。`signal` 是可跨 Electron 隔离桥的函数集合 `isAborted()/throwIfAborted()/onAbort(cb)`，**不是 DOM AbortSignal**；`onCancel(cb)` 是等价订阅并返回解除函数。需要网络取消时由插件创建本地 AbortController 并关联该回调。关闭、替换、查询会话失效或超时会发出取消；取消不代表副作用已撤销，处理器应清理临时资源后实际结束。宿主不把“页面已加载”当命令成功，也不把取消后的迟到 ACK 当新任务的结果。

每插件同时最多一个 activation，全局最多四个；登记就绪和 index-sync 的等待上限为15秒，command/prepareView 为60秒。启动只复用已安装、已启用的当前构建，不自动安装插件。Quick 发起的无界面命令在真实成功 ACK 后收起搜索窗，原生对话框或辅助窗口接管焦点期间不会被自动失焦当作用户取消；用户明确关闭仍可取消。

### 持久可搜索目录

`replaceLaunchIndex(entries)` 返回 `{ revision }`；`launchIndexState()` 返回 `{ revision, dirty }`；`markLaunchIndexDirty()` 返回 `Promise<void>`。条目字段为 `{ id, code, title, subtitle?, aliases?, payload? }`，来源由当前插件身份绑定，`code` 必须已在 manifest 声明。`title/subtitle/aliases` 是可公开搜索文本，`payload` 只放小型业务引用 ID，不能存密码、令牌、连接密钥或整份连接配置；主题只收到安全展示信息与短期不透明启动句柄，不获得私有 payload。

源级快照原子替换并递增 revision，不追加重复条目。每源最多12,000条/4MiB，全局最多30,000条/16MiB；`id` 最长160字符、`code/title` 256、`subtitle` 512，最多32个别名，每项256字符；payload 为最多4KiB、深度8、节点256的纯 JSON。完整目录另有65,536项上限，超限明确拒绝，不静默只取前100项。

保存、改名和删除使用同一串行流水线：**先标脏，再可靠提交业务数据，最后发布新快照**。不要在提交之后才标脏，否则进程在两步之间退出会留下不可辨识的旧索引。

```js
await enest.contribute.markLaunchIndexDirty()
await enest.storage.commit([{ op: 'set', key: 'connections', value: nextRows }])
try {
  await enest.contribute.replaceLaunchIndex(toLaunchEntries(nextRows))
} catch (error) {
  // 数据已保存；目录仍为 dirty，应提示索引待恢复并允许重试，不能误报保存未发生。
  showIndexRecoveryWarning(error)
}
```

dirty、构建不匹配、已禁用或已卸载的来源不参与目录查询，旧句柄不能继续执行；再次发布会恢复该来源。主窗与 Quick 的本地匹配读取已缓存目录，不因每次按键唤醒插件或访问插件后台。启动及来源变化时，宿主在独立、低并发的后台队列补建 dirty 索引，不在查询调用里回填。补建只用于冷启动或已有专用隐藏 `index-sync` 实例，并限制为本插件本地只读 API；它不允许后端、网络、设置/存储写入或原生辅助窗口。运行中的业务 UI 不会突然被全局切成只读，应在保存后主动发布；失败保持 dirty，关闭后或下次冷启动再补建。

### 声明式常驻与关闭展示

常驻绑定属于插件声明，不由宿主识别插件 ID：

```json
{
  "activation": { "resident": { "setting": "floatingTools", "code": "desktop-tools" } },
  "features": [{ "code": "desktop-tools", "cmds": ["桌面工具"], "activation": { "type": "command" } }],
  "contributes": { "settings": [{ "id": "tools", "title": "工具", "items": [
    { "key": "floatingTools", "type": "switch", "label": "桌面浮动工具", "default": false }
  ] }] }
}
```

`resident.setting` 绑定本插件的布尔设置，`code` 绑定 command 功能。通过插件内设置页管理时可在 `activation.resident` 显式声明 `default:false`，无需再向宿主贡献同一开关。插件先等待表面就绪，再用 `settings.set` 提交；关闭走相反方向。宿主根据已持久化值发送 `resident-restore` 或 `resident-setting`，`request.enabled` 是目标状态；处理器需幂等打开/关闭自己的资源并返回 `done`，不能要求自动展示主页面。自动恢复不弹选择器、不聚焦主窗口；只恢复无需亲手点击的被动辅助表面。

宿主贡献设置中的常驻开关，以及经原生确认的主题公开字段，走宿主设置事务：先以可信交互资格执行 `resident-setting` 并等到 `done`，再持久化目标布尔值。原生确认被取消、来源销毁、页面代次/构建变化或当前值被其它入口修改时不提交；落盘失败会尝试用旧状态补偿，补偿未确认会明确报错。主题写入在确认和执行之后仍复核原字段 fingerprint、公开资格与设置页 activationEpoch，不能把一次确认移给新页面或新字段。

插件自绘设置页首次启用需要系统权限的能力时，也应先在用户操作链内打开/确认，成功后再持久化 `true`；关闭则先完成资源关闭再写 `false`。普通 `enest.settings.set()` 不走可信宿主设置事务，其提交成功只表示设置落盘，不代表后续异步恢复成功，后台写入也不能当作下一次弹窗操作的凭据。

常驻开启时，关闭 Tab/插件主展示只移除展示并保留同一业务实例与辅助窗口；隐藏实例撤销主页面交互资格，文件选择等敏感交互需来自真实辅助窗口输入或新的可信启动动作。明确停止、禁用、卸载、替换或退出仍执行完整回收。手动停止后不会因无关设置刷新立即重启；相关设置再次改变或新构建启用才重新协调。未启用常驻的插件维持原有完整关闭语义。

## contribute — 实时搜索 provider

仅无法预先索引的实时结果使用 provider。插件注册后，主窗或 Quick 的独立查询会话把文本推给插件；本地目录先返回，实时结果不能阻塞它。因为该机制会收到全局查询文本，后台运行时宿主会拒绝该注册；发布自己的持久目录不受此限制。

声明式贡献（`plugin.json` 的 `contributes` 段：settings / homeCards / railEntries / themePacks）不走本命名空间，由壳子扫描 manifest 时入库——见 [plugin.json](manifest.md)。

### `contribute.registerQuickProvider(meta)`

| | |
|--|--|
| **参数** | `meta: { id: string; explain?: string; schemaVersion?: string; fallbackFor?: 'file-names' }` |
| **返回** | `Promise<{ ok: true } \| { ok: false; error?: string }>` — 失败不 reject |

`id` 为1–64位字母数字、点、下划线或短横线（首位必须字母数字）；每插件最多8个 provider，全局最多64个。只查询已存活且有权接收文本的运行时 provider，不为本地名称搜索启动它们。

只提供本机文件名匹配的 provider 可声明 `fallbackFor: 'file-names'`。宿主文件检索开启时，混合搜索不再向该 provider 派发重复查询；关闭开关后恢复。插件自己的页面、命令、插件分类搜索和 MCP 不受影响。这不是订阅宿主文件结果的接口。

### `contribute.unregisterQuickProvider(providerId)`

注销本插件的某个 provider（幂等）。插件关闭时壳子自动批量释放其全部 provider。

### `contribute.onQuickQuery(cb)`

订阅 Quick 搜索查询；等价 `enest.on('quick-query', cb)`。

| | |
|--|--|
| **参数** | `cb: (event: { reqId: string; query: string }) => void` |
| **返回** | `() => void` — 取消订阅 |

### `contribute.respondQuickQuery(reqId, items)`

回传查询结果。**`reqId` 来自 `onQuickQuery` 回调；超时（500ms）后回传被静默丢弃**，请在回调内尽快响应。

| | |
|--|--|
| **参数** | `reqId: string`；`items: Array<{ id?; title?; subtitle?; explain?; code?; payload? }>` |
| **返回** | `Promise<boolean>` |

每路最多100项、256KiB响应，单项私有 payload 最多4KiB。宿主最多并发查询4路并限制整批时间；超时、来源撤销或该会话开始新查询会发送 `enest.on('quick-query-cancel', ({reqId}) => ...)`。插件应按 reqId 取消自己的 IO；主窗和 Quick 不共用一个全局 AbortController，不能因一个窗口继续输入而取消另一个窗口。迟到结果被丢弃，结果启动能力绑定原查询会话、来源与构建，不能把旧 payload 改写后重新执行。

```js
await enest.contribute.registerQuickProvider({ id: 'search', explain: '搜索我的笔记' })

enest.contribute.onQuickQuery(async ({ reqId, query }) => {
  const items = (await searchNotes(query)).map((n) => ({
    id: n.id,
    title: n.title,
    subtitle: '笔记',
    code: 'open-note' // 选中回车后 openPlugin 以该 code 进入插件
  }))
  await enest.contribute.respondQuickQuery(reqId, items)
})
```

---

## tray — 托盘菜单项与卡片

托盘内容由清单声明，安装后即出现在托盘，不依赖插件提前运行：`contributes.trayMenu` 是右键菜单项，`contributes.trayCards` 是单击托盘图标时弹出的面板里的卡片。声明格式见[插件清单](manifest.md#托盘菜单项与卡片)，可运行的起点见插件仓的 `templates/tray-card`。

菜单由宿主绘制，点击后以命令激活唤起插件，插件在 `launch.registerHandlers` 的 `command` 处理器里响应。卡片页面是插件包内的隔离文档，只能读自己所在目录的文件、不能联网，数据由插件页面经下面的往返提供。

### `tray.onCardQuery(cb)` / `tray.respondCard(reqId, data)`

打开面板时，宿主为每张卡片唤起插件并发送带 `reqId` 的请求。插件用同一个 `reqId` 回传内容，宿主原样交给卡片页面。

声明 `refreshIntervalMs` 的卡片会在收到内容后等待指定间隔，再次执行清单绑定的命令并发出新请求。每次都使用新的 `reqId`。同一插件的查询串行执行，所有插件最多同时查询 4 个。卡片通过 `enestTray.onData` 原位刷新，面板收起、卡片移除或查询失败时停止计时。

| | |
|--|--|
| **亲手操作** | 不需要。后台实例同样可用 |
| **输入与预算** | `reqId` 来自 `onCardQuery` 回调；`data` 须能通过结构化克隆，序列化后不超过 256KB |
| **成功语义** | `respondCard` 返回 `true` 表示宿主已接收并转交；返回 `false` 表示请求已过期、来源不符或超出上限，内容被丢弃 |
| **失败与清理** | 插件唤起最长 15 秒，发出内容请求后再等 2.5 秒。超时或请求失败时，用户可以在这张卡片上点「重试」。插件主动返回的 `null` 交给卡片绘制空状态。面板收起后宿主取消未完成的请求 |
| **平台** | 三平台同一套接口；面板位置随平台不同，见[自绘设置与窗口边界](settings-and-windows.md#托盘卡片面板) |

```js
enest.tray.onCardQuery(({ reqId, cardId }) => {
  const data = buildCardContent(cardId)
  void enest.tray.respondCard(reqId, data)
})
```

### `tray.onAction(cb)`

用户点击卡片或用键盘激活卡片里的按钮，卡片调用 `enestTray.open()` 后，宿主收起面板、打开插件并发送 `{ id, source: 'card' }`。主题变量、卡片高度和打开条件见[托盘卡片面板](settings-and-windows.md#托盘卡片面板)。

| | |
|--|--|
| **参数** | `cb({ id: string, source: 'menu' \| 'card' })` |
| **返回** | `() => void` — 取消订阅 |

### `tray.setMenuState(id, state)`

改写本插件某个清单菜单项的文案或勾选状态。只对 `contributes.trayMenu` 里已声明的 `id` 生效；清单里声明了 `toggle: true` 的项，用户点击后宿主自动翻转勾选，不需要插件自己维护。

| | |
|--|--|
| **亲手操作** | 不需要 |
| **输入与预算** | `id` 1–64 位字母、数字、点、下划线或连字符；`label` 1–64 个字符；`checked` 布尔。两个字段都可省略，至少给一个 |
| **成功语义** | 返回 `true` 表示菜单已按新状态重建 |
| **失败与清理** | `id` 未声明或两个字段都没给时返回 `false`。状态只在内存里：插件实例退役（关闭、休眠、崩溃）后回到清单声明，重启同样 |
| **平台** | 三平台一致 |

### `tray.setToolTip(text)`

改托盘图标的悬停提示，最长 64 个字符；空串恢复默认的「eNest」。多个插件先后设置时以后写的为准，不随单个插件实例清除。Windows 与 Linux 的部分桌面环境不显示托盘提示。

---

## droplet — 水滴屏

水滴屏默认关闭。用户在「设置 → 通用 → 水滴屏」开启后，收到消息或有任务运行时，卡片会在鼠标所在屏幕的顶部中央展开。消息队列清空且所有活动结束后，水滴屏自动隐藏。

点击未指定 `code` 的消息或活动可收成小胶囊，再点一次展开。收起时任务继续运行，进度照常更新。点击消息右侧的关闭按钮可跳过当前消息。

关闭水滴屏时，四个方法都拒绝（`droplet is disabled`）。开启后，插件窗口最小化或隐藏时，`enest.ui.toast` 的应用内通知会转到水滴屏。水滴屏限流或队列已满时，消息回到应用内通知队列。指定 `channel: 'system'` 的通知仍交给操作系统。

### `droplet.notify({ title, body?, level?, code?, icon? })`

在水滴上显示一条消息，返回消息 id。

| | |
|--|--|
| **调用入口与亲手操作** | 普通插件主页面可用；后台与 MCP 调用同样可用，不弹窗口、不抢焦点。不需要系统权限 |
| **输入与预算** | `title` 必填，最长 120 字；`body` 可省略，最长 16000 字。`level` 取 `info`（默认）、`success`、`warn`、`error`。`code` 可省略，必须是本插件清单里 `activation.type` 为 `command` 的功能码。`icon` 只接受 `true`，表示用插件自己的清单图标。每插件 10 秒内最多 10 条，全局排队最多 8 条 |
| **成功语义** | 返回字符串 id，表示已入队。前一条还在显示时，这条排队等它收回后接着显示 |
| **失败、取消与清理** | 开关关闭、超过限流或队列已满时 Promise 拒绝，没有任何内容显示，可以稍后重试。插件实例退役（关闭、休眠、崩溃、卸载）时它未显示的消息一并清掉。正文超过 500 字时消息常驻，直到用户关闭 |
| **平台与兼容** | 三平台同一套接口。旧宿主没有 `enest.droplet` 时该属性为 `undefined`，调用前应判断 |

```js
await enest.droplet.notify({
  title: '导出完成',
  body: '已保存到下载目录',
  level: 'success',
  code: 'show-exports',   // 点击这条消息时以该功能码打开插件
  icon: true
})
```

### `droplet.startActivity({ title, progress?, code?, icon? })` / `updateActivity(id, patch)` / `endActivity(id, result?)`

开始一个进行中的活动，返回活动 id。活动常驻显示到 `endActivity` 或实例退役。

| | |
|--|--|
| **调用入口与亲手操作** | 普通插件主页面可用；后台与 MCP 调用同样可用。不需要系统权限 |
| **输入与预算** | `title` 必填，最长 120 字。`progress` 取 0 到 1，省略表示不确定进度。`code`、`icon` 同 `notify`。每插件同时最多 3 个，全局最多 12 个。`patch` 可改 `title` 或 `progress`（传 `null` 改回不确定进度）。`result.title` 最长 120 字 |
| **成功语义** | `startActivity` 返回活动 id。`updateActivity`、`endActivity` 返回 `true` 表示找到了这个活动并已处理；活动不存在、已结束或不属于当前实例时返回 `false`。带 `result` 结束时转成一条 `success` 消息，沿用活动的 `code` 和图标 |
| **失败、取消与清理** | 超过数量上限、开关关闭时 Promise 拒绝。活动进行中插件不会被后台休眠。实例退役时活动自动消失，不需要手动清理。结束时的完成消息受消息限流约束，被限流时活动照常结束，只是不留下这条消息 |
| **平台与兼容** | 三平台同一套接口。活动只在内存里，宿主重启后不恢复 |

```js
const id = await enest.droplet.startActivity({ title: '正在下载', progress: 0, code: 'show-downloads' })
for await (const { done, total } of download()) {
  await enest.droplet.updateActivity(id, { progress: done / total })
}
await enest.droplet.endActivity(id, { title: '下载完成' })
```

用户点击带 `code` 的消息或活动时，宿主会显示对应的插件窗口。主窗最小化或收进托盘时会恢复，已独立显示的插件会在原窗口中激活。插件页面通过 `enest.onEnter` 收到 `{ code }`，在 `onEnter` 中按功能码处理点击。宿主只接受本插件已声明的非组件命令功能码。

---

## settings — 插件设置

### `settings.register(section)`

向壳子「设置 → 插件」分组动态注册一块设置面板。

| | |
|--|--|
| **参数** | `section: SettingsSectionContribution`，与 `contributes.settings` 复用同一契约；包含 `schemaVersion?`、`items[].shareWithThemes?` |
| **返回** | `Promise<boolean>` |
| **错误** | `invalid settings section`（缺 `id` 或 `title`）；`unsupported settings schema version`（版本既非省略也非字符串 `'1'`） |

```js
await enest.settings.register({
  id: 'hello.prefs',
  title: 'Hello 工具',
  schemaVersion: '1',
  items: [
    { key: 'name', type: 'text', label: '称呼', default: '朋友' },
    { key: 'volume', type: 'number', label: '音量', default: 80 }
  ]
})
```

| 字段 | 说明 |
|------|------|
| `section.id` | 分组唯一 id |
| `section.title` | 设置页分组标题 |
| `section.schemaVersion` | 可选；当前只接受省略或字符串 `'1'`。宿主会透传并校验此字段，数字 `1`、空字符串及其它版本均拒绝 |
| `items[].key` | 设置键，后续 `settings.get/set` 使用 |
| `items[].type` | 控件类型：`text` / `string` / `switch` / `boolean` / `bool` / `select`（含 `options`）/ `number` / `slider`（含 `min` / `max` / `step`）/ `color`；`page` 为打开本插件设置功能的入口。非法类型渲染层回退 `text` |
| `items[].label` | 控件标签 |
| `items[].default` | 默认值（可选） |
| `items[].options` | `select` 的选项列表 `Array<{ label, value }>` |
| `items[].min` / `max` / `step` | `slider` 的范围与步长 |
| `items[].shareWithThemes` | 可选布尔值，只有显式 `true` 的安全简单字段可进入第三方设置描述符；不是共享整个插件设置，跨插件写入仍逐次原生确认 |

---

### `settings.get(key)`

读取调用插件自己的设置值。已持久化值优先，无保存值时读取设置桥或声明的默认值。为兼容旧配置，合法的旧私有持久化键仍可读；未保存、未声明的键返回 `undefined`。宿主保留键不能注册、读取或写入；本接口不接受其它插件 ID。

| | |
|--|--|
| **参数** | `key: string` |
| **返回** | `Promise<unknown>` — 未设置时为 `undefined` |
| **错误** | `reserved plugin settings key`（试图读取宿主保留键） |

```js
const name = await enest.settings.get('name')
```

---

### `settings.set(key, value)`

写入插件设置。**只能写本插件注册过的非 page 设置项**；宿主等待真实持久化成功后才更新内存桥、刷新相关后台并广播 `settings.onChange` 与壳设置变更。写入失败时 Promise reject，不发布成功态，也不覆盖最后一次确认值。调用方应等待成功后确认界面值，或在失败时回滚本地预览；`page` 仅是打开本插件页面的动作入口。

| | |
|--|--|
| **参数** | `key: string`，`value: unknown` |
| **返回** | `Promise<boolean>` |
| **错误** | `unknown settings key: <key>`（写入未注册的 key）；宿主保留键或持久化失败同样 reject |

```js
await enest.settings.set('name', '世界')
```

---

## storage — 数据持久化

两套存储语义对比：

图片、后台文档、输出流、用户文件和密钥的选择、完成语义及兼容规则见[数据存储与私有资源](storage.md)。`storage.clear()` 仅清本插件持久化 KV，不清图片或其它存储域；`storage.set/remove` 的成功是进入有界写队列，需要提交确认时另用 `flush/commit`。

| | `storage.*`（local） | `storage.session.*` |
|--|----------------------|---------------------|
| 介质 | SQLite（`~/.eNest` 数据根下 `data/enest.db` 的 `plugin_storage` 表，按 `plugin_id + key` 隔离） | 主进程内存 Map |
| 写入策略 | set/remove 50ms 合并写；flush/commit 显式 FULL 提交；配额：每插件 1000 键、单值 512 KiB | 即时内存 |
| 生命周期 | 关 Tab **保留**；卸载清理 | 插件关闭 / 应用退出即清空（休眠有快照恢复） |
| 数据归属 | 本插件私有 | 本插件会话态 |

### `storage.get(key)` / `storage.set(key, value)` / `storage.remove(key)` / `storage.clear()`

| | |
|--|--|
| **参数** | `key: string`；`set` 另需 `value: unknown`（有限、纯 JSON 值，不接受自定义实例、循环或 `undefined`） |
| **返回** | `get → Promise<unknown>`；其余 `Promise<boolean>` |
| **错误** | `storage quota exceeded`（每插件 >1000 键或单值 >512KB） |

```js
await enest.storage.set('prefs', { theme: 'dark', compact: true })
const prefs = await enest.storage.get('prefs')
await enest.storage.remove('prefs')
await enest.storage.clear()
```

值经 `JSON` 序列化写入，**不要**存函数、循环引用或超大二进制（单值 >512KB 会触发 `storage quota exceeded`）。

### `storage.flush()` / `storage.commit(operations)`

两者都返回 `Promise<{commitId,committedAt,committedKeys}>`。`flush()` 提交本插件此前已入队的 KV；`commit()` 将本批次与本插件已有待写 KV 放进同一事务，提交成功后才发布本批新值。回执不是 CAS 版本，也不包含图片、完成文件、设置或其它插件的数据。

```ts
await enest.storage.set('draft', draft)
const receipt = await enest.storage.flush()
await enest.storage.commit([
  { op: 'set', key: 'document', value: document },
  { op: 'remove', key: 'legacyDocument' }
])
```

`commit` 接受 1–100 个唯一键操作，重复键整批拒绝；键最长 1024 UTF-8 字节、单值 512 KiB，本批加已有待写数据合计不超过 8 MiB（含记账开销）。普通写采用 WAL/NORMAL，显式提交采用 SQLite FULL，macOS 加 fullfsync；空 flush 也写提交标记同步此前普通事务。数据库失败保留已接收的待写数据，不自动接收本批失败的新值；回执通信中断不能推断磁盘未变，应读取业务状态后幂等重试。限制及硬件持久性边界见[存储标准](storage.md)。

### `storage.assets` / `storage.files`

图片使用 `assets.put/list/get/remove`；`blobs` 和 `assets.delete` 为兼容入口。`files.stream.finish()` 返回的完成文件 ID 使用 `storage.files.list/get/remove/export/reveal` 管理：列表默认 100 条、最多 200 条，读取单块最多 512 KiB，删除释放私有输出配额，导出必须由用户在原生保存框选择目标，`reveal` 在系统文件管理器中定位私有文件且需亲手操作。详细参数、旧数据兼容和提交不确定性见[存储标准](storage.md)，完整类型见 [API 类型](api-types.md)。

### `storage.session.get / set / remove / clear`

会话态 KV：适合草稿、临时缓存、轮询状态。

| | |
|--|--|
| **参数 / 返回** | 与 local 相同；载荷配额为每插件8MiB、全局64MiB，不使用local的512KiB单值限制 |

```js
await enest.storage.session.set('draft', { text: '未完成…' })
const draft = await enest.storage.session.get('draft')
await enest.storage.session.clear()
```

?> 关闭 Tab 时主进程会调用 `clearPluginSession(pluginId)`，会话 bag 整体丢弃。**重要状态必须写 `storage.*`，不要只写 session。**

---

## clipboard — 剪贴板

### `clipboard.readText()`

| | |
|--|--|
| **返回** | `Promise<string>` |

```js
const text = await enest.clipboard.readText()
```

### `clipboard.writeText(text, options?)`

| | |
|--|--|
| **参数** | `text: string`（缺省按 `''` 处理）；`options?: { excludeFromHistory?: boolean }` |
| **返回** | `Promise<boolean>` |

```js
await enest.clipboard.writeText('已复制的内容')
// 保留兼容参数；宿主自己的文本、图片和文件写入都不会回送原生变化观察器。
await enest.clipboard.writeText(secret, { excludeFromHistory: true })
```

`excludeFromHistory` 仍接受布尔值，但当前宿主已统一排除自己的写入，不因省略或传 `false` 而将内容送入后台。此机制不删除插件已有历史，也不能控制其它应用记录或插件自行持久化收到的数据。宿主不延迟清空系统剪贴板，避免覆盖用户随后复制的新内容。

### `clipboard.readImage()`

读取系统剪贴板中的图片（PNG dataURL 形式返回）。

| | |
|--|--|
| **返回** | `Promise<{ dataUrl: string; width: number; height: number } \| null>` — 无图片时 `null` |

```js
const img = await enest.clipboard.readImage()
if (img) console.log(img.width, img.height, img.dataUrl.slice(0, 30))
```

### `clipboard.writeImage(dataUrl)`

把图片写入系统剪贴板。

| | |
|--|--|
| **参数** | `dataUrl: string` — `data:image/...` 格式 |
| **返回** | `Promise<boolean>` |
| **错误** | `invalid image dataUrl`（非 data:image 前缀）；`invalid image data`（解码为空图） |

```js
const { dataUrl } = await enest.screen.capture()
await enest.clipboard.writeImage(dataUrl)
```

### 文件、回贴与平台能力

| 方法 | 返回 / 边界 |
|---|---|
| `clipboard.capabilities()` | `Promise<{ files, sourceApp, paste, permissionRequired, reason? }>`；布尔字段反映当前平台能力；`permissionRequired` 表示回贴需要辅助功能授权 |
| `clipboard.requestPermission()` | 同上；macOS 请求辅助功能授权（首次触发一次系统询问，之后进入系统设置引导），Linux Wayland 请求桌面 Clipboard portal 授权，Windows 直接返回可用能力；需亲手操作 |
| `clipboard.writeFiles(paths)` | `Promise<boolean>`；只写文件引用，不复制原件，也不因此获得文件内容读取能力 |
| `clipboard.paste()` | `Promise<{ pasted: boolean; reason?: string }>`；把当前已复制内容回贴到原应用，需亲手操作，后台与 MCP 调用返回 `interaction-required` |
| `clipboard.inspectFiles(paths)` | `Promise<Array<{path,exists:boolean\|null,directory?}>>`；未获当前实例文件能力的路径不探测，`exists` 为 `null` |
| `clipboard.revealFile(path)` | `Promise<boolean>`；宿主先展示原生目标确认，确认并获得文件能力后才定位；取消不授予能力 |

回贴目标由宿主在 Quick 呼出前捕获，失效、系统拒绝或平台不能恢复原窗口时返回 `pasted:false`。复制成功不等于回贴成功；失败时保留已复制内容并提示手动粘贴。来源不能可靠确认时不提供 `sourceApp`；Wayland 不承诺原窗口恢复。

### 剪贴板历史属于插件，不是宿主命名空间

clipboard 的历史模型、去重、置顶、保留、迁移解释与搜索位于插件自己的沙箱后台。它的前台通过 `enest.background.call('history.query', [options])` 等私有 RPC 访问；`history.*` 是该插件自行注册的方法，不是所有插件共有的宿主接口，也不允许跨插件调用。插件的 `createClipboardApi(host)` 只创建本地 facade，不修改或扩充冻结的 `window.enest`。

```js
// 仅 clipboard 插件自己的前台：方法名由其 background/history.mjs 实现。
const page = await enest.background.call('history.query', [{ query: '草稿', limit: 20 }])
```

持续观察由插件声明的开关控制：清单里 `background.events: ["clipboard.changed"]` 加上 `eventSettings` 绑定的布尔设置，用户在插件设置里打开才订阅。声明本身不启动观察，也不需要任何授权。停用或关闭开关后停止订阅，观察器重新开始时只对齐当前剪贴板，不导入停用期间的内容。声明、设置绑定与停用见下节。

---

## background — 插件私有沙箱后台

manifest 的 `background` 声明包内生产 HTML、原生事件、可选的布尔设置绑定和 Quick 搜索能力。例如剪贴板插件使用以下声明，同时在 `contributes.settings` 注册 `monitoring` 开关，由用户决定是否持续观察：

```json
{
  "background": {
    "entry": "assets/background.html",
    "events": ["clipboard.changed"],
    "eventSettings": { "clipboard.changed": "monitoring" },
    "quickSearch": true
  }
}
```

后台只有 `window.enestBackground`，没有普通插件 `enest`、Node、任意网络或路径访问。外部脚本调用 `register({onEvent?,call,search?})` 注册一次；`onEvent(event,data)` 接收当前实例的原生快照，`call(method,args)` 执行本插件方法，`search(query,limit,context)` 返回本插件搜索结果。旧的二参数处理器仍兼容；第三参数含 `requestId/deadlineAt` 与函数式 `signal/onCancel`，用于终止过期查询。查询会话取消或750ms展示期限到达后不再接收该结果，未派发的查询跳过；已派发处理器实际结束前不假释放串行队列，也不会为了搜索期限强杀前面尚在迁移/写入的后台任务。`clipboard.changed` 的数据是带 `revision/capturedAt/type` 的文本、图片或文件引用快照，不是历史记录；宿主只有一个共享的有界原生观察器，不执行历史策略。

`enestBackground.host.private` 提供 `readDocument/writeDocument/getBlob/putBlob/removeBlob`，文档原子替换且数据只属于当前插件。`host.settings.get()` 只读本插件设置；`host.emit(event,data)` 只发到本插件存活前台的 `background.event`。`host.legacy` 仅提供宿主预定的一次性旧数据迁移源，不接受任意文件路径。业务必须等持久化完成再返回，串行化并发修改由插件实现。

前台 `background.call(method,args?,{timeoutMs?}?)` 返回后台结果；默认超时30秒，可设250毫秒至24小时，仍受消息、并发与队列限制，不是无限期保活授权。后台可空闲回收并从私有文档重建。禁用或手动停止后不由设置刷新/Quick 查询偷偷唤醒；性能面板停止后，显式前台调用、禁用再启用或构建更新可以重新启用。关闭前台不等于关闭由事件开关维持的后台订阅。

源码预览的后台也必须有匹配 manifest 的 `dist/assets/background.html` 及构建后的脚本；首次加载或重载时缺失，宿主会先按 `package.json` 的构建命令自动构建一次，构建失败或产物仍缺失才明确失败，不以 Node、宽松网络或直接执行源码兜底。它与本机后端是不同机制。

---

## backend — 本机 Node 后端

声明 `backend.entry` 后，插件可用独立的 utility process 运行完整 Node.js 代码；页面本身仍在沙箱中。协议、配额、关闭流程与宿主控制能力见[插件本机后端](backend.md)。

| 方法 | 说明 |
|------|------|
| `call(method, args?, { timeoutMs? }?)` | 调用本插件自己的后端方法。`args` 默认 `[]`，默认超时 30 秒，可设 250 毫秒至 24 小时；请求、响应和事件都受体积、并发与实例生命周期约束。 |
| `stop()` | 终止本实例后端与在途请求；确认回收后才可重新创建，不能停止其它插件。 |

```js
const onEvent = ({ event, data }) => { if (event === 'job.progress') render(data) }
enest.on('backend.event', onEvent)
try {
  const result = await enest.backend.call('text.sha256', ['hello'])
  // result 由插件自己的后端定义；宿主不做业务驱动回退
} finally {
  enest.off('backend.event', onEvent)
}
```

开发态后端只从产物目录（`enest.output`，缺省 `dist`）加载。打开或重载时，宿主会自动构建缺失或过期的后端入口。修改后端代码后，重载插件以创建新的后端进程。构建失败时仍可打开源码页面，入口缺失时 `backend.call` 会提示缺失产物与构建命令。开发态的 `context.packagePath` 就是该产物目录，插件不要按源码根解析 `runtime/` 等附件。离线预览的整包校验规则见[开发加载](debug.md)。

---

## service — 常驻服务状态

清单声明 `backend.service` 后，宿主可以为本插件运行一个**不依赖页面实例**的 Node 服务进程；页面关闭、实例回收与应用重启都不影响它。声明、启停条件与进程协议见[常驻服务](backend.md#常驻服务)。

| 方法 / 事件 | 说明 |
|------|------|
| `status()` | 返回 `{ state, address, error, enabled, updatedAt }`；`state` 为 `stopped` / `starting` / `running` / `failed`。没有声明服务时返回 `stopped` 且 `enabled` 为 `false` |
| `service.changed` 事件 | 状态变化时推送，载荷同 `status()`；由宿主产生，服务进程不能伪造 |
| `service.event` 事件 | 常驻服务进程主动发给本插件页面的业务事件 `{ event, data }`；发送方身份由宿主按插件绑定 |

```js
const onService = status => renderBadge(status.state, status.address)
enest.on('service.changed', onService)
// 用户在插件自己的设置页打开开关：写清单里声明的那个键（只接受布尔值）
await enest.settings.set('serviceEnabled', true)
const current = await enest.service.status()
```

`enabled` 表示用户是否开启了服务，与 `state` 分开：开关开着但启动失败时 `enabled` 仍为 `true`、`state` 为 `failed`，`error` 给出原因（例如端口被占用、后端未构建）。常驻服务只要清单声明了就能用，不需要授权；用户打开开关即启动，关闭开关即停止。

---

## screen — 原生截图与显示器

宿主 `screen` 只有 `capture`、`displays` 与 `windows`。macOS 的截图和录屏需要系统「屏幕录制」授权。首次使用时，用户确认宿主说明后才会触发系统请求。若需跳到系统设置，宿主结束本次采集，避免拍到设置页。授权后请回到目标画面重新操作；部分系统还需要重启 eNest。查不到状态的平台按已授权处理。Linux Wayland 依赖系统选择器，实际行为需分别验证。

### `screen.capture(opts?)`

截取指定显示器的全部或局部区域。

| | |
|--|--|
| **系统权限** | 需要系统「屏幕录制」授权（macOS）；后台可调用，缺权限时宿主返回说明 |
| **参数** | `opts?: { displayId?: number; bounds?: ScreenBounds }` — 缺省主屏全屏；`bounds` 为设备像素（相对该 display），越界部分自动裁交 |
| **返回** | `Promise<{ dataUrl: string; width: number; height: number; displayId?: number }>` — PNG dataURL、PNG 实际像素宽高与当前显示器 ID；系统提供较小的画面时不强制放大 |
| **错误** | 错误码 `permission-denied`（消息写明缺哪项系统权限、去哪开）、`interaction-required`（后台调用且尚未询问过系统授权）、`Requested display capture unavailable` 等 |

```js
const shot = await enest.screen.capture({ displayId, bounds: { x, y, width, height } })
```

`screen: "snapshot"` 的快捷命令应显式传入 `displayId: request.shortcutDisplayId`。系统已授权时，宿主在等待插件启动前请求静帧，仅在本次命令内供该实例首次同屏 `capture` 使用。取图前仍检查系统权限和显示器几何。原图不落盘，命令结束或取消后不再可取。屏幕变化时应提示用户重新截图。授权未定或平台无法查询时不预取，调用时走系统授权流程。实际画面时间取决于系统采集延迟。

### `screen.displays()`

**亲手操作**：不需要。返回 `Promise<Array<{id,bounds,workArea,scaleFactor,primary}>>`。显示器的 `bounds` 和 `workArea` 都是桌面全局逻辑坐标（DIP），副屏原点可能为负。`screen.capture` 的 `bounds` 则从目标屏左上角 `(0,0)` 起算，整屏设备像素尺寸是 `round(bounds.width × scaleFactor)`、`round(bounds.height × scaleFactor)`。这是选区的参考系，不是 PNG 或视频流实际分辨率；自行裁切时应把两端边界投影到实际画面。选区完全在屏外或捕获期间屏幕几何改变会失败，请重新选择，不要改抓主屏。

### `screen.windows(displayId?)`

截图选区可用的吸附候选：目标屏上各窗口落在屏内的可见矩形，用来让用户点一下就选中那个窗口，而不是手动拖。

| | |
|--|--|
| **系统权限** | 不需要。只读窗口标题与边界，不取窗口内容 |
| **参数** | `displayId?: number` — 缺省主屏 |
| **返回** | `Promise<ScreenWindowCandidate[]>`，即 `{id, name, x, y, width, height}`。坐标相对目标屏左上角 `(0,0)`，单位 DIP；已裁成交集并按窗口叠放顺序从前到后排列（最上层在前），最多 64 条；同一位置命中多个窗口时数组靠前的候选位于上层 |
| **平台差异** | 只有 macOS 能枚举；其他平台与枚举失败都返回空数组 |
| **不保证** | `name` 在未授予屏幕录制时退回进程名；候选只是当次几何快照，窗口移动或最小化后需要重新枚举 |

```js
const candidates = await enest.screen.windows(displayId)
// 把 DIP 换成覆盖层的 CSS 像素：除以 display.scaleFactor
```

宿主会排除 eNest 自身的窗口，返回结果里不会有本应用。

---

## auxiliary / files.stream — 通用原生容器与私有输出

普通插件用 `auxiliary.open({entry,data?,...})` 打开本插件 `assets/` 内的 HTML，返回 `{windowId}`；`send(windowId,data,options?)` 传消息或更新窗口，`close(windowId)` 关闭，`list()` 返回当前实例的 `{windowId,entry}[]`。几何、显示器和样式选项见 `AuxiliaryOpen` / `AuxiliaryUpdate`。辅助页只有 `enestAux`，其 `getContext()` 仅可消费一次；它不继承主页面的剪贴板、设置、文件系统或完整 `enest`。前台通过 `auxiliary.message` / `auxiliary.closed` / `auxiliary.changed` 接收带 `windowId` 的事件。

**顶部表面**：`open({placement:'top-edge',alwaysOnTop:true,focus:false})` 需要用户亲手点击，不能与屏幕捕获或全窗穿透混用。宿主沿当前显示器的可用工作区上沿布置，避免覆盖菜单栏；指针经过另一屏上沿中央触点、或用户显式请求 `send(...,{visible:true})` 时跟随。`getContext().edgeMode` 为 `native` 或 `window`；Wayland 降级成可呼出的普通小窗，位置由合成器决定。辅助页用 `await enestAux.setHitRegions(rects)` 替换最多 48 个本地 DIP 矩形，成功无返回值；宿主路由区域内的输入，空白处穿透。`enest:edge-hover` 消息的 `inside` 表示命中变化，**不是用户手势**。窗口关闭后不再跟踪指针；其他窗口调用会拒绝。

**拖入**：主页面须显式设置 `acceptFileDrop:true`。辅助页在真实 `drop` 事件内立即调用 `enestAux.fromDrop()`，或传入同批 `File[]`，一次 1–20 个本地文件。无参形式直接使用隔离侧捕获的文件，不依赖跨上下文传递 DOM 对象。原生确认会列出目标；允许后返回归属当前插件实例的只读句柄，取消返回 `[]`。网页不能自选路径，旧窗口或过期事件不能签发句柄。可通过 `post` 交回主页面导入。

**媒体与拖出**：`open({resources:[]})` 选择加入，`open` 或 `send` 的 `resources` 数组替换该窗口最多 32 个委派：`{key,kind:'file'|'backgroundImage',id,name}`。`key` 为 1–80 位字母、数字、下划线或连字符；ID 是本插件已完成的私有输出或后台图片，不接收源路径。`enestAux.resourceUrl(key)` 只为本窗口的 `<img>/<video>` 生成地址，媒体流接受 GET/HEAD 和单个字节范围，不能用作页面、脚本或任意 fetch。替换、关闭、退役即撤销相应委派。容器/编解码器依赖系统，不能预览不等于丢失文件。macOS/Windows 可用系统解码器生成 HEIC/HEIF/TIFF 预览（源不超过 96 MiB）；拖出始终用原始字节。

在拖柄上先 `await enestAux.prepareDrag(key)`，再在真实 `dragstart` 中调用 `enestAux.startDrag(key)`。准备只生成私有临时副本，不交出原件；每窗一个待用副本，全局最多四份（含交付宽限期）。`true` 仅代表原生拖动已开始，**不代表目标接收或应删除原件**。未就绪、过期、配额耗尽或非真实拖动会拒绝。普通窗口不主动声明资源时，既有 CSP 和能力不变。

### 辅助页放置小组件

在当前可见、聚焦且接收输入的包内辅助页，从真实点击或 Enter/Space 事件**立即**调用 `enestAux.placeWidget({ x, y, width, height })`。参数是当前客户区内 DIP，只接受四个有限数值且宽高为正；宿主裁切到客户区与交集最大的显示器可用区，裁切后须至少为 80 × 60 DIP。坐标不可靠的 Wayland 返回 `unavailable`。没有候选也返回 `unavailable`；关闭菜单、选项更新或请求提交前失效返回 `cancelled`；非法参数、无可信手势或并发/速率超限会拒绝。每运行实例间隔至少 750ms，全局同一时间只处理一笔放置，整笔请求最多等待 45 秒。屏幕捕获、顶部表面、后台、MCP 及桌面 helper 不具备此入口。

当次原生菜单选择即是这一次操作的凭据，不签发可复用能力。宿主只枚举其他已安装启用、声明 `widget: true` 的功能给原生菜单，不把列表、插件 ID、业务数据或窗口控制权返回画布；调用者只可提交几何，不能指定插件、功能、入口、目标数据或自动安装。选择后宿主复核两端状态与运行代次；不会通过 `parentWindowId` 跨插件嵌入页面。

目标插件在 `launch.registerHandlers({ command })` 收到选中的 `code`、`reason: 'widget'` 及 `payload: { widgetPlacement: { displayId, bounds } }`，`bounds` 为屏幕绝对 DIP，不含来源身份。处理器检查取消信号，使用自己的 `auxiliary.open({ entry, displayId, bounds })` 打开独立窗口。这次选择只覆盖同一显示器、同一范围内的一次可见普通窗口，不包括置顶、捕获、指定父窗或其它操作；隔离与资源限额照常。成功后返回 `{ type: 'done' }`，调用方得到 `placed`；不呈现目标工作台。取消或确认超时不撤销已发生的副作用，迟到时插件应关闭未交付的窗口。

`focus:false` 以不抢焦方式显示；`interaction:'passthrough'` 由原生窗口将鼠标穿透给其他应用，不能用 CSS `pointer-events` 替代。显式切换到 `capture` 或请求聚焦仍需当前交互资格。macOS 上全屏选区、原位贴图、顶部表面与采集控制条使用非激活面板，显示和聚焦不会激活 eNest、切换桌面空间或改变其他应用窗口状态。`contentProtection:true` 只把该辅助窗口排除出屏幕捕获：Windows 10 2004+ 使用 `WDA_EXCLUDEFROMCAPTURE` 完全移除，macOS 设置 `NSWindowSharingNone`（基于 ScreenCaptureKit 的工具仍可能看到），Linux 无等效能力。它不改变捕获行为；控制条和范围框仍应优先放在裁剪区域之外。`parentWindowId` 仅接受本实例的现存非捕获辅助窗口，可让工具栏保持在画布之上。`placement:'display'` 的尺寸只由宿主管理，普通窗口可通过 `send` 的 `bounds` 更新到可见工作区。非捕获窗口默认选择光标所在屏幕，子窗口跟随父窗口的屏幕；录制保留默认主屏行为。

`placement:'display'` 按目标屏的完整 `bounds` 放置，不按菜单栏或 Dock 扣除后的 `workArea` 拉伸内容。`getContext().viewportBounds` 是辅助页**实际内容区**在全局桌面上的 DIP 矩形；`display` 是目标屏，不是内容区。将全局 DIP 映射到页面时，先减内容区原点，再按 `innerWidth / viewportBounds.width` 和 `innerHeight / viewportBounds.height` 缩放。Wayland 不提供窗口的全局位置，旧宿主也可能不返回 `viewportBounds`，不能把 `(0,0)` 当成实测的副屏原点。

`placement:'overlay'` 用于原位贴图。传入目标 `displayId`、`focus:false` 和完整的 `bounds:{ x, y, width, height }`。坐标为全局桌面逻辑像素，宽高必须为正。宿主按完整屏幕裁定位置，不避开任务栏，不套用普通窗口的 80 × 60 下限。该窗口不能带 `capture`。从选区换算时应分别取整左右、上下边界再相减，避免贴边时错位。

真实屏幕快捷键打开的同屏置顶选区初显时可用 `focus:false` 保留原应用焦点。macOS 上这类全屏 `display` 选区以非激活面板显示：初次显示不抢焦点，指针首次移动或按下时面板才成为 key window，不激活 eNest 也不切换前台应用；此后选区页的 CSS 光标（如 `cursor: crosshair`）和键盘处理才实际生效。对这一次可见、接收鼠标的 `display` 选区，宿主会尝试临时注册 Esc 关闭，最多保留 60 秒。选区获得焦点、隐藏、关闭或改为穿透时立即释放。按键冲突或系统要求再次授权时跳过注册，选区页须保留鼠标取消入口。

窗口移动、缩放和屏幕变化后，主页面收到 `auxiliary.changed`（`state.bounds/viewportBounds/display/interaction`），辅助页收到 `onMessage` 的 `{type:'enest:surface-changed',state}`。非录制全屏辅助页自行处理 Esc（编辑文字时先退出输入）并关闭；选区未获焦时由宿主临时租用的全局 Esc 关闭。渲染进程失联时，宿主才兜底恢复鼠标穿透。目标屏移除、重排、旋转或改变缩放时，全屏辅助页也先恢复鼠标穿透并校正位置；捕获窗口关闭。其他屏幕的变化或单纯的工作区变化不打断本屏的选区或录制。插件应同步取消未完成的指针操作，并保留可关闭的工具栏。

声明 `activation.resident` 的插件可恢复非捕获辅助窗口，但必须 `focus:false`；全屏页还必须鼠标穿透，不能在开机恢复时自动接管桌面。辅助页真实原生点击/按键提供短时、绑定当前实例的交互资格；MCP 和索引回填不会继承该资格。文件选择/保存对话框优先附着本插件可见的辅助窗口，不为弹出对话框而拉起主窗口。停止、禁用、卸载、升级与退出回收整个实例的所有辅助窗口。

开发模式的辅助入口同样只能读取 `public/assets/` 下的实际本地资产，不能直接加载 JSX 或 Vite 服务器，也不能扩大主桥。需要编译的辅助界面由插件自己的开发配置生成；正式分发仍放在 `assets/`。

打开辅助窗口需要用户亲手操作。后台运行与 MCP 调用返回 `interaction-required`，例外是常驻插件恢复非捕获窗口（必须 `focus:false`）和用户从组件选区授权的那一次。每插件最多 8 个辅助窗口，全局最多 24 个。关闭窗口或实例后，相关授权不能复用。

`capture` 需要系统屏幕录制授权。普通入口要求插件挂在前台。直达录制命令仅允许同一实例打开一次同屏、可见、置顶的控制条，须使用 `capture.autoStart:true`。`screen:'stream'` 由按键确认；`screen:'select-stream'` 须先打开 `placement:'display', interaction:'capture', focus:false` 的选区页。用户在可见选区上实际按下并松开鼠标左键或按回车后，先将选区改为鼠标穿透，再在确认后 2 秒内打开控制条。取消或超时后需重新选择。

只有可见且聚焦的采集页主框架能对指定显示器调用一次 `getDisplayMedia`。需要真实操作，或在 `autoStart` 窗口打开后 5 秒内请求。页面不能自报捕获来源、合成激活或绕过系统授权。音频为系统回放声，取决于平台支持。

捕获页的 `getDisplayMedia` 失败时只会得到 `NotAllowedError`，看不出是缺系统权限还是缺交互资格。因此宿主会额外给辅助页发一条 `{type:'enest:capture-failed', message}`：`message` 是可直接展示的中文说明，讲清缺哪项系统权限、去系统设置哪一页。辅助页应在 `onMessage` 里处理它并提示用户，不要只依赖 `getDisplayMedia` 的 reject 原因。

`files.stream` 是基础私有输出能力，不是任意文件系统接口：

| 方法 | 返回 / 边界 |
|---|---|
| `open({extension})` | `Promise<{streamId}>`；扩展名为1–12位小写字母/数字，`part` 为保留值，不接受路径 |
| `write(streamId,sequence,bytes)` | `Promise<void>`；`bytes` 为非空 `ArrayBuffer`，序号从0递增，等待 ACK 后继续写 |
| `finish(streamId)` | `Promise<{id,path,size}>`；同步、关闭并提交私有文件后才成功；path 为 deprecated 兼容字段 |
| `abort(streamId)` | `Promise<boolean>`；丢弃未完成输出 |

每插件最多2流、全局16流；每块512KiB、每流最多16个待写/8MiB排队、单文件1GiB、每插件私有输出4GiB/4096项。`id` 原样交给 `storage.files` 进行列表、分块读取、删除或导出；`path` 不能当作下一次任意路径读写的凭据。强制销毁会回收窗口、捕获轨和未完成输出；正常关闭只在有界收尾期内尝试保存，超时/磁盘失败不能显示保存成功。rename 提交后发生目录同步失败或代次失效时，已发布文件保留并明确报告已提交但完成状态未确认；应先刷新文件列表，不能把 reject 当作文件必定不存在。卸载清理该插件私有输出，不改写已保存的业务历史。详见[私有输出生命周期](storage.md)。

---

## 插件侧选区、录制与贴图

官方插件共享包 `@enest/native-surfaces` 实现选区、图像缩放、贴图交互、MediaRecorder 与录制状态。它组合上述原生能力，创建独立 facade；不是 SDK 新命名空间，不改写 `window.enest`。插件需将此包及页面资产随自身构建，Vite 配置加入 `nativeSurfacesAssets()`（导入自 `@enest/native-surfaces/vite`），生成分发路径 `assets/vendor/native-surfaces/`。

```js
import { createNativeSurfaces } from '@enest/native-surfaces'

const surfaces = createNativeSurfaces(window.enest)
const bounds = await surfaces.screen.selectRegion()
if (bounds) {
  const { dataUrl } = await surfaces.screen.capture({ bounds })
  await surfaces.pin.open({ dataUrl, width: 420, title: '参考图' })
}
```

此包的 `surfaces.screen.selectRegion()` 返回带 `displayId` 的设备像素矩形或 `null`；选区截图与当前置顶选区页都需要用户亲手操作。`surfaces.pin.open/close/list/closeAll` 管理本插件贴图，仅接收图片 dataURL，不提供任意路径读取。

`surfaces.pin.open` 另有三个可选项：`bounds:{x,y,width,height}` 为桌面全局 DIP，传入后贴图落在该位置而不是按 `width` 居中，小于宿主下限（80×60 DIP）的尺寸会被抬到下限；`text` 为所有者页面生成的文字层，形状是「按行分组的 `{text,x,y,width,height}` 数组」，坐标为原图像素，空文本与非有限坐标的项会被丢弃，总量超过约 512 KiB 时截断；`onMessage(event)` 接收该贴图页的 `auxiliary.message` / `auxiliary.closed` 事件。贴图页一律带下沿工具条：复制图片、复制全部文字（仅有文字层时）、标注、保存、取字/拖动切换（仅有文字层时）、关闭；不传 `text` 时图片仍可取用工具条，只是没有可选中的文字。贴图页自身没有剪贴板与文件桥，这些动作都只回传给所有者页面执行：`{type:'copy', kind:'text', text}` 与 `{type:'copy', kind:'image'}` 由所有者调用 `clipboard.writeText` / `clipboard.writeImage`，`{type:'annotate'}` 与 `{type:'save'}` 不带数据，由所有者决定如何编辑和保存这张图。页内 Ctrl+C 在取字模式下复制选中的文字，未选中文字或处于拖动模式时复制整张图片，之后可在别处 Ctrl+V 粘贴。取字模式下贴图页不响应拖动，按住 Alt 才切换为拖动与滚轮缩放；鼠标交互是整窗级的，可取字的贴图会拦截其覆盖区域的点击。识别模型与推理属于插件，此包不提供 OCR。升级前打开的旧版贴图仍会被 `list/close/closeAll` 识别为本插件的贴图。

`surfaces.screen.record.start({bounds?,displayId?,withAudio?})` 等待用户在辅助页真实点击开始后返回 `{sessionId}`；`stop(sessionId)` 返回 `{id,path,size,durationMs}`，其中 `id` 用于 `storage.files`，`path` 仅兼容；`cancel(sessionId)` 丢弃未完成录制。每个 facade 同时只保留一个录制会话，状态与裁剪/编码策略属于插件；输出通过有序 `files.stream` 提交，不再写宿主的业务专用 `recordings/` 服务。

第三方也可用 `auxiliary` 实现自己的交互，不必复制官方业务包。辅助页/后台、主页面和 Node 后端的能力不同，不能交换桥对象来绕过亲手操作限制，见[窗口边界](settings-and-windows.md)。

---

## net — 受控网络请求

### `net.fetch(req)`

受控 HTTP(S) 请求，用于调用开放 API / 拉取文本资源 / 流式订阅。

| | |
|--|--|
| **参数** | `req: { url: string; method?: 'GET' \| 'POST' \| 'PUT' \| 'PATCH' \| 'DELETE' \| 'HEAD'; headers?: Record<string, string>; body?: string; timeoutMs?: number; stream?: boolean }` |
| **返回** | `Promise<{ status: number; headers: Record<string, string>; body: string; streamed?: boolean; reqId?: string }>`（`stream:true` 时 `body` 为空，分片走 `net.chunk` 事件） |

硬约束（超限直接 reject，见 [错误码](errors.md)）：

- **协议限制**：缺省 URL 与每次重定向都必须是 `https://`；manifest 声明 `"net": { "allowInsecure": true }` 时才放行明文 `http://`。宿主有界手动跟随，逐次校验协议；这不是目标 IP/内网隔离策略，不承诺阻断所有内网请求或 SSRF。
- **GET / POST / PUT / PATCH / DELETE / HEAD**
- **响应体上限**：非流式 2 MiB；`stream: true` 流式 32 MiB，完整响应体经 `net.chunk` 事件分片推送，不是先返回 2 MiB 再推送余量；普通 chunk 为 base64。
- **SSE**：`stream: true` 且响应 `content-type: text/event-stream` 时按行转发 `data:` 事件（chunk 为 utf8 文本，`done: true` 终态）
- **超时**：默认 15s，可传 `timeoutMs` 调整（下限 1s、上限 120s）；超时报 `net.fetch timeout`

```js
const res = await enest.net.fetch({
  url: 'https://api.example.com/v1/quote',
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ lang: 'zh' }),
  timeoutMs: 10_000
})
if (res.status === 200) console.log(res.body)

// 流式（>2MB 响应 / SSE）：
const off = enest.net.onChunk(({ reqId, chunk, done, error }) => {
  if (done) { off(); return }
  const text = atob(chunk) // base64 → 文本（SSE 模式 chunk 已是 utf8 文本）
  console.log(text)
})
await enest.net.fetch({ url: 'https://api.example.com/stream', stream: true })
```

---

## net.socket — 出站 TCP 连接与本地 WebSocket 桥

供 noVNC、TCP 调试类插件使用。仅 outgoing 连接（不提供任意监听）；与
插件自己的 SSH 后端打开的本地隧道口衔接：先建隧道，再
`socket.connect({ host: '127.0.0.1', port: <隧道本地口> })`。

| 方法 | 说明 |
|------|------|
| `net.socket.connect({ sessionId?, host, port, tls?, timeoutMs? })` | 建立 TCP / TLS 连接 → `{ socketId }`；连接超时缺省 10s；**每插件并发上限 8** |
| `net.socket.send(socketId, data, encoding?)` | 默认按 UTF-8 原样发送，包括 `PING` 等恰好符合 base64 字符集的文本；发送二进制须传第三参数 `'base64'`。每 socket 1MB/s 令牌桶限速（突发 2MB） |
| `net.socket.close(socketId)` | 关闭连接（插件关闭时宿主自动释放全部 socket） |
| `net.socket.list()` | 本插件 socket 概览（含 ws 桥端口、收发字节统计） |
| `net.socket.serveWs(socketId)` | 为已连接 socket 起本地 WebSocket 桥 → `{ url, token, port }` |

迁移旧调用：此前 `send(socketId, data)` 会猜测 base64；现在省略编码始终发送 UTF-8 文本。发送二进制的插件须改为 `send(socketId, base64Data, 'base64')`，接收事件的 `chunk` 仍为 base64。显式 base64 输入必须符合标准字母表及填充格式，格式错误会拒绝发送。

**亲手操作**：不需要。网络能力在后台运行和 MCP 调用中同样可用。

**事件**（`enest.on(...)` / 命名空间订阅）：

| 事件 | 载荷 | 说明 |
|------|------|------|
| `net.data` | `{ socketId, chunk }`（base64） | 对端数据（64KB / 20ms 双阈值节流合并） |
| `net.close` | `{ socketId, reason }` | 连接关闭（对端关闭 / 本端关闭 / 错误） |

**serveWs 模式**：桥服务只绑 `127.0.0.1` 随机端口，`token` 一次性（首个命中连接消费，
后续连接即使 token 对也被拒绝；忽略客户端扩展 offer，不协商压缩并拒绝带 RSV 的帧）。桥建立后该 socket 的双向流直通 ws 二进制
帧（不再经 IPC 分片），不识别 RDCleanPath、X.224 或其他应用协议。RDP 协商由远程桌面插件私有后端提供；这里以插件页内 noVNC 等字节流客户端为例：

```js
const { socketId } = await enest.net.socket.connect({ host: '127.0.0.1', port: 5901 })
const { url } = await enest.net.socket.serveWs(socketId)
const ws = new WebSocket(url)  // ws.binaryType = 'arraybuffer'，双向二进制流
ws.binaryType = 'arraybuffer'
```

---

## sys — 本机进程与端口

| 方法 | 说明 |
|------|------|
| `sys.processes()` | 进程列表（`ps -axo pid,pcpu,pmem,rss,user,comm`；Linux 探测式回退）；1s 采样缓存 |
| `sys.ports()` | 监听端口（`lsof -nP -iTCP -sTCP:LISTEN`；Linux 回退 `ss -ltnp` / `netstat`）；1s 采样缓存 |
| `sys.cpuUsage()` | 两次系统计数采样之间的整机 CPU 占用，按所有逻辑核心合计，范围 0–100；1s 采样缓存。首次采样、间隔超过 30 秒或系统计数不可用时返回 `null`，不要当作 0% |
| `sys.kill(pid, { signal?, confirmed })` | 结束进程：宿主原生对话框确认 PID / 进程目标，`confirmed` 不能代替原生确认；`signal` 支持 TERM（缺省）/ KILL / INT；宿主拒绝 kill 自身进程与 PID ≤ 1 |

**亲手操作**：需要。结束进程前宿主展示原生确认框并复核进程身份，`confirmed` 参数不能代替它；后台与 MCP 调用会被拒绝。进程列表、端口和 CPU 采样不需要亲手操作。

---

## permission — 系统权限

插件不需要自己判断操作系统是否已授权。截图、录屏、回贴、通知等宿主接口内部已经接好了查询与提示，多数插件不必主动调用这两个方法；需要在自己的界面里显示「去授权」入口时才用。

kind 取 `screen`（屏幕录制）、`accessibility`（辅助功能，剪贴板回贴用）、`microphone`、`camera`、`notification` 之一。平台差异与状态含义见 [系统能力与系统权限](permissions.md)。

| 方法 | 说明 |
|------|------|
| `permission.status(kind)` | 纯查询：只读状态，不弹任何系统窗口、不打开设置。返回 `Promise<{ kind, status, reason? }>`；`status` 为 `granted` / `not-determined` / `denied` / `restricted` / `unknown` / `not-applicable`。`reason` 只在受阻时给出，可直接展示。后台与 MCP 调用可用 |
| `permission.request(kind)` | 需要亲手操作。先查状态，返回结构同上。首次请求麦克风或摄像头时调用系统授权窗。辅助功能与屏幕录制由宿主引导。通知在 macOS 和 Windows 提供打开系统设置的入口，状态返回 `unknown`。 |

```js
const { status, reason } = await enest.permission.status('screen')
if (status !== 'granted' && status !== 'not-applicable') {
  showAuthorizationHint(reason)
}

// 用户点击「去授权」时：缺权限会弹出宿主说明框，用户选择后跳到系统设置。
await enest.permission.request('screen')
```

同一项权限只显示一份说明框。点「暂不」取消当前操作。权限仍缺失时，宿主会在询问结束后一分钟内通过 `reason` 返回授权路径，插件可直接在界面展示。操作前的检查和主动请求共用这段时间。已授权时下次检查立即生效。后台运行与 MCP 调用遇到 `denied` 或 `restricted` 时返回 `permission-denied`，尚未询问过时返回 `interaction-required`。

---

## shell — 系统能力

### `shell.resolvePath({ input, base? })`

宿主与插件共用同一套本地路径词法规则。`base` 为 `home`（默认，当前用户目录）、`data`（本插件私有数据目录）或 `cwd`（宿主工作目录）。相对路径、`.`、`..` 按选定基准解析；`~` / `~/` 展开当前用户目录，Windows 另支持 `~\\`、完整盘符和 UNC 网络共享路径。Windows 的 `\\folder` 是相对于基准盘符的根路径，不是完整绝对路径；`C:folder` 这种盘符相对路径被拒绝。macOS 不把 Windows 盘符或 UNC 当成本地路径。

返回 `{ path, absolute, base, exists, error? }`；失败时 `path: null`，`absolute` 表示原输入是否为完整绝对路径或 `~` 路径，`exists` 只是当前时刻的存在性探测。保留合法文件名中的空格；拒绝空输入、空字符、`~otheruser`、URL/协议（包括 `mailto:`、`file:`、`ssh:`）、SSH 远端和设备命名空间。

```js
const resolved = await enest.shell.resolvePath({ input: '~/Documents', base: 'home' })
if (!resolved.path) showError(resolved.error)
```

解析不创建目录、不读取文件内容，也不签发任何访问能力。实际读写继续使用用户选定的文件句柄；`exists: true` 不代表当前插件有权读写。系统“打开方式”收到的 `file:` URL 由可信宿主入口转换，不由此 API 接受任意协议。

### `openWith.register(contribution)` / `openWith.unregister(id)`

在插件页面登记本插件能打开的文件或链接。固定类型优先写在 [manifest `contributes.openWith`](manifest.md#打开方式contributesopenwith)，这样安装后不必先启动插件。按用户配置决定的类型可在运行时注册，不需要在清单重复声明。

```js
await enest.openWith.register({ id: 'notes', extensions: ['note'], schemes: ['my-notes'] })
// 用户在插件内关闭该功能时：
await enest.openWith.unregister('notes')
```

`register` 成功后返回 `void`；同一登记 ID 再调用会替换该项。宿主按调用实例绑定来源，每插件最多 8 项运行时登记；非法输入、保留协议、他人已占用的协议或与本插件清单重名的 ID 会拒绝。`unregister` 只撤销本插件运行时登记，实际移除返回 `true`，不存在返回 `false`。登记保存在本机：关掉插件后仍可冷启动打开；停用、卸载或替换插件构建会撤销旧登记。

清单里的声明项不归 `unregister` 管：它们是否参与候选由用户在宿主设置 → 通用 → 默认打开方式里按声明项开关，插件不必（也不能）替用户切换。

登记只增加 **eNest 内的候选插件**，不改变操作系统默认，也不直接授予文件访问权。未选过插件时，多个候选或仅来自运行时的候选会先请用户选择。系统打开 eNest 后，选中的插件通过 `onEnter` 收到 `code: 'open-file' | 'open-url'` 及 `payload: { paths?, handles?, url? }`；文件内容通过 `localFiles.read({ handleId })` 读取。系统默认只由用户在宿主设置 → 通用 → 默认打开方式明确操作；是否生效以目标平台检测为准。

### `shell.openExternal(url)`

用系统默认浏览器打开外部链接。

| | |
|--|--|
| **亲手操作** | 需要。后台与 MCP 调用返回 `interaction-required` |
| **参数** | `url: string` |
| **返回** | `Promise<boolean>` |
| **错误** | `interaction-required`（后台调用）；`only http(s)/mailto/tel urls allowed` |

允许的 scheme：`http` / `https` / `mailto` / `tel`。`file://`、`javascript:`、自定义协议一律拒绝。插件页面里的 `window.open` / `<a target="_blank">` 外链同样统一经此入口交系统打开，因此需要亲手点击。

```js
await enest.shell.openExternal('https://github.com')
```

### `shell.login(request)`

在应用内窗口里登录一个外部站点，并把登录会话交回插件页面。适合目标站点只提供网页登录、没有可供第三方使用的登录接口的情况。

| | |
|--|--|
| **亲手操作** | 需要。后台与 MCP 调用返回 `interaction-required` |
| **参数** | `request: { url: string; successUrlPrefix: string; title?: string; width?: number; height?: number; contentWidth?: number }` |
| **返回** | `Promise<{ ok: true; url: string; cookies: Cookie[] } \| { ok: false; reason: 'cancelled' }>` |
| **错误** | `interaction-required`（后台调用）；`web.login: url must be an https URL`；`web.login: url origin is not declared in net.loginOrigins (<origin>)`；`web.login: successUrlPrefix must be an https URL with a path`；`web.login: successUrlPrefix origin is not declared in net.loginOrigins`；`web.login: too many login windows` |

宿主弹出一个独立窗口加载 `url`，用户在**目标站点自己的页面**里完成登录。主框架导航到以 `successUrlPrefix` 开头的地址时视为登录成功，宿主读出这次会话的全部 cookie 交给插件，然后**自动关闭登录窗口**。用户在登录成功前关掉窗口、页面离开已声明的站点、加载失败或超过 10 分钟，都按取消处理。

**同名 cookie 原样交回，宿主不做去重**：站点常在多个子域各发一份同名 cookie（例如长期登录凭证同时出现在 `www` 与 `open.e`），服务端靠 domain 区分。宿主按名字去重会丢掉真正的那一条，插件存下来的会话反而立刻失效。每条 cookie 都带 `domain` / `path`，请按域保存并在发请求时按域名取用，不要压成 `name=value; name=value` 的字符串。

**到达成功页后等 cookie 稳定再交出**：登录站通常先跳成功页，再由页面脚本下发或轮换会话 cookie。宿主会反复读取，直到连续两次快照一致（最多 3 秒）才交回，避免插件存到不完整的一组、下次启动就被判未登录。

```js
const manifest = {
  net: { loginOrigins: ['https://cloud.example'] }
}
const result = await enest.shell.login({
  url: 'https://cloud.example/web/login',
  successUrlPrefix: 'https://cloud.example/web/main'
})
if (result.ok) {
  await enest.vault.set('cloud.session', JSON.stringify(result.cookies))
}
```

边界：

- **只接受 https，且必须落在 `net.loginOrigins` 声明的站点内**。起始地址、成功前缀，以及登录过程中的每一次跳转都会校验；跳到未声明的站点时窗口立即关闭并按取消处理，用户不会在不该出现的站点里输入凭据。
- **窗口里没有任何宿主能力**：不挂 preload，没有 `window.enest`、没有 IPC，也不能申请摄像头、麦克风、定位、通知，不能下载、不能新开窗口、不能嵌入 `<webview>`。
- **会话是这次登录专用的**：cookie 不写入宿主磁盘，不与壳、其它插件或其它登录共用；结果交出后会话立即销毁。
- cookie 只交回发起调用的插件页面。宿主不保存、不记录；会话凭据属于敏感数据，应经 `vault.set` 存放，不要写进 `storage` 或日志。
- 每个插件同时最多 2 个登录窗口。插件关闭或重载时，它打开的登录窗口随之关闭。
- 登录窗口是**普通可缩放的子窗口**，保留系统标题栏与关闭按钮，按 Esc 也按取消处理。默认尺寸接近桌面浏览器（1200×900），并按所在显示器的可用区域收敛；`width` / `height` 只是偏好值。长登录页可拖拽放大，不必靠滚动。
- `contentWidth` 声明**登录页按多少 CSS 像素排版**。不少站点的主容器写死宽度（如 `width:1440px; min-width:1280px`）且没有小屏断点，窗口更窄时右侧会露出空白背景并出现横向滚动条。声明后宿主在窗口窄于该值时等比缩小页面，拖大到该值以上自动恢复 1:1。它只是排版提示，不改变窗口几何；不声明则按窗口实际宽度 1:1 渲染。
- `successUrlPrefix` 是**前缀匹配**，请给出足够具体的地址（含路径），不要只给到域名。

### `shell.saveTextFile(payload)`

弹出系统保存对话框，把文本内容写入用户选择的路径。

| | |
|--|--|
| **亲手操作** | 需要。宿主弹出原生保存框请用户选定目标 |
| **参数** | `payload: { defaultName?: string; filename?: string; content: string }` |
| **返回** | `Promise<{ ok: boolean; path: string } \| null>` — 用户取消时返回 `null` |

```js
const saved = await enest.shell.saveTextFile({
  defaultName: 'report.md',
  content: markdownText
})
if (saved?.ok) enest.ui.toast({ message: `已保存到 ${saved.path}` })
```

---

## vault — 密钥保险库

保存本插件的连接口令、API token 等敏感信息，不能读取系统已有凭据。系统加密不可用时保存失败，不会静默降级为简单混淆。**只写不读**：存入后返回一个 `secretRef` 引用，之后把引用传给 SSH / 数据库连接参数，明文不会回到插件页。

### `vault.set(key, secret)`

| | |
|--|--|
| **参数** | `key: string`（插件内唯一的标识，如 `prod-db`）；`secret: string` |
| **返回** | `Promise<{ secretRef: string }>` |

### `vault.has(keyOrRef)` / `vault.remove(keyOrRef)`

| | |
|--|--|
| **参数** | `keyOrRef: string` — 存入时的 key 或返回的 secretRef 均可 |
| **返回** | `Promise<boolean>` |

```js
const { secretRef } = await enest.vault.set('prod-db', password)
// 之后连接时只传引用，不再持有明文
// secretRef can be passed to the plugin's own backend; never return plaintext to the page.
await enest.backend.call('connect', [{ host, username, secretRef }])
```

---

## notify — 系统通知

### `notify(payload)`

| | |
|--|--|
| **亲手操作** | 不需要，后台同样可用。系统通知权限由宿主处理 |
| **参数** | `payload: { title?: string; body?: string }` |
| **返回** | `Promise<boolean>` |

- `title` 缺省为 `'eNest'`
- `body` 缺省为 `''`

```js
await enest.notify({ title: '备份完成', body: '已写入 128 个文件' })
```

---

## log — 运行日志

插件把运行中的关键步骤、异常和警告交给宿主的统一日志。这些日志在「设置 → 开发者 → 运行日志」里实时可见，按天保存在数据目录的 `logs` 文件夹，导出诊断包时一并带上。用户在 GitHub 提交问题时附上诊断包，维护者就能看到插件自己记录的上下文。

### `enest.log.write(payload)`

| | |
|--|--|
| **参数** | `payload: { level, source?, message }` |
| **返回** | `Promise<boolean>` |

| 参数 | 说明 |
|--|--|
| `level` | 必填，`debug` / `info` / `warn` / `error` 之一 |
| `source` | 可选的分类名，最长 64 字符；缺省为 `log` |
| `message` | 必填正文，最长 16 KiB，超出部分被截断 |

**调用入口**：普通插件主页面可用，后台进程与常驻服务请改用宿主控制通道的 `log.write`（见[后端说明](backend.md)）。归属由宿主按调用者填写，插件不能冒充别的来源。

**输入与预算**：每个插件每秒最多写入 30 条。超出的部分被丢弃，不报错；窗口结束时宿主补一条「已丢弃 N 条」，读日志的人能知道这里被限流过。

**成功语义**：返回 `true` 表示已接受并落盘。被限流丢弃的调用同样返回 `true`——写入日志不该让业务失败。

**失败、取消与清理**：`level` 不是四个合法值之一、`message` 不是字符串时 Promise 拒绝，没有任何内容写入。可以安全重试。日志写入不持有句柄或监听，无需清理。

**平台与兼容**：三平台行为一致，没有系统授权要求。旧宿主没有 `enest.log` 时，该属性为 `undefined`，调用前应判断：

```js
// 推荐写法：旧宿主上退回控制台，不报错
function logError(source, message) {
  if (window.enest?.log) return enest.log.write({ level: 'error', source, message })
  console.error(`[${source}] ${message}`)
}

await enest.log.write({ level: 'info', source: 'sync', message: '开始同步 24 个文件' })
await enest.log.write({ level: 'warn', source: 'sync', message: '3 个文件被跳过：只读' })
await enest.log.write({ level: 'error', source: 'sync', message: `同步失败：${error.message}` })
```

**用 kit 的帮手，省掉上面的判空**：`@enest/plugin-kit/log` 已经把这些处理好了——旧宿主没有桥时静默跳过、写入失败不抛错、分类名截到 64 字符、正文截到 16 KiB。插件里只要一行：

```js
import { logInfo, logWarn, logError, errorText } from '@enest/plugin-kit/log'

logWarn('sync', '3 个文件被跳过：只读')
logError('save', `保存失败：${errorText(error)}`)
```

它永远不抛错，调用方不用 catch。后端进程 import 不到 kit，请改用 `console.warn` / `console.error`（宿主会自动接住并写进统一日志），或后端自己的 `log.write`。

?> 不要把令牌、密码或文件内容写进日志。导出的诊断包会自动替换常见的密钥格式，但识别不了的格式会原样留着。

---

## quickInput — Quick 顶部输入接管

### `quickInput.configure(config)` / `release()` / `escape()`

当前 Quick 逻辑会话的插件，以及保留 quick 布局的独立窗口，可接管各自顶部输入框；布局值本身不授予其它窗口的输入权。

| | |
|--|--|
| **参数** | `config: { placeholder: string; value: string }` — placeholder ≤160 字符，value ≤100000 字符 |
| **返回** | `Promise<boolean>` — 接管/释放/退出是否生效 |

```js
await enest.quickInput.configure({ placeholder: '输入待办内容…', value: draft })
const offChange = enest.quickInput.onChange(value => setValue(value))
const offAction = enest.quickInput.onAction(action => {
  if (action === 'submit') save()
})
```

Quick 自动隐藏只改变可见性，不退出已进入的插件，也不清除其接管值；再次呼出复用同一实例，恢复期间不把临时未就绪的输入状态当成退出请求。Esc/返回、显式关闭、禁用或卸载结束会话；迁入主窗解除顶部接管，迁入 quick 布局独立窗口可保留字段值。旧 generation 的消息无效。未配置顶部输入的插件不会因用户在顶栏打字而退出，返回全局搜索须使用 Esc/返回。`onChange` 收到宿主输入框的实时文本，`onAction` 收到 `next / previous / submit / clear`（方向键、Enter、清空）。完整键盘语义见[多布局工具接口 — 接管顶部输入](dual-mode-tools.md#接管顶部输入)。

### `quickInput.readContext()`

读取本次 Quick 启动注入给当前插件实例的输入上下文（文本 / 粘贴图片 / 粘贴文件）。

| | |
|--|--|
| **参数** | 无 |
| **返回** | `Promise<QuickEnterInput \| null>` — `{ text?, query?: { raw, trigger? }, images?: Array<{ dataUrl, width, height }>, files?: Array<{ handleId, path, name, size, kind }> }`；无上下文、会话已结束或实例已换代返回 null |

```js
// onEnter 已交付同一对象；在同一逻辑会话内需要继续处理时重读。
const ctx = await enest.quickInput.readContext()
if (ctx?.images?.length) importImages(ctx.images.map(image => image.dataUrl))
```

文件条目经 `localFiles.read/list({ handleId })` 读取（宿主签发的只读句柄），`path` 仅用于展示。上下文在宿主发送 `onEnter` 前登记，只在实际拥有顶部输入资格的当前实例内可读。Quick 自动隐藏保留本次上下文；Esc/返回、迁出 Quick、换代或销毁后失效，无输入的新会话不能读取上一会话的正文或附件。重复激活不重放旧上下文。字段边界与启动语义见[多布局工具接口 — 输入上下文](dual-mode-tools.md#输入上下文)。

---

## 事件总线

### `on(event, cb)` / `off(event, cb)`

底层事件订阅。生命周期与主题 API 均封装自它。

| | |
|--|--|
| **参数** | `event: string`，`cb: (data: unknown) => void` |
| **返回** | `void` |

```js
function onEnter(data) { console.log('enter', data) }
enest.on('enter', onEnter)
enest.off('enter', onEnter)
```

内置事件名：

| 事件 | 触发 | 数据 |
|------|------|------|
| `enter` | 首次加载完成 / Tab 激活 / 唤醒重建 | `{ tabId, code?, type?, payload?, input?, mode? }` |
| `out` | 切到其它 Tab / Quick 退场 | `{ isKill: false }` |
| `beforeClose` | 即将销毁 | `{ reason }` |
| `destroy` | 关闭已开始 | `undefined` |
| `mode-change` | 布局值变化（quick / shell；不重载页面，同布局的容器迁移不发送） | `{ mode }` |
| `theme-change` | 主题变更 | `{ mode, tokens }` |
| `hotkey` | 插件注册的全局热键被按下 | `{ accelerator }` |
| `locale-change` | 壳子界面语言变更 | `{ locale }` |
| `quick-query` | Quick 搜索查询（已注册 provider 的插件） | `{ reqId, query }` |
| `quick-query-cancel` | 当前查询超时或其会话被取消 | `{ reqId }` |
| `backend.event` | 本插件后端命名事件 | `{ event, data }` |
| `deadline-task-change` | 本插件计划状态提交 | `{ taskId }` |
| `background.event` | 本插件沙箱后台主动发布；具体事件名由插件定义 | `{ event, data }` |
| `auxiliary.message` | 本插件当前辅助页发送消息 | `{ windowId, data }` |
| `auxiliary.closed` | 本插件辅助页关闭 | `{ windowId }` |
| `auxiliary.changed` | 本插件辅助窗口几何或鼠标模式改变 | `{ windowId, state }` |
| `shell-notice` | 壳统一通知（任何关键节点；见下方「壳通知」） | `ShellNotice` 信封 |
| `save-requested` | 壳请求立即保存（更新重启 / 退出前；建议用 `onSaveRequested`） | `{ reason, deadlineMs, operationId }` |

回调抛错会被捕获，**不会**影响其它监听器。

---

## 壳通知（ShellNotice）

壳软件的关键节点（更新、保存、退出、外观……）统一按一套标准 JSON 信封广播给所有运行中插件，插件按 `topic` 订阅自己关心的通知。未来新增节点只扩展 topic 清单，**信封字段不变**。

### 信封结构（v1）

```json
{
  "v": 1,                        // 信封结构版本；不认识的版本必须忽略
  "seq": 42,                     // 会话内单调递增序号（主进程重启归零，仅排序/诊断用）
  "ts": "2026-10-14T09:30:00.000Z", // 事件产生时间（ISO 8601）
  "source": "shell",             // 来源恒为 'shell'（预留给未来非壳来源）
  "topic": "update.available",   // 通知主题，点分命名空间 <域>.<节点>
  "data": { "currentVersion": "0.0.1", "latestVersion": "0.0.2" } // 示例版本，不代表发行状态
}
```

约定：**未知 topic 一律忽略**（向前兼容）；`data` 按 topic 约定，见下表。

### v1 topic 清单

| topic | 触发 | data |
|-------|------|------|
| `update.available` | 检查到新版本（尚未下载） | `{ currentVersion, latestVersion }` |
| `update.downloaded` | 更新包下载完成，可安装 | `{ version }` |
| `update.installing` | 即将退出安装（最后保存机会；随后 `app.before-quit` 与 `beforeClose` 还会各来一次） | `{ version }` |
| `update.error` | 检查 / 下载 / 安装出错 | `{ message }` |
| `save.requested` | 壳请求插件立即保存数据（更新重启 / 退出前） | `{ reason: 'update'\|'app-quit'\|'manual', operationId, deadlineMs }` |
| `app.before-quit` | 应用即将退出（随后收到 `beforeClose(app-quit)`） | `{ reason }` |
| `appearance.changed` | 主题 / 字体 / 动画档变更 | `{ kind: 'theme'\|'font'\|'animation' }` |

### `onNotice(topic?, cb)`

| | |
|--|--|
| **参数** | `topic?` 省略收全量；传入时只收该 topic（TypeScript 下 `data` 类型自动收窄） |
| **返回** | 取消订阅函数 |

```js
// 只关心更新
const off = enest.onNotice('update.available', (notice) => {
  console.log(notice.data.latestVersion) // 类型已收窄
})

// 全量（按 topic 自行分发）
enest.onNotice((notice) => {
  if (notice.topic === 'appearance.changed') refreshLook(notice.data.kind)
})
```

等价的底层写法：`enest.on('shell-notice', cb)`（数据即信封对象）。

### `setDirty(dirty)` / `onSaveRequested(cb)` — 数据保存双保险

更新弹框点「立即更新并重启」、以及应用退出前，壳会先**检测未保存数据**再**一键保存**。插件配合方式：

| | |
|--|--|
| `setDirty(dirty)` | 不上报则视为无未保存数据。编辑时置 `true`、持久化完成后置 `false` |
| `onSaveRequested(cb)` | 收到 `save.requested` 通知时触发；回调里持久化数据并**返回 Promise**，settle 后壳才继续 |

```js
// 1) 脏标记：编辑置位，落盘清除
editor.on('change', () => { dirty = true; enest.setDirty(true) })
async function persist() {
  await enest.storage.commit([{ op: 'set', key: 'draft', value: editor.value }])
  dirty = false
  await enest.setDirty(false)
}

// 2) 响应壳的一键保存（返回 Promise → 壳等待完成）
enest.onSaveRequested(async ({ reason, deadlineMs }) => {
  if (!dirty) return            // 幂等：无脏数据直接返回
  await persist()               // 建议在 deadlineMs（默认 5000ms）内完成
})
```

要点：

- **保存必须幂等**：`save.requested`、`beforeClose`、休眠 `beforeSuspend` 都可能触发保存，同一数据可能被写多次。
- 回调返回的 Promise 全部 settle（或超时 `deadlineMs`）后壳继续流程；任一 reject 视为该插件保存未确认，壳仍会继续（有 toast 提示），`beforeClose` 是最后兜底。
- 休眠中的插件无活动渲染进程，不参与脏检测与保存广播；插件须在 `beforeSuspend` 中确认自己的持久检查点，不能把宿主内存 session 快照当作磁盘提交。

### 扩展约定

- topic 命名 `<域>.<节点>`（如 `update.downloaded`）；新 topic 只会追加，不会改语义。
- 新增关键节点 = 在 `@shared/types/notice` 的 `ShellNoticeDataMap` 加条目 + 本表加行；插件侧遇到未知 topic 忽略即可，无需适配。

---

## runtime — 活动租约

用于确有在途工作的短期活动保护，避免该实例被闲时休眠或 LRU 回收；不是常驻能力，也不是数据持久化回执。

| 方法 | 参数与返回 |
|---|---|
| `runtime.acquireActivity(reason?)` | 可省略 `reason`；提供时必须为字符串且 `length <= 160`。返回 `Promise<string>`，值为当前运行代次的不透明 token |
| `runtime.releaseActivity(token)` | 释放当前代次自己的 token，返回 `Promise<void>`；不存在、重复或其它代次的 token 不产生作用 |

每个运行实例最多128份、全局最多4096份**通过本 API 申请的显式租约**。超额、实例关闭或代次过期时申请 reject；这些限额不表示其它原生资源可以无限创建，它们仍各有预算。应在 `finally` 释放，而不是用永久租约替代真正的后台能力。

```ts
const token = await enest.runtime.acquireActivity('生成预览')
try {
  await generatePreview()
} finally {
  await enest.runtime.releaseActivity(token)
}
```

租约不阻止用户关闭、停用、卸载、崩溃回收或应用退出。宿主销毁原代次时自动回收租约；重建实例不能释放旧代次或其它插件的租约。关闭后的旧页面仍受 IPC 生命周期门禁约束，不能凭 token 恢复实例。详细生命周期见[生命周期与资源责任](lifecycle.md)。

---

## 生命周期

完整状态机见 [生命周期](lifecycle.md)。

### `onEnter(cb)`

进入插件：**首次交互打开完成后** + **再次激活** + **休眠唤醒或用户显式重试崩溃页面的重建完成后**。与 `onOut` 配合 pause / resume；插件可能被销毁重建，初始化逻辑要可重入。MCP 隐藏冷启动不发送前台进入事件，因此通用处理器注册不能依赖本回调。

| | |
|--|--|
| **参数** | `cb: (event: { tabId: string; code?: string; type?: 'text' \| 'regex' \| 'over' \| 'img' \| 'files'; payload?: unknown; input?: QuickEnterInput; mode: 'quick' \| 'shell' }) => void` |
| **返回** | `() => void` — 取消订阅 |

```js
enest.onEnter(({ tabId, code, type, payload, input, mode }) => {
  console.log('进入', tabId, code, payload, mode)
  // Quick 粘贴上下文：文本 / 图片 dataUrl / 宿主签发的只读文件句柄
  const text = input?.text ?? (typeof payload === 'string' ? payload : '')
  for (const image of input?.images ?? []) loadFromDataUrl(image.dataUrl)
  for (const file of input?.files ?? []) readViaHandle(file.handleId)
})
```

`code` / `payload` 来自宿主重新核验后的进入载荷，对应 `features[].code`；普通文本/regex/over 入口传当前输入文本，持久目录条目与实时 provider 传来源私有引用 payload。`input` 为本次启动的文本、查询来源与附件上下文（有界）；主窗与 Quick 的已确认启动都可携带，图片/文件句柄仍绑定当前插件实例。`mode` 为本次进入的布局（quick / shell），与 `getLaunchMode()` 一致，但不代表当前原生容器。command 功能不是先 `onEnter` 再假装执行，见 launch 契约。完整交互见[多布局工具接口 — 输入上下文](dual-mode-tools.md#输入上下文)；重复激活不重放旧 `payload`/`input`。实际拥有 Quick 输入资格期间可用 `enest.quickInput.readContext()` 重取本次上下文。

文本功能可声明 `features[].input: { type: 'text', trigger: 'prefix' }`。默认主题识别“精确功能别名 + 空白 + 非空正文”，宿主重新核验后将正文放入 `input.text`，原始查询和命中的别名放入 `input.query.raw/trigger`；同次启动的字符串 `payload` 也使用正文，兼容旧文本插件。例：`fy Hello world` 交付 `payload: 'Hello world'`、`input: { text: 'Hello world', query: { raw: 'fy Hello world', trigger: 'fy' } }`。未命中前缀不剥离输入；`trigger: 'none'` 明确保留全文。未声明 input 但同一功能有不含 exclude 的 `over` 时兼容前缀输入；普通名称或仅 regex/media 功能不会隐式启用。正文/原查询最多 4096 个 UTF-16 码元，持久索引与实时 provider 的私有 payload 不被改写。完整声明与排序见[主题包规范 — 文本触发词与启动参数](themes.md#文本触发词与启动参数)。

### `onOut(cb)`

退到后台（其它 Tab 成为 active）。**不销毁** View，状态保留。

| | |
|--|--|
| **参数** | `cb: (event: { isKill: false }) => void` |
| **返回** | `() => void` |

```js
enest.onOut(() => {
  pauseHeavyWork()
})
```

### `onBeforeClose(cb)`

即将销毁：Tab 关闭 / 卸载插件 / 应用退出。可在此 flush 草稿。

| | |
|--|--|
| **参数** | `cb: (event: { reason: 'tab-close' \| 'update' \| 'uninstall' \| 'app-quit' }) => void \| Promise<unknown>` |
| **返回** | `() => void` |

- 回调返回 **Promise** 时，preload 会等它 settle 后再回 ack（关闭流程随之等待）；reject 回报保存未确认，不伪造成功。
- 纯同步回调 / 无监听器时，preload 通过 microtask 确认，不使用固定 50ms 延迟；必要写入必须返回并等待 Promise。
- 主进程最多等待约 1500ms 超时兜底；超长异步操作请自行拆分。

```js
enest.onBeforeClose(async ({ reason }) => {
  // 返回 Promise：壳子会等这里完成后再销毁
  await flushDraftToStorage()
})
```

### `onDestroy(cb)`

关闭已开始（best-effort）。清理逻辑请放在 `onBeforeClose`。

| | |
|--|--|
| **参数** | `cb: () => void` |
| **返回** | `() => void` |

---

## 布局模式（launch mode）

宿主布局只有 `quick`（紧凑工具）和 `shell`（完整工作台）。独立窗口是挂载位置，不是布局。`getLaunchMode()` 读取当前布局，`onModeChange()` 只在布局改变时触发。

Quick、快捷键和 Workspace 通过统一启动器解析目标：未适配请求的布局才回退到 `views.default`。普通 Quick 再次打开已独立的窗口时原地聚焦；显式目标可以移动原实例，不重新建立业务状态。

宿主普通打开（`ShellOpenPlugin`）保留旧插件兼容路径：未采用 activation 的页面仍请求 shell 并保留主窗位置，即使布局回退 quick。采用 activation 的新入口先经 command/prepareView ACK，再按功能目标与布局呈现；只有没有功能级 activation 且实例已在独立窗时，沿用原地聚焦，不重复引导已存在的业务 UI。

用户固定到主窗或拖入 Quick 时，保留指定位置，再选择已适配或默认布局。独立窗口沿用原布局。

原生窗口归宿主管理。插件只能通过受限入口请求启动、移动自己的视图，不操纵父窗口，也不读取完整宿主设置。

### `getLaunchMode()`

| | |
|--|--|
| **返回** | `'quick' \| 'shell'` — 当前布局模式 |
| **同步** | 是，不走 IPC（URL 初始值 + 事件实时更新） |

```js
const mode = enest.getLaunchMode()
if (mode === 'quick') renderCompact()
else renderFull()
```

URL query 中的 `?mode=quick|shell`（与 `?pid` / `?code` 并列）只是**初始值**，首个脚本可同步读取；容器迁移后 URL 不再代表当前值，运行时一律以 `getLaunchMode()` / `onModeChange` 为准。

### `onModeChange(cb)`

订阅布局模式变更。容器迁移不重载页面；只有最终布局值变化才推送。尺寸变化另用 `ResizeObserver`。

| | |
|--|--|
| **参数** | `cb: (mode: 'quick' \| 'shell') => void` |
| **返回** | `() => void` — 取消订阅 |

```js
const off = enest.onModeChange((mode) => {
  document.documentElement.dataset.mode = mode
})
```

等价通用写法（`plugin:event` 通道推送）：

```js
enest.on('mode-change', ({ mode }) => applyMode(mode))
```

| 事件 | 数据 |
|------|------|
| `mode-change` | `{ mode: 'quick' \| 'shell' }` |

---

## 身份工具

### `getPluginId()`

| | |
|--|--|
| **返回** | `string` — 当前插件 id（与 URL query `pid` 一致） |
| **同步** | 是，不走 IPC |

```js
const id = enest.getPluginId()
```

### `getEnterCode()`

| | |
|--|--|
| **返回** | `string \| undefined` — URL query 中的 `code` |
| **同步** | 是 |

```js
const code = enest.getEnterCode()
```

?> 完整进入载荷（含 `payload`）请以 `onEnter` 回调为准；`getEnterCode` 适合在首屏脚本 **同步** 分支时使用。

---

## TypeScript

完整 `window.enest` 接口声明见 [TypeScript 类型](api-types.md)（由 `scripts/generate-api-types.mjs` 自动生成，勿手改）。推荐安装 **`@enest/plugin-sdk`** 包（位于插件仓库 `packages/plugin-sdk`，声明与 preload 同源生成），或将生成的 d.ts 拷入插件工程：

```text
eNest_plugin/packages/plugin-sdk/index.d.ts   ← 自动生成，与 preload 严格一致
```

推荐插件内的安全用法：

```ts
const api = (window as { enest?: EnestPluginApi }).enest
if (!api) {
  // 本地浏览器直开 / 未挂载壳子
  console.warn('eNest API 不可用')
}
```

---

## 安全模型要点

1. **无 Node**：插件页不能 `require('electron')`，不能访问任意文件系统。
2. **亲手操作限制**：会弹系统窗口、抢焦点的操作只在用户亲手点击时执行，后台运行与 MCP 调用返回 `interaction-required`；其余能力（截图、剪贴板、联网、通知、存储、设置、热键等）在任何运行方式下都可用。操作系统层的权限由宿主统一处理，见 [系统能力与系统权限](permissions.md)。
3. **身份绑定**：调用仅接受壳子管理的插件页面；伪造 `pluginId` 返回 `plugin id mismatch`。
4. **协议隔离**：`enest://plugin/{id}/...` 只映射该插件根目录，路径穿越会被拒。
5. **partition 隔离**：每个插件独立 `persist:plugin-{id}`，cookie / localStorage 互不可见。

→ 系统权限与亲手操作说明见 [系统能力与系统权限](permissions.md)
→ 错误字符串见 [错误码](errors.md)


## 文件句柄与 WebSocket 新接口

`localFiles.pick({ kind?, multiple?, access? })` 返回 `LocalFileHandle[]`；`localFiles.pickSave({ defaultName? })` 返回句柄或 `null`。文件选择与保存需要亲手点击；读取已选文件、列出授权目录和导出已授权内容不需要。仍由原生选择器请用户选定目标，路径字符串不当作授权。句柄包含 `id/name/kind/size/displayPath`，只在签发插件的当前实例中有效。需要跨重启访问同一个目录时走 `grantDirectory`（见下），不要自己保存句柄 `id`。具体能力与持久化策略见 [系统文件](permissions.md#系统文件句柄不是路径)。

`localFiles.confirmPaths(paths)` 用于历史记录等**未经用户选择**的路径：与拖入一样，每次对 1–20 个绝对路径进行原生确认。允许返回当代只读句柄，取消返回 `[]`。`storage.files.import(handleId)` 只读该句柄，从已打开的普通文件分片复制并计算 SHA-256，返回 `{id,name,size,hash}`；单文件最多 1 GiB，计入私有输出 4 GiB/4096 项配额，不覆盖或淘汰旧文件。源在读取期间更换、空间不足或实例失效会拒绝；已提交但回执不确定时遵循 `files.stream.finish` 的恢复语义。`localFiles.release(handleIds)` 一次释放本实例至多 100 个不再使用的句柄，成功无返回值，不删除文件。

`localFiles.imageInbox(action)` 管理本机的单目录新图片授权，返回 `{name,active}`（仅目录名，未选择为 `null`）。`choose` 只能从交互中的可见插件打开系统选择器，明确同意重启后持续访问，取消保持原授权；`start` 按已记住的授权启动、**不扫描导入旧文件**；`stop` 停止监听并丢弃未消费事件但保留授权；`revoke` 需要交互并撤销授权；`status` 只读。只有新增的直接子图片文件可消费，不跟随链接、子目录或替换后的目录。不接收插件给定的目录路径。`localFiles.inbox` 事件含 `{token,name}` 或 `{error}`；`localFiles.takeInboxImage(token)` 将一张图片导入私有输出，返回同上，令牌只能消费一次、120 秒过期、最多积压 64 个。目录过大、原生监听异常或目录身份变化会拒绝或报告停止；需要重新选择时不要静默改用同名目录。监听绑定实例生命周期，清数据和卸载一并移除本机授权。

`pickSave` 的文件名和扩展名由调用插件决定；省略或传入空 `defaultName` 时使用原生对话框默认行为，宿主不预设数据库等业务文件类型。非空建议名最多 255 字符、不含 NUL，宿主只取 basename，不允许借建议名指定初始目录。

`localFiles.onInbox(callback)` 是 `localFiles.inbox` 的类型化订阅，返回取消订阅函数；单独订阅不会读取或启动监听。宿主拒绝以硬链接或伪装图片扩展名消费目录外的数据。

`localFiles.read({ handleId, encoding: 'text' | 'dataUrl', maxBytes? })` 直接读取用户已选定并授予句柄的文件，返回 UTF-8 文本字符串或带 MIME 的 data URL 字符串。文本默认 2 MiB、data URL 默认 16 MiB，调用方可设置 `maxBytes`，最大 32 MiB；每插件最多两次并发读取。只接受普通文件，不跟随符号链接；关闭或重载后原句柄失效。官方插件的文本导入、图片预览通过此接口读取，不持久化系统路径或句柄。

`localFiles.open(handleId)` 只接受当前实例的普通文件或目录句柄，**需亲手操作**，后台与 MCP 调用返回 `interaction-required`。打开前按 `lstat` 拒绝符号链接、按扩展名拒绝快捷方式与脚本/可执行文件，并检查常见可执行文件头；目录向外打开。成功以系统默认应用受理为准并返回 `true`；系统拒绝或未关联应用时抛出错误消息。宿主不额外弹确认框，用户点击本身就是手势。

`localFiles.trash(handleId)` 将可写句柄指向的普通文件或目录移入系统回收站/废纸篓，**需亲手操作**，不需要再追加原生确认框。只接受 `access: 'write'` 的句柄；拒绝文件系统根目录、主目录及其祖先。成功后吊销指向该路径及子树的当前插件句柄，并停止对应目录监听（收到 `closed` / `changed` 事件）；不保证可恢复。后台与 MCP 调用返回 `interaction-required`；系统回收站不可用或移动失败时抛出错误，此时原文件与句柄仍保留。

`localFiles.watch({ handleId, relativePath?, recursive? })` 监听已授权目录（可用 `relativePath` 缩进其子目录，必须仍位于句柄授权根内）的变化，非交互、后台同样可用。目录不能是符号链接。不加 `recursive` 时只看**直接子项**，每实例最多 8 个监听，单目录初始项与事件去重上限 16,384，待处理路径最多 256，事件按 300ms 去抖；`recursive: true` 时连同所有子目录一起监听（最多 16 层），递归监听每实例最多 4 个、目录树初始项上限 50,000、待处理路径最多 1,024、事件按 500ms 去抖。成功返回 `{ watchId }`；`localFiles.onWatch(cb)` 收到 `changed` / `created` / `removed`（带相对被监听目录的 `relativePath`：非递归是单个路径段，递归是以 `/` 分隔的多段路径）或 `overflow`（短时间内变化过多，1 秒内合并一次）；`closed` 带 `reason: 'released' | 'changed' | 'closed'`，表示句柄释放、目录身份/监听失效或实例/插件关闭，之后监听自动移除。符号链接与文件内容级 diff 不报告；达到事件预算、原生监听报错或目录被替换时以 `closed` 收尾，不保证不丢事件。`unwatch(watchId)` 立即释放并返回是否命中；监听随句柄释放和实例生命周期回收，不能跨重载复用，引用句柄或目录路径也不能替代授权。

`localFiles.grantDirectory({ path?, access?, purpose? })` 让用户在原生目录选择框里确认一个目录，授权跨实例、跨重启长期有效。需亲手点击，后台调用返回 `interaction-required`。`path`（绝对路径，最长 32 KiB）只用来让选择框预定位，不构成授权，最终以用户选中的为准；`access` 默认 `read`，`write` 会在选择框标题里明示；`purpose`（最长 200 字）用来说明用途，显示在警告框里。用户选中文件系统根目录、Windows 任一磁盘的根目录、系统盘或用户主目录时，宿主先弹警告说明范围过大，用户再点「仍然授权」才生效。成功返回 `{ path, writable, active }`；用户取消抛 `operation cancelled`。省略 `key` 时使用默认目录，再次授权替换默认目录。授权记录存在宿主的插件私有目录，清空插件数据或卸载时一起删除；目录被删除或换成别的目录后授权自动失效。

`localFiles.trashChildren(entries)` 供有本机后端的插件从可写目录整理子项。仅可见页面亲手触发，后台返回 `interaction-required`。一次 1～500 项，每项 `{ handleId, relativePath, identity }`，相对路径最多 32768 个字符，拒绝空段、父目录段、链接和授权目录本身。`identity` 由本机后端用 `lstat(path, { bigint: true })` 取得的 `dev、ino、birthtimeNs、size、mtimeNs` 依次用英文冒号连接。系统回收站不可用、身份改变、权限失效的项保留，成功项返回从 0 开始的输入下标并吊销对应句柄。无额外确认，插件应在批量操作前让用户确认。

`localFiles.grantDirectory({ key, ...options })` 可在默认目录之外持续授权最多 32 个命名目录，`key` 为 1～48 位英文字母、数字、短横线或下划线。相同名称替换该项，重复路径会拒绝。`localFiles.directoryGrants()` 可在后台查询命名目录，返回 `{ key, path, writable, active }[]`，对重新接入的目录复核身份。活动目录用 `directory-grant:<key>` 作为句柄引用。`localFiles.revokeDirectory(key)` 仅撤销该项，省略名称只撤销默认目录。授权与撤销均需要亲手操作，实例重启时重新签发，清空数据或卸载时一起清理。

`localFiles.directoryGrant()` 返回当前状态 `{ path, writable, active }`，非交互、后台同样可用。`active` 为 `true` 时，在 `list` / `read` / `watch` 里用固定标记 `'directory-grant'` 代替 `handleId` 就能访问这个目录，真实句柄 `id` 不出宿主。`localFiles.revokeDirectory()` 撤销授权并删除记录，需亲手点击。

数据库插件自己的文件选择适配器组合通用 `files.pick/save`（后端控制）或 `localFiles.pick/pickSave`（页面），不再存在宿主 `db.pickSqliteFile` / `db.pickImportFile`。句柄用途与代次规则不变，不要保存句柄跨重启复用。

`net.websocket` 走宿主代理，可以直连：

```js
const { socketId } = await enest.net.websocket.connect({ url: 'wss://example.com/events' })
const offMessage = enest.net.websocket.onMessage(event => {
  if (event.socketId === socketId) console.log(event.data, event.binary)
})
await enest.net.websocket.send(socketId, 'hello')
// 二进制发送时 data 为 base64，第三个参数 binary=true。
await enest.net.websocket.close(socketId)
offMessage()
```

生产页面的原生 fetch / WebSocket 不用于任意外联。`net.socket.serveWs` 是宿主签发、绑定当前运行代次的精确连接桥，仅用于已有二进制协议适配，不能构造 URL 访问其它本机服务。

存储排队写入、HTTP 分片、SSE、socket 帧和发送队列都有字节预算；超限 reject，调用方应显示错误并允许缩小数据或重试，不应无界积累缓冲。完整返回类型以 [生成的 API 类型](api-types.md) 为准。

HTTP 同时最多 8 个在途请求；流式响应（含 SSE）单次最多 32 MiB。SSE 单行最多 2 MiB、最多 65,536 个事件；读取达到预算或运行实例失效时，宿主取消上游请求并返回明确错误。

## 固定程序与呼出 Quick

插件可以在可见页面的真实点击中调用 `enest.launcher.pickTarget()`。宿主原生菜单列出系统应用和已启用插件；只将选中项的 `{ id, title, kind, icon? }` 交给调用插件，而不是应用目录或路径。取消返回 `null`。每插件最多 64 个目标。

`activateTarget(id)` 只接受本插件通过选择器取得的 ID；`showQuick()` 呼出宿主检索窗口，不复制搜索界面。`showWorkspace()` 回到当前插件已有的窗口或标签页，不创建新实例。`forgetTarget(id)` 取消固定。需要在切换标签后使用启动栏时，在可见页面的真实点击中调用 `authorizeSession()`，由用户在原生对话框确认。此后可回到工作区、呼出 Quick，或启动、移除已选目标；添加新目标仍须在可见页面点击并通过选择器。会话不会扩大文件、系统、MCP 或目标插件的能力。停止功能时调用 `endSession()`；实例关闭或文档换代后会话失效。`pickTarget`、`authorizeSession`、`showQuick`、`showWorkspace` 都会弹窗或切换前台，后台与 MCP 调用返回 `interaction-required`。
