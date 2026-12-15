# 错误码

常见宿主错误通过以下路径呈现；本页不是全部内部错误字符串的穷举：

1. **API Promise reject** — `Error.message` 为下表字符串
2. **壳子事件** — `shell:event` 的 `plugin-error` 推送到开发者页 / Toast

字符串前缀可匹配。

---

## 运行时 API 错误（plugin:call）

以下错误来自插件 API 调用链（插件页 → 主进程归属与亲手操作检查）。

| 消息 / 错误码 | 触发 | 处理 |
|------|------|------|
| 错误码 `interaction-required` | 调用了会弹系统窗口、抢焦点的操作，但当前是后台运行或 MCP 工具调用，没有用户手势 | 把该操作挪到可见页面的真实点击里执行；后台流程不能代替用户点掉对话框。消息里会写明是哪个方法 |
| 错误码 `permission-denied` | 宿主或系统拒绝了操作。消息正文写明缺少哪项系统权限、去哪里打开、缺了会影响什么 | 按消息引导用户到系统设置授权；屏幕录制在部分 macOS 版本上需要完全退出并重新启动 eNest 后才生效 |
| `unknown method: <method>` | 调用了不存在的 method，或主进程映射表未收录 | 核对 [API 参考](api.md) 方法名；升级壳子 |
| `unauthorized sender` | 发起调用的页面不属于壳子管理的插件 | 正常插件不会出现；检查是否在非插件环境误用 API |
| `plugin id mismatch` | `request.pluginId` 与发送者实际插件 id 不一致 | 不要手动构造 IPC；使用 `window.enest`（`zapi` 为 deprecated 别名） |
| `manifest not found` | 发送者在 Host 中无对应 manifest | 重新打开插件；开发者控制台重新加载 |
| `notification rate limit: 10 per 10 seconds` | 短时间内提交过多壳通知 | 合并提示，避免轮询或批处理逐项发 toast |
| `invalid settings section` | `settings.register` 缺 `id` 或 `title` | 补齐 section 字段 |
| `unsupported settings schema version` | 注册版本既非省略，也非字符串 `'1'` | 不要传数字 `1` 或猜测新版本 |
| `unknown settings key: <key>` | `settings.set` 写入未注册或 `page` 项 | 写入键须来自当前插件可写声明；`get` 对未保存且无默认值的合法键返回 `undefined` |
| `storage quota exceeded` | 每插件超过 1000 键，或单值超过 512KB | 拆分存储 / 精简数据；超大二进制不要放 storage |
| `only http(s)/mailto/tel urls allowed` | `shell.openExternal` 传入非 http(s)/mailto/tel URL | 只允许 `http://` / `https://` / `mailto:` / `tel:`；`file://` 等会被拒 |
| `web.login: url origin is not declared in net.loginOrigins (<origin>)` / `web.login: successUrlPrefix origin is not declared in net.loginOrigins` | `shell.login` 的起始地址或成功前缀不在声明的站点内 | 在 manifest 的 `net.loginOrigins` 里加入该站点的 https origin；登录过程中跳到未声明的站点同样会被拦下并按取消处理 |
| `web.login: successUrlPrefix must be an https URL with a path` | 成功前缀不是 https 地址，或只给到域名没有路径 | 给出含路径的前缀，如 `https://cloud.example/web/main` |
| `web.login: too many login windows` | 同一插件同时打开了多于 2 个登录窗口 | 等已有窗口关闭后再开 |
| `net.fetch timeout` | `net.fetch` 超时（默认 15s，上限 120s），或在途请求被终止 | 核对生命周期及目标可达性，不盲目重放有副作用的请求 |
| `plugin call failed` | preload 侧兜底：IPC 返回 `{ ok: false }` 但无 error 字符串 | 查看 DevTools 与主进程日志 |
| `…的本机后端尚未构建：缺少 …` | 开发态声明了 `backend`，但产物目录没有后端入口（首次构建失败或产物被清理） | 按消息中的源码目录运行构建命令后重载；首次打开或重载时宿主会先自动构建一次 |
| `Background requires matching built output` | 开发态声明了 `background`，但产物目录缺少匹配的后台页面 | 运行构建命令并确认 `background.entry` 已进入产物；重载插件 |
| `service setting must be a boolean` | `settings.set` 写清单 `backend.service.setting` 声明的开关键时传了非布尔值 | 开关键直接决定宿主是否拉起常驻进程，只接受 `true` / `false` |
| `Unsupported service host capability` | 常驻服务进程调用了要求页面实例的宿主控制（文件句柄、选择器、确认框、活动租约等） | 服务模式只开放 `storage.get/set`、`secret.resolve`、`endpoint.allow/revoke`、`log.write`、`network.resolveProxy`、`network.fetch/open/read/close`；需要文件句柄、选择器或确认框的操作交给页面实例后端 |
| `Service endpoint must be an explicit loopback HTTP port owned by this service` | 服务进程登记端点时 `pid` 不是自己的进程、地址不是纯 http origin、超出 `loopbackOnly`，或登记数超过 32 | 用 `process.pid` 与 `http://127.0.0.1:<端口>` 形式的地址登记；需要非回环监听须在清单里声明 `loopbackOnly: false` |

