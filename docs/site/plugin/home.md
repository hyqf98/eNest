# 主题工作区：目录、已安装与详情

主题通过 `homePages` 声明首页。首页在主窗口独立的 `WebContentsView` 中展示插件目录和详情，不能迁入 Quick 或独立插件窗口。默认主题随宿主提供，其它主题通过插件扩展。

宿主管理插件会话、设置入口、窗口控制与故障恢复。经典模式在插件和设置页显示顶部标签，左下角头像可打开设置。圆轨模式把设置入口放在插件之后。切换导航时复用原有会话。主题可替换的导航和设置呈现见 [chrome](chrome.md) 与 [settingsPage](settings-and-windows.md)。

## 默认首页布局

首页右上角有搜索、安装和刷新 3 个图标。打开安装弹窗后，点标题旁的下载图标可查看下载与安装记录。

还没安装插件时，首屏显示「推荐插件」，优先展示市场精选，最多 9 个。点卡片查看详情，点加号安装。安装成功后，首屏自动显示「我的插件」。

「我的插件」中，点已启用的插件可打开或切回。点标题旁的铅笔图标可以筛选、启停和更新插件。更多菜单里可以查看详情、关闭已打开的标签或卸载插件。

向下滚动进入「插件市场」，向上滚动返回首屏。右侧两个圆点指示当前页，点击可直接切换。市场列出全部上架插件，优先展示还没安装的插件。已安装或加载开发版的插件仍能在市场中找到，同一插件只显示一次。仅在本机加载的未上架插件显示在「我的插件」中。

市场支持分类浏览，悬停或用键盘聚焦卡片可预览。点加号安装新插件，已安装的插件可以直接打开、切回或启用。

在「设置 → 主题 → 主题参数 → 首页与导航 → 首页布局」选择一套布局，两屏一起切换。3 种布局共用当前主题的配色、字体、圆角、间距、卡片透明度和背景设置。切换画景或调整画景速度时，首页视差按原有节奏播放。

| 布局 | 我的插件 | 插件市场 |
| --- | --- | --- |
| 空间悬浮桌面 `default` | 上排展示大卡片，下排用小卡片快速打开 | 预览窗与插件网格并排 |
| 立体玩具桌面 `toy` | 用旋钮选择插件，按键帽打开 | 卡带货架与展示屏 |
| 沉浸大屏 `cinema` | 悬停或用方向键选中底部图标，浮动按钮提供常用操作 | 上方宽幅预览，下方分组展示插件卡片 |

空间悬浮桌面的插件市场在当前页只有 1–3 个插件时，为每个插件单独展示预览卡。卡片上可查看简介、打开详情或直接安装。分类筛选和翻到末页时都适用。

「主题参数 → 尺寸与间距 → 市场最多列数」设置插件市场每行的列数上限，可选 1–6 列。默认值为 6，已有设置沿用保存的列数。实际列数随窗口宽度和当前布局可用空间调整。例如上限设为 4，窄窗口只放得下 2 列时先排 2 列，拉宽窗口后最多排 4 列。

## 声明、构建与运行时登记

在普通插件的 `plugin.json` 声明首页，业务 `main` 仍是 `index.html`：

```json
{
  "id": "com.github.eNest.home-demo",
  "contributes": {
    "homePages": [{
      "source": "com.github.eNest.home-demo",
      "id": "dashboard",
      "version": 1,
      "entry": "homes/dashboard.html",
      "variants": ["studio", "library"]
    }]
  }
}
```

这是 manifest 片段，仍需遵守名称、版本、图标、README 与截图等完整包约定。`source` 必须精确等于当前插件 ID，包括 `com.github.eNest` 的大小写。`id` 在插件内唯一，`version` 为正整数；`entry` 是包内 HTML 路径，不能包含 URL、绝对路径、点段、反斜杠或编码遍历。避免使用 `src`、`tests`、`backend`、`runtime`、`node_modules` 作为发布入口目录，推荐 `homes/`。

