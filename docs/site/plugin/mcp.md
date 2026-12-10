# MCP 工具贡献

eNest 作为本机 MCP 服务，聚合已安装、已启用的插件工具。插件负责业务处理，壳负责协议传输、参数校验、实例生命周期和亲手操作边界；插件不需要自行监听端口。

> 服务默认关闭。「设置 → 通用 → MCP 服务」可启用服务、设置端口、查看运行状态和复制连接配置。服务运行时，「已注册工具」按插件显示图标、名称、ID 和工具数；展开一行即可查看工具说明。插件不能自行启用服务，也不能通过普通主题或插件设置绕过这个入口。本文说明现有协议与限制，不代表所有 MCP 客户端或退出重启场景已经完成目标平台验收。

## 1. 声明工具

在现有 `plugin.json` 的 `contributes` 中添加 `mcpTools`。其它必需字段遵循 [manifest 标准](manifest.md)。

```json
{
  "contributes": {
    "mcpTools": [
      {
        "id": "add",
        "title": "Add two numbers",
        "description": "Add two finite numbers without changing any stored data.",
        "inputSchema": {
          "type": "object",
          "properties": { "a": { "type": "number" }, "b": { "type": "number" } },
          "required": ["a", "b"],
          "additionalProperties": false
        },
        "outputSchema": {
          "type": "object",
          "properties": { "sum": { "type": "number" } },
          "required": ["sum"],
          "additionalProperties": false
        },
        "annotations": { "readOnlyHint": true, "idempotentHint": true }
      }
    ]
  }
}
```

- 每个插件最多 128 个工具；ID 在插件内唯一，1–64 个字符，首位为字母或数字，其余可用字母、数字、`.`、`_`、`-`。
- `description` 必填，最多 4096 字符；`title` 可选，最多 128 字符。
- `inputSchema` 必须是 `type: "object"` 的 JSON Schema 2020-12；`outputSchema` 可选。引用只能使用本地 `#` 片段，不支持外部 `$ref`、`$id`、`$async`。
- 每份 schema 最多 64 KiB、20 层深度、10000 个节点，正则最长 256 字符。宿主在受限 Worker 中编译和校验，超时拒绝，不在 Electron 主线程执行不可信正则。
- `annotations` 仅是语义提示。支持 `title`、`readOnlyHint`、`destructiveHint`、`idempotentHint`、`openWorldHint`。
- 目录包含本机安装包和在开发者控制台登记的源码/HMR 插件。两者都必须已启用、声明有效且不在替换或卸载中；枚举不会启动开发服务或安装插件。HMR 换代后，旧注册不再可调用。

## 2. 注册处理器

在普通插件主页面完成业务初始化后调用一次 `enest.mcp.registerHandlers()`，键集合必须与 manifest 声明完全一致。不要等到 `onEnter` 或用户打开页面时才注册：MCP 冷启动页面是隐藏的，不发送前台进入事件。

```js
await enest.mcp.registerHandlers({
  add({ a, b }) {
    const sum = a + b
    if (!Number.isFinite(sum)) {
      return { isError: true, content: [{ type: 'text', text: 'The sum is not finite.' }] }
    }
    return {
      content: [{ type: 'text', text: String(sum) }],
      structuredContent: { sum }
    }
  }
})
```

注册是页面/运行代次绑定的握手，不是切换主题或安装工具。页面重新加载后需要重新注册；同一页面重复注册会拒绝。后台桥 `enestBackground`、主题桥和辅助页不提供此 API。可复用普通插件的 `backend.call`。

处理器签名为 `(argumentsValue, context) => McpToolResult | Promise<McpToolResult>`。`context` 包含 `requestId`、Unix 毫秒时间 `deadlineAt` 和 `onCancel(callback)`。取消监听返回取消订阅函数；若请求已取消，回调立即调用。长任务应把取消传播给自己的网络请求/Worker/后端，并在实际停止后结束 Promise。

结果必须包含 `content` 数组，可使用 `text`、`image`、`audio`、`resource`、`resource_link`。图片/音频使用 base64 `data` 与 `mimeType`，不是磁盘路径；资源返回引用不代表可以读取对应文件。`structuredContent` 必须可 JSON 序列化，`false`、`0`、`null` 是有意义的值；为兼容不同客户端，优先返回对象并同时提供文本摘要。若声明 `outputSchema`，成功结果必须包含符合该 schema 的 `structuredContent`。业务失败返回 `isError: true`；失败时不校验成功输出 schema。

## 3. 外部客户端调用模型

当前适配器使用有会话的 Streamable HTTP，地址为 `http://127.0.0.1:<port>/mcp`，默认端口 `43921`。客户端先执行 `initialize`，之后携带服务返回的 `Mcp-Session-Id`；不是 stdio，也不承诺仅支持无初始化 discovery 的客户端可直接连接。

协议层公开两个插件工具网关和三个宿主标准调度工具，插件的工具不是扁平地混入 `tools/list`：

**插件工具网关**

