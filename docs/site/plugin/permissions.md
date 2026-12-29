# 系统能力与系统权限

插件调用宿主能力不需要声明，也不需要授权。宿主在每次调用时校验身份、归属、参数和配额，但没有「允许这个插件使用以下能力」这类询问框，插件清单里也没有权限字段。唯一的限制是：**会弹出系统窗口、抢走用户焦点的操作，只认用户亲手的点击**。

能力本身照常可用。截图、录屏、剪贴板读写、联网、通知、私有存储、设置、全局热键、贡献点和密钥库，在后台运行和 MCP 工具调用里同样能调；文件、保存框、外部浏览器、结束进程这类会打断用户的操作，必须由可见页面上的真实点击发起（结束进程会弹一次原生确认框，插件的 `confirmed` 参数不能代替）。

系统层的授权（操作系统那层的隐私设置）是另一件事，由宿主统一处理，插件不需要自己判断。见下面的「系统权限」。

## 亲手操作与后台调用

| 操作 | 亲手点击时 | 后台运行或 MCP 调用 |
| --- | --- | --- |
| 文件选择框、保存框 | 可用 | 拒绝，返回 `interaction-required` |
| 拖入文件确认（1–20 个路径） | 可用 | 拒绝 |
| 用系统默认应用打开授权文件/目录（`localFiles.open`） | 可用 | 拒绝，返回 `interaction-required` |
| 把授权文件/目录移入回收站（`localFiles.trash`、`localFiles.trashChildren`） | 可用（只认可写句柄，不再弹二次确认框） | 拒绝，返回 `interaction-required` |
| 图片目录持续授权（选择、撤销） | 可用 | 拒绝 |
| 目录持续授权（`localFiles.grantDirectory`、`revokeDirectory`） | 可用；授权根目录或系统盘时先弹警告再确认 | 拒绝；查询状态（`directoryGrant`、`directoryGrants`）同样可用 |
| 打开外部浏览器（`shell.openExternal`） | 可用 | 拒绝 |
| 应用内网页登录窗口 | 可用 | 拒绝 |
| 回贴到其他程序（`clipboard.paste`） | 可用 | 拒绝 |
| 窗口置顶与悬浮窗 | 可用 | 拒绝；显式 `alwaysOnTop: false` 的普通放置不受限 |
| 辅助窗口打开（含普通窗口） | 可用 | 拒绝；仅常驻插件恢复非捕获窗口、或用户从组件选区授权时例外 |
| 呼出 Quick 小窗、启动栏、固定程序 | 可用 | 拒绝 |
| 聚焦插件窗口、收起 Quick 小窗、退出悬浮窗 | 可用 | 拒绝 |
| 打开宿主设置、把插件移回主窗 | 可用 | 拒绝 |
| 截图、屏幕几何、剪贴板读写、联网、通知 | 可用 | 同样可用 |
| 结束进程（带原生确认框） | 可用 | 拒绝 |
| 端口与 CPU 查询 | 可用 | 同样可用 |
| 私有存储、图片资源、私有大文件读取 | 可用 | 同样可用 |
| 监听已授权文件或目录（`localFiles.watch/unwatch`，目录可递归） | 可用 | 同样可用 |
| 把私有输出导出到本机（`storage.files.export`） | 可用 | 拒绝 |
| 在系统文件管理器中定位私有输出（`storage.files.reveal`） | 可用 | 拒绝 |
| 设置、密钥库 | 可用 | 同样可用 |
| 全局热键、贡献点、后台步骤计划 | 可用 | 同样可用 |

「后台运行」包括沙箱后台页、索引回填、常驻服务发起的页面调用，以及 MCP 工具调用。这些场景里没有用户手势，宿主拒绝弹窗类操作并给出 `interaction-required`，不会替用户点掉对话框。

亲手操作默认只在当次有效。一次点击授权的是这一次选择或这一个窗口，不会变成可复用的长期能力；页面重载、实例回收、应用重启后都要重新由用户点击。

例外是两个「持续授权」，它们由一次亲手点击发起，重启后仍然有效：图片目录（`localFiles.imageInbox`）和目录持续授权（`localFiles.grantDirectory`）。持续授权不是路径字符串，而是宿主记录的用户选中的目录加上它的身份（设备号、inode、创建时间），目录被删除或换成别的目录就自动失效。插件随时可以用 `localFiles.directoryGrant()` 查询是否仍然有效。

## 系统权限

操作系统的授权由 macOS 或 Windows 直接管理，eNest 不能代替用户点「允许」。宿主负责查询状态，在缺权限时解释原因，并告诉用户如何授权。