### net.fetch 系列约束

| 消息 | 触发 |
|------|------|
| `only https urls allowed` / `only http(s) urls allowed` | URL 或重定向不符合当前 manifest 的协议限制；明文 HTTP 需声明 `net.allowInsecure` |
| `only GET/POST/PUT/PATCH/DELETE/HEAD allowed` | 使用了不支持的请求方法 |
| `response body too large` | 非流式响应超 2 MiB，或流式响应的声明大小超 32 MiB；实际流式失败也可能通过 `net.chunk` 终态 error 交付 |
| `net.fetch timeout` | 默认 15s，`timeoutMs` 范围 1s–120s；已有流式响应后的失败观察 chunk 终态 |
| `redirect without location` | 重定向响应（3xx）缺少 `Location` 头，无法继续跟随 |
| `too many redirects` | 连续重定向超过 5 跳 |
| `network request limit (8) reached` | 当前实例/集成后端同时活动请求（含打开的流）达到 8 个 |
| `Invalid backend network …` / `Invalid backend write …` | 后端控制参数形状、长度或预算不合法 |
| `Invalid or closed backend network stream token` | `network.read` 使用了已关闭、未知或属于其它后端的流令牌 |
| `network stream read timeout` | 后端流式读取在 `timeoutMs` 内没有收到下一块数据 |
| `Backend write exceeds size limit` / `Backend write sequence mismatch` | 后端原子写入累计超过 `maxBytes` 或 `sequence` 不连续；该写入只能 `abort` 后重开 |
| `Backend write was committed but its durability is uncertain` | 目标已 rename 但目录同步失败；先检查目标文件再决定是否重试 |
| `target type cannot be opened` | `localFiles.open` 目标是符号链接、非普通文件/目录、快捷方式、脚本或可执行文件 |
| `refusing to move a protected directory to trash` | `localFiles.trash` 目标是根目录、用户主目录或其祖先 |
| `net.fetch failed` | 请求无响应 / 网络层失败的兜底错误 |

### theme.register 系列

| 消息 | 触发 |
|------|------|
| `invalid theme pack: require id and name` | pack 缺 `id` 或 `name` |
| `invalid theme pack: tokens must be an object` | `tokens` 不是对象 |
| `theme pack id already registered by <src>` | 同 id 已被其它来源（插件 / 内置）注册，只允许覆盖自己的 |
| `theme pack limit reached for <src> (max 8)` | 本插件已注册 8 个主题包 |

### 私有设置与密钥库

- `reserved plugin settings key`：使用了 `__proto__`、`prototype` 或 `constructor` 等宿主保留键，改用业务设置名。
- `secure credential storage unavailable`：系统密钥库不可用，解锁或配置系统密钥库后重试；不会静默存明文或混淆数据。
- `legacy insecure vault secret requires re-entry`：旧 XOR 凭据需要重新输入，原文件保留。
- vault 大小或数量超限：缩减或删除本插件旧凭据后重试，拒绝的写入不会覆盖已有凭据。

### 存储与关闭期间的失败

`storage.set/remove` 成功只确认入队，需要提交回执时使用 `flush/commit`。图片指针替换、完成文件发布或原生导出替换后，目录同步失败、实例退役或通信中断可能导致“已提交但回执/持久性未确认”；不能把所有 reject 都解释为磁盘未改变。按稳定 ID 或业务记录核对，再幂等重试；不要删除仍可能是唯一副本的数据。完整预算、旧数据与结果不确定语义见[存储标准](storage.md)。

### 亲手操作与系统权限示例

```js
// 后台或 MCP 调用里弹窗：被拒绝，消息说明要用户亲手操作。
try {
  await enest.localFiles.pick({ kind: 'file' })
} catch (e) {
  console.error(e.code, e.message) // interaction-required ...
}

// 系统权限不足：消息写明缺什么、去哪开。先查状态可避免无谓尝试。
const { status, reason } = await enest.permission.status('screen')
if (status === 'denied') showHint(reason)
```