| 工具 | 参数 | 结果 |
|---|---|---|
| `enest_list_tools` | 可选 `pluginId`、`query`、`cursor`、`limit` | `tools` 中包含插件归属、声明和 schema；有下一页时带 `nextCursor` |
| `enest_call_tool` | 必填 `pluginId`、`toolId`、`arguments` 对象 | 插件 `McpToolResult` 或宿主标准错误 |

**宿主标准调度工具**

| 工具 | 参数 | 结果 |
|---|---|---|
| `enest_list_plugins` | 可选 `query`（关键字过滤）、`limit`（默认 50，1–100） | `plugins` 数组：`pluginId`、名称、版本、分类、启用态、feature/MCP 工具计数；不启动插件 |
| `enest_list_plugin_apis` | 必填 `pluginId` | 三段 API 面：`features`（启动 `code`、声明的 `title`（可选）、说明与指令）、`launchEntries`（持久启动索引条目，带 `entryId/buildRevision/indexRevision`）、`mcpTools`（工具 id 列表） |
| `enest_execute` | 必填 `pluginId`、`code`；可选 `entryId`（配 `buildRevision`/`indexRevision`）、`query`、`target`（`quick`/`shell`） | 以 `reason: 'mcp'` 调度已启用插件的功能；返回 `dispatched` 与展示位置，不授予用户手势 |

`enest_execute` 可以展示视图入口。命令返回 `done` 时不改变窗口；命令返回 `view` 时，只有调用方显式指定了相同的 `target` 才展示。命令、`prepareView` 和由 MCP 发起的展示不等同于用户点击，不能弹系统窗口或选文件。`enest_call_tool` 始终不展示界面，返回插件的结构化业务结果。

`limit` 默认 20，范围 1–100。目录改变后旧 cursor 会失效，需重新从第一页枚举。调用前宿主重新检查安装、启用、构建版本、禁用/卸载屏障和处理器身份；未知插件或工具不会被自动安装。

请求与结果上限为 1 MiB（协议封装预留空间，插件应保持明显低于此限制）。最多 8 个 HTTP 会话、4 个同时执行的插件任务，每个插件只允许 1 个；插件运行/注册准备阶段限时 15 秒，处理器执行阶段限时 60 秒。闲置且没有打开响应的会话在 15 分钟后清理。

取消或超时只表示调用方不再等待，**不代表副作用已撤销**。宿主不会自动重试；处理器/宿主 RPC 未实际结束前，不释放该插件的执行槽和非交互保护。超过宽限期仍未停止时，当前实例会被标记为不可再执行，避免重复写入。

## 4. 安全与亲手操作

- 只监听 IPv4 loopback；严格检查 Host、请求路径和 Origin，拒绝非本机来源。本地回环免令牌：不再校验 `Authorization` 头，也不创建或保存任何凭据。
- 原生配置的 `{ enabled, port }` 保存在默认宿主数据根下的私有 `host-mcp/configuration.json`，不随用户配置的插件数据根切换。`setSettings` 不能写入 `mcp`。导出连接配置通过可信原生动作直接写系统剪贴板，只包含服务地址，不带任何凭据。
- MCP 调用不能弹系统窗口。文件选择与保存、拖入确认、外部浏览器、网页登录、回贴、置顶与悬浮、辅助窗口、呼出小窗、启动栏等操作返回 `interaction-required`；截图、剪贴板读写、联网、通知、存储、设置、系统权限查询等不弹窗口的能力照常可用。宿主不会因 MCP 调用弹出任何对话框。
- 执行时复用现有实例或静默冷启动，不把窗口拉到前台。禁用、卸载、升级、崩溃、导航、休眠会使对应运行身份失效；旧页面的迟到结果不能结束新实例的请求。
- 关闭服务与退出应用都会取消现有调用并退休会话。端口占用时保持错误状态，不偷偷换端口。

启用服务意味着本机进程可以调用所有合格插件的声明工具。没有逐客户端 ACL；逐工具的控制走下面的工具开关。

## 5. 工具开关

宿主设置页可以按插件、按单个工具决定哪些声明对外暴露。开关只影响 MCP 目录与调用入口，不改变插件自身运行，也不需要重启 MCP 服务。

| 粒度 | 关掉后 | 恢复方式 |
|---|---|---|
| 插件级 | 该插件声明的所有工具都不出现在 `enest_list_tools`、`enest_list_plugin_apis`，`enest_call_tool` 返回 `not-found` | 打开该插件的总开关 |
| 单工具级 | 只有这一条从目录里消失 | 打开该工具自己的开关 |

- **声明即可用**：插件新声明的工具默认对外可用，用户不需要先去列表里逐个开启。开关存的是「被关掉」的记录，缺省即暴露。
- 插件级关闭时单工具开关保持原值，重新打开插件级后恢复原来的单工具选择，不会被重置。
- 关掉的工具在插件自己调用 `enest.mcp.register` 时仍然注册成功：注册看的是「这个插件是否声明了工具」，不看用户开关。这样用户重新打开后不需要重载插件。
- 工具开关是宿主本地设置，普通插件、主题和 MCP 客户端都没有写入入口。改动会让已发出的分页游标失效，客户端需要从第一页重新枚举。
- 这不是安全边界：开关拦的是「是否出现在目录里」，不替代对工具本身的实现审查。被关掉工具的插件仍按原样运行。