支持五类权限：

| 类型 `kind` | 用途 | 缺了会怎样 |
| --- | --- | --- |
| `screen` | 屏幕录制 | 截图、录屏、屏幕取色得到空白画面 |
| `accessibility` | 辅助功能 | 把内容回贴到其他程序失败 |
| `microphone` | 麦克风 | 录音和语音功能取不到声音 |
| `camera` | 摄像头 | 拍照和视频功能取不到画面 |
| `notification` | 通知 | 系统通知不显示，应用内提示仍然正常 |

各平台情况不同，查不到状态的平台一律按已授权放行，不因为查不到就拦住用户：

| 类型 `kind` | macOS | Windows | Linux |
| --- | --- | --- | --- |
| `screen` | 需要授权，可查状态 | 不需要，恒为 `granted` | 只有 Wayland 捕获时由系统弹选择器，其余视为不需要 |
| `accessibility` | 需要（剪贴板回贴用），可查状态 | 不需要，返回 `not-applicable` | 不需要，返回 `not-applicable` |
| `microphone` | 可查状态 | 可查状态 | 没有查询接口，返回 `unknown`（按放行处理） |
| `camera` | 可查状态 | 可查状态 | 没有查询接口，返回 `unknown`（按放行处理） |
| `notification` | 没有可靠查询接口 | 没有可靠查询接口 | 没有可靠查询接口 |

各平台设置页名称不同，宿主说明框与跳转会按当前系统给出对应位置：macOS 在「系统设置 → 隐私与安全性」；Windows 在「Windows 设置 → 隐私和安全性」（通知在「Windows 设置 → 系统 → 通知」）；通知的 macOS 位置是「系统设置 → 通知 → eNest」。macOS 新版系统对面板的命名不同，包括「屏幕录制」「屏幕与系统音频录制」「录屏与系统录音」，以及 macOS 27 起辅助功能显示为「设备控制和数据访问」，以系统实际界面为准。

### 查询与请求

```js
// 只查状态，不弹任何窗口。
const { kind, status, reason } = await enest.permission.status('screen')
if (status !== 'granted' && status !== 'not-applicable') {
  showNotice(reason) // 面向用户的一句说明：缺什么、去哪开
}

// 查状态，缺权限时由宿主弹说明框。
const result = await enest.permission.request('screen')
```

`status` 取值：

| 取值 | 含义 |
| --- | --- |
| `granted` | 已授权 |
| `not-determined` | 还没问过；首次实际使用时系统会弹授权窗 |
| `denied` | 用户已在系统设置里拒绝 |
| `restricted` | 被设备管理策略锁定，用户自己改不了 |
| `unknown` | 本平台查不到状态，按放行处理 |
| `not-applicable` | 本平台或本场景不需要 |

`status(kind)` 返回 `{ kind, status, reason? }`。`reason` 只在受阻时给出，是一句可以直接展示的中文说明；放行时省略。

`request(kind)` 每次都查询系统状态。已授权时可以立即继续操作。首次请求麦克风、摄像头或辅助功能时，宿主调用系统授权窗口。屏幕录制需要用户在宿主说明框中点「继续」。用户拒绝系统询问后，插件可以直接显示返回的 `reason`。macOS 和 Windows 的通知设置由用户点击「打开系统设置」后进入。Linux 缺少统一的通知面板地址。通知状态均返回 `unknown`。

多数插件不需要主动调用这两个接口。截图、录屏、回贴等宿主接口已接入系统权限流程。

## 权限不足时的表现

宿主说明框写明哪个插件、要做什么、缺哪一项系统权限。首次截图或录屏时，点「继续」才触发一次系统授权，点「暂不」会取消本次采集。已经拒绝过授权时，说明框会标出设置位置，用户可以点「打开系统设置」。宿主对同一项权限每个进程最多主动触发一次系统询问；之后即使授权仍未打开，也只会打开系统设置并显示引导，不会反复弹出系统询问窗。在 macOS 上主动请求屏幕录制权限时，宿主会先触发一次系统采集询问，让 eNest 出现在权限列表中；如果系统设置列表里仍没有 eNest，打开「屏幕录制 / 屏幕与系统音频录制 / 录屏与系统录音」后系统设置窗口下方会出现可拖动的 eNest 授权卡片并跟随窗口显示，把卡片拖进列表，再打开开关即可。辅助功能状态直接查询 eNest.app 自身的系统授权，不再依赖会过期的标记文件；首次请求仍由系统弹出一次授权提示。