这两类错误的 `Error.message` 是面向用户的中文说明（写明原因和该去哪个系统设置页），`Error.code` 才是稳定的类型标识（`interaction-required` / `permission-denied`）。需要分支处理时用 `code`，不要把 `message` 当机器标识。

### 协议限制示例

```js
try {
  await enest.shell.openExternal('file:///etc/passwd')
} catch (e) {
  console.error(e.message) // only http(s)/mailto/tel urls allowed
}
```

---

## 安装 / 清单错误

来自安装与运行流程。manifest 校验错误会 **全部收集后一次抛出**，形如：

```text
invalid plugin.json:
  - com.example.todo: 字段 version "1.0" 不是 semver（x.y.z）
  - com.example.todo: 字段 main 缺失或不是字符串（必填，HTML 入口相对路径）
```

逐字段错误串（前缀为插件 id 或 `(unknown id)`）：

| 消息（中文逐字段） | 触发 | 处理 |
|------|------|------|
| `plugin.json 根节点必须是对象` | 清单 JSON 不是对象 | 检查最外层结构 |
| `字段 id 缺失或不是字符串（必填，反向域名）` | 缺 `id` 或非字符串 | 补齐反向域名 id |
| `字段 id "<id>" 不是合法反向域名（形如 com.example.plugin）` | id 不符合当前 manifest schema | 按 schema 使用反向域名；保留 `com.github.eNest` 的大小写，不自行归一化来源 |
| `字段 name 缺失或为空（必填）` | 缺 `name` 或空白 | 补齐显示名 |
| `字段 version "<v>" 不是 semver（x.y.z）` | 版本号不合 semver（允许 `-beta.1` / `+build` 后缀） | 改为 `x.y.z` |
| `字段 main 缺失或不是字符串（必填，HTML 入口相对路径）` | 缺 `main` | 补 HTML 入口 |
| `字段 description 若存在必须是字符串` | `description` 类型错误 | 改为字符串（建议但不强制填写） |
| `字段 engines.enest "<r>" 不支持（仅允许 * / ^x.y.z / >=x.y.z / 精确 x.y.z）` | 版本范围语法不支持 | 简化为四种支持写法之一 |
| `字段 engines.enest "<r>" 不满足当前壳子版本 <v>` | 壳子版本不在声明范围内 | 升级壳子或放宽范围 |
| `入口文件 <main> 不存在于插件根目录 <dir>` | `main` 指向的文件缺失 | 检查打包是否漏文件、路径大小写 |

包装与流程错误：

| 消息 | 触发 | 处理 |
|------|------|------|
| `plugin.json not found in <dir>` | 选中的目录内没有清单 | 确认是插件根目录 |
| `invalid plugin.json: not valid JSON` | JSON 语法错误 | 检查逗号、引号、尾逗号 |
| `invalid plugin.json:` + 上述逐字段列表 | manifest 校验失败（一次收集全部） | 按列表逐条修复 |
| `plugin not installed: <id>` | 打开未安装插件 | 先安装，或开发者控制台加载本地目录 |
| `plugin not installable: <id>（远程市场无可用资产…）` | 市场条目没有可下载的发行资产 | 插件仓库发布对应 `.enestplugin` Release 资产；本地源码调试走开发者控制台加载，不从市场安装 |
| `路径不存在: <path>` | 安装源路径为空或不存在 | 核对拖入的文件 / 文件夹 |
| `不支持的安装包类型: <name>（需要文件夹或 .enestplugin/.zip）` | 扩展名不匹配 | 打成 `.enestplugin` / `.zip`，或直接拖文件夹 |
| `无法读取安装包: <detail>` | zip 解压 / 读取失败 | 包是否损坏；文件是否完整 |
| `安装包为空或无法读取` | 解压后无有效内容 | 重新打包 |
| `安装包根目录必须包含 plugin.json，不支持外层目录` | 包内多包了一层文件夹，或缺少根清单 | ZIP 根直接包含 `plugin.json`、`index.html` 与发行资源，不含 `dist/` 或插件目录外壳 |

从 GitHub 仓库安装（插件市场「安装插件」入口）的来源与流程错误：