## 6. 标准错误
宿主失败结果含 `isError: true`、文本错误码和 `structuredContent.errorCode`。插件业务错误可以返回自己的有界内容；不要把原始堆栈或密钥放进错误内容。

| 错误码 | 含义与处理 |
|---|---|
| `busy` | 已有原生交互在进行、并发槽已满或插件正在处理请求；不要盲目重放有副作用的调用 |
| `permission-denied` | 宿主或系统拒绝了操作，消息正文写明缺少哪项系统权限；也可能是调用身份已经失效 |
| `interaction-required` | 此操作会弹系统窗口、抢焦点，必须由用户在插件里亲手点击，MCP 不能代办 |
| `not-found` | 当前目录没有该插件/工具 |
| `invalid-arguments` | 参数或分页 cursor 无效 |
| `timeout` / `cancelled` | 等待超时或已取消；业务结果可能未知，不自动重试 |
| `unavailable` | 服务退出、实例退役、版本变化或隔离中的旧任务 |
| `internal-error` | 处理器/结果不合法或内部故障，错误细节不对外透传 |
| `result-too-large` | 请求或响应超过资源边界 |
| `not-ready` | 契约保留错误码；当前注册等待超时返回 `timeout` |

## 7. 可信宿主管理边界

以下是可信壳的管理接口，**不属于 `window.enest` 插件 API**：`getMcpStatus()`、`configureMcp({ enabled, port })`、`copyMcpConnectionConfig()`、`resetMcpToken()`、`listMcpTools(query)`、`listMcpToolStates(query)`、`setMcpToolSwitch(patch)`。它们只接受已登记的原生 shell 主 frame；Quick、Workspace、第三方主题设置、面板和普通插件均无权调用。

`listMcpTools` 是外部客户端视角（已按开关过滤）；`listMcpToolStates` 是设置页视角，包含被关掉的工具、逐条 `enabled` 和当前 `switches` 表，设置页靠它把关闭项渲染出来再点回来。`setMcpToolSwitch` 只写宿主本地开关，`{ pluginId, disabled?, disabledTools? }` 一次提交插件级与单工具两层，返回写入后的该插件记录（空对象表示全部暴露）。

服务管理的串行队列最多接受 **8 个普通任务**，包含正在执行与等待的初始化、配置与复制连接配置操作。队列满时管理 Promise 拒绝，界面应避免重复点击，待当前操作完成后再重试。退出和内部停止清理保留独立准入，不因普通任务队列已满而被拒绝。

上述 8 个管理任务不是 HTTP 会话数或插件工具并发数，`getMcpStatus()` 等只读查询也不占该管理队列。外部 MCP 客户端不能直接调用这些管理接口；管理接口的“繁忙”拒绝不等同于第 6 节工具结果中的 `busy` 错误码。工具调用仍遵循第 3 节的会话与执行预算。

启动时读取独立配置，退出时关闭 HTTP/Worker；安装、启停、更新与卸载影响工具目录及运行资格。「设置 → 通用 → MCP 服务」中的工具目录、逐插件与逐工具开关、最近调用都由可信壳视图读写；第三方主题快照不发布可用的 MCP 原生分组，不能靠拼接 section ID 进入。字段细节以自动生成的 [TypeScript 类型](api-types.md) 中 `McpToolDeclaration`、`McpToolResult`、`McpHandlerContext` 为准；宿主扩展管理入口还须遵守[宿主开发标准](host-development.md)的来源、生命周期和原生确认规则。

## 8. 图像返回实践

需要把画布、预览或任何位图回传给 AI 客户端时，用 `image` 内容块：`{ type: 'image', data: <base64，不含 data URL 前缀>, mimeType: 'image/png' }`，同时附一条 `text` 摘要（尺寸、来源草稿等），让不支持图像的客户端也能理解结果。整条结果受 1 MiB 上限约束（含 JSON 封装），生成端应主动控制体积：

- 按内容包围盒而非固定大画幅合成；提供 `format`（JPEG 远小于 PNG）与最大边长参数，超限时自动降采样重试。
- base64 前先在离屏 canvas 合成（如 `canvas.toDataURL` 去前缀），不读磁盘路径，也不依赖窗口可见。`enest.screen.capture` 在后台与 MCP 调用中同样可用，前提是系统屏幕录制权限已经打开；缺权限时返回 `permission-denied`，MCP 调用不会弹说明框。
- 超限不是可重试错误：返回业务失败并说明缩小范围（更少元素、更小尺寸、JPEG）的方法。

官方画板插件 `com.github.eNest.drawboard` 的 `capture` 工具是按上述约束实现的可参考样例：隐藏页离屏合成、按包围盒导出、png/jpeg 与最大边长降采样、超限给出可操作提示。

协议参考：[MCP TypeScript SDK 工具](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/servers/tools.md)、[HTTP 会话管理](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/sessions-state-scaling.md)。