构建工具把 `index.html` 与全部声明入口加入同一次 Vite 多页面构建；发布校验要求每个首页 HTML 实际存在，且引用的脚本、样式与资源都可在包内解析。不声明的额外首页文件不会因为放进 ZIP 就获得加载资格。

安装、启用后首页声明即可被宿主发现，不要求先运行普通插件。普通插件可在自己的 `enest` 环境调用：

```js
const result = await enest.home.register({
  id: 'dashboard', version: 1,
  entry: 'homes/dashboard.html', variants: ['studio', 'library']
})
if (!result.ok) console.error(result.error)
```

**运行时接口的固定边界**：这是来源绑定、幂等的声明确认，不是绕过 manifest 的任意入口注册。宿主忽略请求中的 `source` 并绑定真实调用者；`id/version/entry/variants` 必须与已安装、已启用插件的当前 manifest 精确相同。调用前后均校验主 frame、精确页面、实例归属与运行代次。登记不能切换主题或首页，也不扩大其它能力。

## 首页 API

只有专用工作区页面注入 `window.enestWorkspace`，`window.enestHome` 是同一桥接的兼容别名。SDK 的 `EnestWorkspaceApi`、`EnestHomeApi` 及相关类型由真实 preload/shared 契约生成；类型存在不代表普通插件拥有该桥接。

宿主在开屏期间**隐藏预热**当前主题的工作区。低档使用静态开屏，同样等待首页就绪。首次启动直接使用源码内置主题，后续恢复有效的已选插件主题。请先订阅，再并发读取首屏配置和目录，完成渲染，正常发送 `ready` 和路由 ACK。等待可见事件才初始化会造成双方等待。首次可见时复用这一实例，无需再请求同一批首屏数据。可见事件用于暂停后台动效、恢复动画及交互。首屏目录已由宿主读取本地及缓存数据，无需等待远程市场或另外持久化完整设置及跨代次快照。

主文档就绪后，宿主即可接收首页的就绪信号与路由确认。主题应让远程图片按需加载，避免把首页初始化放在 `window.load` 事件中。内置首页的过渡截图失败时，宿主会直接显示已完成确认的原生页面。

刷新期间或连接失败时，默认首页可以继续浏览上次获取的市场目录，已安装的插件可以直接使用。点右上角刷新图标重试，或点安装图标选择本地安装包。

首页无法启动或停止响应时，主窗口会显示失败原因和本地插件目录。用户可以搜索、打开已启用的插件，进入设置，重试当前首页，恢复内置首页或退出 eNest。重试会新建首页并重新确认目录页，切换内置主题会保留原主题的配置。主窗口自身无法显示时，系统对话框提供重新加载和退出操作。这些恢复操作只由宿主提供。

| API | 内容 |
| --- | --- |
| `ready({ revision, workspaceVersion: 1, routes })` | 声明已实现路由；换提供者要等 ready 与当前路由 ACK 再提交 |
| `ackNavigation({ requestId, generation, ok })` | 收到 navigate 后完成 DOM 与数据渲染，再确认路由已就绪 |
| `getAppearance()` / `onAppearance(cb)` | 读取或订阅脱敏渲染快照，包含 `generation` 与外观 `revision` |
| `getConfig()` | 语言、目录排序及缓存状态；不包含完整设置 |
| `getTabs()` / `onTabs(cb)` | 读取或订阅当前会话快照。订阅返回取消函数，页面销毁时调用。两者均无需用户点击 |
| `getCatalog()` | 立即读取本地与缓存市场目录，不发起网络请求；`marketState` 表示远程市场正处于 `loading`、`ready` 或 `error` |
| `getDetail(pluginId)` | 公开详情、包大小及受限 README/截图引用；不返回权限列表 |
| `search({ query, phase: 'catalog', knownRevision? })` | 读取安全启动目录与市场描述符；同 revision 返回 `unchanged: true`，不重复传目录。静态声明、用户别名与持久插件索引读取不唤醒业务 UI |
| `search({ query, phase: 'providers', queryRevision })` | 请求当前搜索会话的动态来源；只允许活动首页，结果与取消按表面隔离，不取消 Quick 的查询 |
| `refresh({ reason })` | `boot` 仅重读本地快照和当前市场状态；显式 `manual` 才等待宿主市场刷新并返回最终状态 |
| `action(request)` | 请求受控启动、安装、更新、启停、卸载、设置及刷新 |
| `onCommand(cb)` | 订阅 navigate、settingsChanged、searchDirectoryChanged、可见性、刷新及安装命令 |