截图、录屏和屏幕取色一旦跳到系统设置，当前采集就会结束。请在授权后回到目标画面重新操作，避免误拍设置页。其他需要等待授权的操作会在短时间内查询授权状态，授权完成后继续，超时则提示重试。

正在询问某项权限时，其他请求会收到当前状态和授权路径。如果权限仍然缺失，宿主在本次询问结束后的一分钟内只返回提示。这条规则同时适用于插件主动调用 `permission.request` 和宿主操作前的检查。用户可以直接去设置中授权，再次操作时会重新检查。受设备策略限制时，提示用户联系管理员。

后台运行与 MCP 调用不会弹任何说明框或系统窗口。状态为 `denied` 或 `restricted` 时返回 `permission-denied`，消息里带上同样的说明文字；首次使用且尚未询问过时返回 `interaction-required`，提示用户回到插件里亲手操作。

屏幕录制在 macOS 15 及更新版本上位于「隐私与安全性 → 屏幕与系统音频录制」，macOS 27 中文界面显示为「录屏与系统录音」；辅助功能在 macOS 27 中文界面显示为「设备控制和数据访问」。在部分系统版本上授权后要完全退出并重新打开 eNest 才真正生效；如果授权已打开但采集仍拿到空画面，宿主会明确提示重启 eNest。关闭录屏控制条会取消本次请求，授权后不会自动开始录制。

应用更新后，系统可能把 eNest 当成一个新应用，需要到系统设置的对应页面重新打开授权。这是代码签名策略导致的，不是插件的问题；说明框的正文里也有这条提醒。

## 系统文件：句柄，不是路径

```js
// 用户在选择器里选定目标即授权，默认只能读。
const [file] = await enest.localFiles.pick({ kind: 'file' })
if (file) {
  console.log(file.name, file.displayPath) // 仅展示
  const contents = await enest.localFiles.read({ handleId: file.id, encoding: 'text' })
  console.log(contents)
}

// 写文件由宿主请用户选择保存位置。
const destination = await enest.localFiles.pickSave({ defaultName: 'export.csv' })
```

`localFiles.pick/pickSave/read/list/reveal/prepareDrag/open/trash/trashChildren/watch/grantDirectory/directoryGrants/revokeDirectory`、`shell.saveFile/saveTextFile` 直接调用。文件选择器仍需用户选定目标；关闭或取消选择不会授予文件能力。`open`、`trash` 和 `grantDirectory` 需要可见页面上的真实点击，`trash` 只接受可写句柄、不再追加原生确认框，也不会把回收站里仍可恢复的文件当作已删除。

句柄绑定插件、真实路径、用途和当前运行代次。另一个插件、重载后的旧页面、关闭后的句柄均无效。不要持久化 `id`，恢复时让用户重新选择；通过 `grantDirectory` 做过持续授权的目录例外，重载后用固定标记 `directory-grant` 代替 `handleId` 即可继续访问。`displayPath`、字符串绝对路径或 DOM 文件输入的 `path` 不能替代能力。浏览器下载和静默直接文件系统访问不获放行；`fromDrop` 最多接收 20 个路径，宿主展示全部候选并由用户确认后才签发句柄，插件自报路径本身不授予任何能力。

- SSH 私钥：选择只读文件，将 `id` 作为 `privateKeyHandleId`。
- SFTP 上传：`localHandleId`；下载：选择 `{ kind:'directory', access:'write' }`，传 `localDirectoryHandleId`。
- SQLite 驱动：`fileHandleId`；内存数据库用 `database: ':memory:'`。打开读写库需可写句柄，不能用只读句柄升级。
- CSV：`fileHandleId` 或显式 `csvText`，不接受任意 `filePath`。
- `shell.saveFile/saveTextFile` 由用户在原生保存对话框中选定位置，每次只写所选目标。

官方 SQLite 驱动的 SQL 通道使用引擎 authorizer 拦截 ATTACH、文件相关 PRAGMA 和扩展等。它不会在驱动缺失时改用宿主的 SQLite。这是官方驱动自己的接口约束，不代表本机后端代码没有文件访问能力。导入或升级[驱动 ZIP](workbench-extensions.md) 仍需就该来源和摘要单独确认。

`localFiles.read` 直接读取用户已选定并授予句柄的普通文件，`encoding: 'text'` 默认上限为 2 MiB，`'dataUrl'` 默认 16 MiB；`maxBytes` 可调整但最多 32 MiB，同一插件最多两次并发读取。文本导入和图片预览都应使用此接口并显示超限/取消/失效句柄错误。官方插件的文件按钮通过宿主选择器与读取接口执行；Chromium 的普通文件输入是另一种由用户交互选择文件的机制，Electron 的权限回调不覆盖所有此类输入，不能把回调或页面补丁说成全面拦截。