| 消息 | 触发 | 处理 |
|------|------|------|
| `只支持 https://github.com/<用户名>/<仓库> 形式的地址` | 协议、主机或路径段数不符 | 使用 HTTPS 的 GitHub 仓库地址；聚合在 `plugins/` 下的官方仓库不支持此入口 |
| `仓库地址不能包含用户名、密码、端口或查询参数` | 地址带凭据、端口或 `?` 参数 | 去掉这些部分；私有仓库不从此入口安装 |
| `分支、标签或提交格式不正确` | `#` 后的 ref 含非法字符或以 `-` 开头 | 改为真实的分支名、标签或提交哈希 |
| `子目录格式不正确` | `#ref:子目录` 含 `..`、隐藏段或不允许的字符 | 使用仓库内的相对子目录 |
| `仓库根目录中没有 plugin.json` / `指定的子目录中没有 plugin.json` | 该位置不是插件工程根 | 仓库根（或指定子目录）须直接含清单 |
| `无法启动 git（未安装或不在 PATH）` | 本机没有 git | 安装 git 并确保在 PATH 中 |
| `git 超时` / `git失败（退出码 n）` | 克隆超过 3 分钟或非零退出 | 检查网络与代理、确认仓库存在且 ref 正确，随后重试 |
| `无法启动 npm（未安装或不在 PATH）` | 本机没有 Node.js / 包管理器 | 安装 Node.js；按锁文件对应安装 yarn / pnpm / bun |
| `<包管理器> install 超时` / `install 失败（退出码 n）` | 依赖安装超过 15 分钟或非零退出 | 展开安装日志查看 npm 的报错 |
| `仓库声明了 package.json，但没有可执行的 build 脚本` | 既无 `enest.build` 也无 `build` / `pack` 脚本 | 补充构建脚本，或改为不依赖构建的纯静态插件 |
| `构建超时` / `构建失败（退出码 n）` | 构建超过 10 分钟或非零退出 | 展开日志查看构建报错 |
| `构建已结束，但没有生成产物目录 <dir>` | `build` 没有写出 `enest.output`（缺省 `dist`） | 核对构建脚本与 `enest.output` 声明 |
| `构建产物缺少 index.html（<dir>）` | 产物目录里没有入口页 | 构建需把 `index.html` 输出到产物根 |
| `invalid plugin.json: …` / `invalid market assets: …` | 构建成功，但产物不满足发布包契约：清单缺 `icon` 或 `market`，市场截图缺失或尺寸不是 1200×800 | 这些资源要随构建进入产物目录（通常放在 `public/`）；从仓库安装与拖入安装包走同一套校验 |
| `安装已取消` | 仓库任务进行中点了「取消」，或应用正在退出 | 重新发起安装；临时目录与子进程已由宿主清理 |
| `已取消安装` | 排队中的任务被取消 | 重新发起安装 |

---

## 协议 / 资源

| 现象 | 触发 | 处理 |
|------|------|------|
| 静态资源 404 / 拒绝 | 路径穿越（`..`）或超出插件根目录 | 使用相对路径，不要跳出插件目录 |
| 白屏 + Console CSP | 生产 CSP 限制 | 避免内联脚本 / 外链，资源放插件目录内 |
| 主题 CSS 404 | `enest://plugin/<id>/__enest_theme.css` 的 id 写错 | 使用 `enest.getPluginId()` 对齐 |

---

## 生命周期事件（plugin-error）

主进程在加载失败等场景向壳子发送：

```ts
// 概念结构，具体字段以 @shared/types/ipc 为准
{
  type: 'plugin-error',
  pluginId: string,
  message: string
}
```

可在开发者页日志区查看；插件自身异常请用 DevTools Console。

---

## 建议排查顺序

1. **DevTools Console** 是否有 JS 异常（右键 → 检查 / 开发者控制台打开）
2. `plugin.json` 是否合法、`main` 是否可访问
3. 是否在后台运行或由 MCP 发起却调用了会弹窗的操作（返回 `interaction-required`）；系统权限是否已在系统设置里打开
4. 开发态端口 / `development.main`（或 `enest.dev.url`）是否正确，启动命令能否在插件目录手动跑通
5. 是否在 `background: transparent` 时忘了把 `body` 设为透明（视觉问题）
6. 仍失败：先关闭重开实例并查看指定插件日志；不要把会清理私有数据的卸载当作默认排查步骤
7. 修改过 `plugin.json` 后刷新开发注册，或构建并安装新包；普通 HMR 不等于已更新清单

---

## 调试技巧

```js
// 1. 确认 API 是否注入
console.log('enest?', !!window.enest, 'zapi?', !!window.zapi)

// 2. 确认插件身份
console.log(window.enest?.getPluginId())

// 3. 全局捕获 API 错误
window.addEventListener('unhandledrejection', (e) => {
  console.error('API 失败:', e.reason?.message || e.reason)
})

// 4. 主题变量 是否到位
window.enest?.theme.getTokens().then(console.log)
```

---

## 相关文档

- [调试与热更新](debug.md)
- [系统能力与系统权限](permissions.md)
- [enest API](api.md)
- [FAQ](faq.md)