`HomeTabsSnapshot.tabs[].status` 表示标签的运行状态。点击时立即给对应图标加启动环，启动请求尚未结束或状态为 `queued`、`loading` 时保留。请求结束后，标签就绪（`ready`）、失败（`error`）、休眠（`hibernated`）或关闭都应停止显示。旧版宿主可能省略状态，此时以启动请求的完成或失败为准。先订阅再读取快照，忽略晚于订阅事件返回的旧快照。

`action` 支持 `navigate`、`activateSearchResult`、`searchInput`、`searchState`、`cancelSearch`、`openPlugin`、`openHomeCard`、`openMarket`、`openSettings`、`refreshApps`、`installPlugin`、`installSource`、`updatePlugin`、`setPluginEnabled`、`uninstallPlugin`、`refreshCatalog`、`setHomeVisible`、`tabActivate`、`tabClose`、`window`。启动搜索结果提交 `handle`，可附带最多 4096 字符的 `query` 和本表面的不透明 `input` 选择，不能提供磁盘路径、图片字节或任意启动 payload。静态句柄随目录缓存复用，仅变更/删除的条目重签或撤销；动态来源句柄只用于本查询、一次性使用、最多两分钟到期。全部句柄绑定首页 WebContents 与运行代次，销毁后全部撤销，执行前重新校验来源构建、条目版本和插件启用状态。`openPlugin` 仅打开当前已安装且启用的插件。

### 首页外观快照

独立首页通过 `window.enestWorkspace.getAppearance()` 和 `onAppearance()` 接收 `HomeAppearanceSnapshot`。从 `snapshot.appearance.tokens` 读取已合并用户选色的颜色，从 `snapshot.appearance.background` 读取生效动效与背景不透明度。首页不需要按画景名称重新配色。