`localFiles.open/trash` 只接受当前实例句柄。`open` 拒绝符号链接、快捷方式、脚本与可执行文件，交给系统默认应用。`trash` 拒绝根目录、主目录及其祖先，成功后吊销路径及子树上的句柄并停止相关监听。

`localFiles.watch` 只监听用户已授权的目标，每实例共 8 个监听。单个文件只报告该文件名，支持同名原子替换。插件凭文件句柄无法获知同目录其他文件的名称或变化。目录默认只报告直接子项名，`recursive: true` 连同子目录一起监听，返回以 `/` 分隔的相对路径。每实例最多 4 个递归监听，目录树不超过 5 万项。宿主跳过符号链接，事件过多时报告 `overflow`，目录被替换或系统监听失效时报告 `closed`。普通句柄和监听随实例关闭、重载或释放而失效。

长期目录授权有两个入口：`imageInbox` 的单目录图片授权（只推事件，不给句柄），和 `grantDirectory` 的目录持续授权（1 个默认目录和最多 32 个命名目录，独立撤销）（给句柄，可用 `list` / `read` / `watch` 访问）。`grantDirectory` 弹原生目录选择框，插件传的 `path` 只用来让选择框预定位，最终以用户选中的为准；选中文件系统根目录、Windows 任一磁盘的根目录、系统盘或用户主目录时，宿主先弹警告说明范围过大，用户再点一次「仍然授权」才落盘。授权记录存在宿主的插件私有目录，清空插件数据或卸载时一起删除。

## 页面隔离与网络

通用插件在开启 Chromium sandbox、`contextIsolation` 且禁用 Node 集成的 `WebContentsView` 中运行。preload 为自包含 CJS；每插件独立 session。生产代码使用外部 JS 文件，不执行内联脚本。资源协议仅服务入口和 `assets/`，静态源码调试额外服务 `src/` 和 `public/assets` 的固定映射。

浏览器原生的设备与隐私接口、下载、任意导航及直接外联默认拒绝。远程 HTTP 请求用 `enest.net.fetch`，WebSocket 用 `enest.net.websocket`。只有本插件明确配置的开发 origin（含同源 HMR）和宿主签发的实际连接桥可以直连。其它 localhost 端口和其它插件资源不获放行。

`net.loginOrigins` 声明网页登录窗口允许加载的站点，`net.allowInsecure` 允许明文 HTTP 请求。这两个是安全配置，不是权限开关：站点或协议不在声明范围内时，请求直接被拒绝，不会出现询问框。

**后端边界**：插件可以声明 `backend.entry` 运行独立 Node utility process。页面仍保持上述隔离，但 Node 后端具有完整本机执行能力，页面的文件与网络约束不构成它的操作系统沙箱。宿主仍提供受控的通用能力供插件主动使用：`files.open/read/close`、原子写入 `files.openWrite/write/commit/abort` 只操作当前实例授权句柄；`network.fetch/open/read/close` 复用宿主 Electron 网络栈、清单协议限制、代理、鉴权注入与配额，不接受跳过 TLS 校验。宿主验证包内入口和实例归属，在实例关闭时终止后端。

`protocolVersion: 1` 控制协议只提供当前实例的活动租约、已验证后代进程登记、回环子页面端点、代理解析和有界关闭，不提供任意宿主 IPC。资源绑定 `pluginId + generation + wcId`；子进程核验真实父子链与启动时间，端点限定显式 HTTP 回环端口，控制请求及活动/进程/端点数量均有预算。它们用于占用统计、正常空闲休眠协调和回收，不减少后端的完整本机信任。具体消息、参数和预算见[本机后端](backend.md)。

任何声明后端的插件都可携带私有 `runtime/` 附件。附件与 `backend/` 一样不由页面资源协议提供，且禁止符号链接及非普通文件。宿主不会因为附件存在而自动执行它；插件后端负责自己的运行时业务，仍受当前实例关闭回收流程管理。

## 数据归属

插件业务数据通过 `storage` API 保存到宿主管理的 `~/.eNest`（用户显式设置数据根时遵从该设置）。不要自行拼接用户目录。关 Tab 保留持久数据；卸载清理对应 partition、KV、设置与贡献。生命周期和预算见 [生命周期](lifecycle.md)。

密钥库（`vault.*`）、插件私有存储（`storage`）、设置（`settings`）都属于插件自己的数据，直接可用，不需要声明或授权。密钥只有不透明引用，页面没有明文读取接口。