默认首页用 `layout.columns` 限制市场列数。画景速度由 `background.speed` 控制。背景不透明度为 0 时，首页释放图片、视频和画景资源，调高后按当前配置恢复。背景设置见[画景与配色](themes.md#画景与配色)。

从 `snapshot.appearance.layout.variant` 读取当前布局，收到外观更新后在原页面切换。默认首页对未知标识使用空间悬浮桌面。`snapshot.appearance.animation.continuous` 为 `false`、页面隐藏或系统要求减少动态效果时，暂停持续动画。布局声明见[主题配置字段](themes.md#声明配置字段)。

`snapshot.appearance.layout` 中的 `tabOpacity`、`marketCardOpacity`、`downloadOpacity` 分别控制标题栏、首页插件卡片和右上角下载管理面板的底色。它们是不透明度，旧快照缺少这些可选字段时分别按 `0`、`0.82`、`0.92` 处理。不要把 `0` 当成缺失值。范围和样式变量见[背景透明度](themes.md#背景透明度)。

首页只接收绘制所需字段，不接收完整主题档案、设置页过渡偏好或本地媒体路径。下载与安装管理面板是独立的宿主视图，由宿主直接同步 `downloadOpacity`，无需首页转发或自行绘制面板。

### 给主题注入市场数据

市场源由壳统一读取。SDK 的 `WorkspaceCatalogReader` 是 `window.enestWorkspace` 已有的三个方法：`getCatalog`、`getDetail`、`refresh`，不需要另注册服务。默认主题和「素描本」使用同一份目录与详情；主题自己决定卡片、排序、分类和已安装筛选。新增市场源也应在宿主接入，主题不依赖仓库地址、`registry.json` 格式或代理设置。

目录项的 `inMarket` 表示当前市场快照是否收录该插件，`installed` 表示本地已安装或已加载开发版。两者可以同时为 `true`。市场列表用 `items.filter(item => item.inMarket ?? !item.installed)`，旧宿主省略 `inMarket` 时沿用只显示未安装项的规则。

只展示插件的组件可以只依赖这个接口，不必依赖导航和安装动作：

```ts
import type { WorkspaceCatalogReader } from '@enest/plugin-sdk'

async function installedPlugins(market: WorkspaceCatalogReader) {
  const { items } = await market.getCatalog()
  return items.filter(item => item.installed)
}

const workspace = window.enestWorkspace
if (!workspace) throw new Error('请在 eNest 主题工作区打开此页面')
const installed = await installedPlugins(workspace)
```

首屏用 `getCatalog()`；若宿主仍在拉取远程目录，返回值会带 `marketState: 'loading'`，同时本地和缓存条目已经可用，主题无需阻塞 `ready`。请求结束后宿主发送一条 `refresh` 命令，主题按 `boot` 重读目录即可取得 `ready` 或 `error`；旧提供者省略该字段时，主题应按已完成处理。收到 `refresh` 命令要保留其 `reason`：`boot` 只重读本地快照，不能升级为联网刷新；用户点击刷新才用 `manual`。无参数 `refresh()` 兼容手动刷新，不用于初始化。详情按 `pluginId` 调用 `getDetail`，条目不存在时为 `null`；图标、截图、README 使用返回的受限资源地址，不自行拼接远端地址。安装、更新和卸载仍走 `action`，不属于读取接口。

### 默认首页与 Quick 搜索

默认主题的两个入口共用名称/拼音/多关键词 Worker、内容表达式 Worker、图片/文件匹配及排序规则。目录在 revision 变化时更新，Worker 只接收名称索引的增量；输入每个字符不会重新向主进程索要整份目录或重新签发全部句柄。名称与动态来源并行，动态来源失败不移除已完成的本地结果。市场发现仍是首页额外能力，普通目录分类/已安装筛选仍在当前页完成。

两个表面的查询、IME 状态、取消信号、输入附件与可执行句柄相互独立。`cancelSearch` 接收单调递增的 `queryRevision`，撤销该首页的动态查询与尚未完成的激活；取消不等于撤销已经发生的业务副作用。首页隐藏时清理自己的附件和动态授权，保留可复用的静态目录，不清空 Quick 的输入。

`searchInput` 支持 `read-clipboard`、`list`、`clear`（可带单项 `id`）。读取必须发生在当前活动首页真实原生粘贴/鼠标手势后，不能用 DOM 合成事件授权。主题只接收有界缩略图和文件展示信息。默认输入框将预览放在文字左侧，空文本 Backspace 移除最后一项；普通文字粘贴仍由输入框处理。启动时宿主在目标实例就绪后验证所选 ID、重新核对文件路径并签发只读句柄，图片/文件与普通文本按同一 [输入上下文](dual-mode-tools.md#输入上下文) 契约交付。

`searchState` 的 `read/write` 只访问当前首页来源自己的有界 JSON/CAS 私有状态，不开放宿主设置或其它主题历史。内置默认首页与内置默认 Quick 共用默认主题的最近使用/短查询偏好模型，第三方首页使用独立来源命名空间。成功执行后 `action` 的 `opened` 返回 `{ stateKey, at }`，页面据此记录使用；失败、取消、查看市场详情不计数。持久状态写入失败不能把已成功执行的插件报告成启动失败。

首页搜索未声明目标时保持主窗口默认目标；`feature.activation` 的显式 `view.target` 或 `command` 结果按统一启动契约处理。显式 Quick 进入已有原生 Quick 容器，不在首页内部再嵌套一层业务插件；命令型功能等待真实 handler 完成回执，不用打开空白页伪装执行。

### 声明式首页卡片

插件的 `contributes.homeCards` 通过目录项的 `homeCards` 发布，不要求先打开插件。只有当前已安装、已启用的来源可发布卡片；宿主检查当前 manifest 的前 16 条声明，忽略无效版本、非法文案及其中 ID 重复的卡片。公开 DTO 仅包含 `id/title/glyph?/color?/explain?`，不包含 `openCode`、任意 manifest 字段或资源路径：ID、标题和宿主持有的启动 code 最长 128 字符，说明最长 512 字符，均拒绝控制字符；glyph 最多两个 Unicode 码点，颜色只接受六位十六进制色值。非法可选展示字段不会发布。

默认主题将 `homeCards` 放在「我的插件」对应插件的更多菜单中，右键点击插件也可打开。第三方工作区可自行安排这些入口。执行时只传来源插件和卡片 ID。

```js
await workspace.action({
  type: 'openHomeCard',
  pluginId: item.pluginId,
  cardId: card.id
})
```

宿主重新确认插件安装与启用状态，精确匹配当前 manifest 中仍可发布的卡片，再用声明的 `openCode` 经统一启动器打开来源插件。不同插件的同名卡片按 `pluginId/cardId` 区分；主题不能自报 code、payload 或其它目标。卡片已撤下、插件已停用、来源过期或启动失败时返回失败，不隐藏首页，页面应显示错误而非伪造已打开。该动作默认请求主窗布局；声明的 feature 激活语义优先于入口默认值，并始终复用已有实例，不能借此创建第二个业务实例。

异步准备与原生提交前仍复核来源代次、插件构建版本和 manifest/card 声明；等待期间失效的请求不得提交到新实例。成功提交本身可以正常隐藏来源首页，不会因此被误判为失败，也不会隐藏随后接替的工作区。

## 路由与确认协议

当前首页提供者的安装包升级后，即使主题 ID 和入口路径未变，宿主也会按新构建版本重新加载。新页面在隐藏状态完成 ready 和当前路由确认后才接替；旧版本的页面不能继续调用工作区接口。已发布版本加载失败时走内置主题恢复，而不是把旧页面当作新版本。

宿主只持有真实导航目标，不持有页面内部视图：

```ts
type WorkspacePage = 'catalog' | 'detail'
type WorkspaceRoute =
  | { page: 'catalog' }
  | { page: 'detail'; pluginId: string }

await workspace.action({ type: 'navigate', route: { page: 'detail', pluginId: 'com.github.eNest.notes' } })
```

「我的插件」与「插件市场」共用 `catalog` 路由。两屏切换、管理模式、分类筛选、搜索范围和滚动位置由首页维护。打开详情后返回目录时，可恢复原来的位置。首页布局偏好随主题档案保存。

真正需要 `navigate` 的是会改变宿主可见状态、或需要跨崩溃与换主题恢复的目标：目录与详情。页面内的详情导航必须调用该动作，不能只改本地 DOM，否则宿主无法在切换主题或重建视图时恢复到正确位置。`openMarket` 是目录路由的兼容入口；`openSettings` 请求宿主切到原生设置视图，不是 Workspace 路由。

先注册 `onCommand`，再调用 `ready({ workspaceVersion: 1, routes: ['catalog', 'detail'] })`。收到 `{ type: 'navigate', route, requestId, generation, revision }` 后：

1. 按路由读取安全数据，并完成页面渲染。
2. 仅确认本次命令的原始 `requestId/generation`，调用 `ackNavigation({ requestId, generation, ok: true })`。失败发送 `ok: false`；不能在加载前提前 ACK。
3. 页面不支持该路由时不得虚假声明能力。旧 Home 没有完整 workspace 握手时不能冒充完整工作区。
4. 超时、拒绝或崩溃时宿主隐藏原生层，显示可信恢复入口；过期 ACK 不会复活旧页面。

切换提供者时，候选页必须准备好当前路由才提交。主题参数和深浅模式变化不重建同一页面。Workspace 只控制内容区域，不包含设置路由；设置入口统一走 `openSettings` 动作，由宿主切换独立设置表面。

## 设置归属

设置由宿主 `SettingsSurfaceController` 统一管理：当前主题可声明隔离 `settingsPage`，仅经 `enestSettings` 读取白名单描述符和提交受限动作；未声明或故障时使用源码内置默认主题设置。账号、开发者、路径/媒体选择及系统权限提示仍由可信界面负责。Workspace 桥没有 `getSettings` / `updateSetting` / `runSettingsAction`；它不能借用独立设置表面的能力。主题字段提交以宿主持久化的外观 revision 为准。进入设置用 `action({ type: 'openSettings' })` 请求宿主切换视图，具体边界见[设置与窗口](settings-and-windows.md)。

更新、卸载与启停由宿主原生弹层确认。确认等待期间首页隐藏、被替换或销毁时，旧请求失效。市场安装由宿主核对可安装条目后直接入队。通过 `installSource` 导入本地文件夹或安装包时，由宿主打开系统选择器。

未知宿主异常只返回固定的公开失败消息，不透传文件路径、远程凭据或底层错误原文；详细诊断留在宿主日志。安装订阅保留任务、状态和数值进度，但步骤与失败文本由宿主改写为公开消息。来源标识保持 manifest 的原始大小写，例如 `com.github.eNest.theme`，不会小写归一化或与另一个来源合并。

## 初始化、更新与清理

首页 HTML 使用包内外部脚本，例如 `<script type="module" src="../src/home.js"></script>`，由 Vite 产出可发布引用；生产 CSP 不允许内联脚本或动态代码执行。脚本中先订阅再读初始快照：

```js
const home = window.enestWorkspace
if (!home) throw new Error('Dedicated Home bridge is unavailable')
let revision = -1
const accept = snapshot => {
  if (snapshot.appearance.revision < revision) return
  revision = snapshot.appearance.revision
  // Apply semantic tokens/material/layout without replacing business state.
}
const offAppearance = home.onAppearance(accept)
const offCommand = home.onCommand(async command => {
  if (command.type === 'navigate') {
    try {
      await renderRoute(command.route) // 实现目录或详情，等待真实渲染完成。
      await home.ackNavigation({ requestId: command.requestId, generation: command.generation, ok: true })
    } catch {
      await home.ackNavigation({ requestId: command.requestId, generation: command.generation, ok: false })
    }
    return
  }
  if (command.type !== 'visibility') return
  for (const media of document.querySelectorAll('video, audio')) {
    if (!command.visible || document.hidden) media.pause()
  }
  document.documentElement.dataset.homeVisible = String(command.visible)
})
const initial = await home.getAppearance()
accept(initial)
await home.getCatalog()
await home.ready({ revision, workspaceVersion: 1, routes: ['catalog', 'detail'] })
addEventListener('pagehide', () => { offAppearance(); offCommand() }, { once: true })
```

示例在隐藏时暂停媒体；页面自己的连续动画还应接入相同可见性信号。实际应用应同时按 `generation/revision` 丢弃过期消息，不能让晚到的初始读取覆盖更新的推送。`HomeEvent` 的宿主信封是 `{ appearance?: HomeAppearanceSnapshot, command?: HomeCommand }`，preload 已拆分为两个订阅；不要再手工订阅完整 IPC。

`prepareFrame` 只在宿主给内置首页取交接帧前发送一次。它携带运行代次 `generation` 和外观版本 `revision`，用于校准暂停中的画景，不授予输入资格，不需要回执，也不能替代 `visibility`。第三方工作区不依赖这条命令。

同一提供者切换已声明布局、模式或参数时复用页面，不刷新连接、不清空搜索或草稿。当前已显示的工作区在目录与详情路由确认期间保持画面，不先隐藏整张原生视图；管理操作暂时拒绝，只有匹配当前 requestId/generation 的成功 ACK 才恢复操作资格，旧确认请求不能借导航结束重新生效。初次加载、不同提供者切换、主动隐藏和故障恢复仍须遵守原有可见性门禁。

宿主原生确认弹层先接收外观与内容，完成渲染确认后再覆盖当前页面。不同提供者使用独立、非持久化会话。替换后宿主销毁旧页面，撤销协议处理器并清空会话数据。页面应释放监听、媒体、字体与动画资源。

### 安装与更新进度

1. 先通过 `onCommand` 订阅 `type: 'install'` 的命令，再调用 `installPlugin`、`updatePlugin` 或 `installSource`。成功入队后，`HomeActionResponse` 返回 `{ ok: true, job: { id, name } }`。此时显示等待或安装中。`job` 是可选字段，例如插件已经安装时，`installPlugin` 可以直接返回 `{ ok: true }`。
2. 拿到 `job` 后按 `command.jobId === response.job.id` 匹配任务。`pluginId` 可能缺省，`name` 只用于展示。进度与阶段文字可用 `progress` 和 `step` 展示。
3. 收到 `done` 或 `error` 后结束对应任务的忙碌状态。失败时显示原因。用 `refresh({ reason: 'boot' })` 重读目录，按插件 ID 核对安装状态与版本后更新卡片。

## 资源与页面隔离

生产首页使用 `enest-home://surface/<entry>`。会话仅提供自身入口、脚本、样式与静态资源；拒绝其它 HTML 导航、iframe、后端源码、任意 `file:`、完整 `enest:` 协议与外网连接。内置首页仅允许同源静态搜索 Worker，不允许 blob Worker 或动态代码执行；第三方首页保留禁止 Worker 的 CSP。入口与资产在读取时重新做 canonical 路径校验，不能用符号链接逃逸资源根。内置首页开发模式仅额外允许宿主指定的精确 loopback 开发 origin 与同源 HMR WebSocket，插件首页不继承这项开发例外。

跨插件公开资源只使用宿主给出的 `enest-home://catalog/<pluginId>/icon`、`readme`、`screenshot/<index>`。宿主按开发实例、已安装包、远程市场的顺序为整个条目选择同一来源。调试插件通过开发者控制台加载，源码预览将 `assets/` 映射到 `public/assets/`。远程官方市场素材由宿主限时限量读取、校验类型并缓存。README 相对图片仅可映射到同插件声明的截图。`packageSize` 是最终插件包的字节数，缺失时省略。

默认首页按目录数据展示第三方插件。图标缺失或加载失败时使用字形或名称首字。截图按声明顺序尝试，全部不可用时使用插件图标，保留名称、作者或分类等信息。主题插图只作装饰。安装或升级后资源地址可能相同，应按当前来源和版本重新加载，地址需原样使用。

用户明确导入的背景与当前使用字体通过 `enest-home://appearance/media/<opaque-id>`、`font/<opaque-id>` 提供。`snapshot.resources.fonts` 只包含 family 与受控 URL，不返回文件名、本地路径或整个自定义字体列表。主题/profile 全量数据、诊断、凭据和任意宿主原生入口都不跨首页桥接。

资源白名单及 IPC fixture 测试不是原生验收替代品。发布前仍须在真实 Electron 中验证首页隔离、弹层遮挡/焦点恢复、离线首启、崩溃/超时成对回退，以及隐藏停帧和资源释放。

## 文件检索入口

在「设置 → 通用」开启「文件搜索」后，首页和 Quick 就能按名称查找本机文件和文件夹。此功能默认关闭，与 Anything 插件独立。关闭时，宿主取消正在执行的查询并清空文件名缓存。

混合搜索单独列出最多 3 个文件。文件结果不参与应用排序，稍晚返回时也不会改变当前回车目标。选择「文件」可查看更多结果、打开文件或定位到所在目录。

macOS 使用 Spotlight，Windows 使用 Windows Search，Linux 使用可用的 LocalSearch、Tracker 或 Baloo。系统搜索不可用或已选过备用目录时，通用设置会显示「备用目录」。系统搜索不可用时，宿主只在用户选定的目录中按需检索名称，不扫描全盘或读取正文。插件、MCP 工具和第三方主题无法直接查询宿主的文件索引。

第三方 Workspace 可检查 `getConfig().fileSearchEnabled`，从真实点击或按键调用可选的 `enestHome.openFileSearch()`；Quick 主题可根据 `snapshot.fileSearchEnabled` 提交 `{ type: "open-files" }`。宿主展示文件结果并处理打开、定位，不向主题传递路径、查询接口或文件句柄。不得在初始化、定时器或恢复时自行呼出。
