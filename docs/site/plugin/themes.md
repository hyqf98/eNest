# 主题包与动态设置标准

宿主随包提供一套「eNest 默认主题」（`enest.builtin / default`，含浅色与深色两种模式），其余外观通过插件扩展。首次启动直接显示开屏，同时准备首页。后续启动恢复有效的主题选择。第三方主题可在设置 → 主题中安装后切换。

## 宿主与主题的边界

- 宿主提供主题选择、浅色/深色/跟随系统、恢复默认、持久化、资源导入、校验和跨窗口同步。
- 「设置 → 主题」上方的「主题配置」用于选择深浅模式、切换已安装主题。下方的「主题参数」显示当前主题名，按该主题的 `settings.groups[].fields` 展示可调项。
- 各主题分别保存首页布局、标签栏和透明度等设置。切回某个主题时恢复之前的选择。重置参数会将当前主题的所有设置恢复为默认值，包括导航和透明度。
- 宿主管理会话、窗口几何、受控动作与安全入口。主题可通过 [chrome](chrome.md) 标准替换允许的导航呈现。
- 字段类型决定默认表单控件，`binding` 决定语义目标。宿主不按主题 ID 写 `if/switch`，也不将主题脚本或 CSS 选择器注入可信表单；需要不同设置 DOM 时使用可选的隔离 `settingsPage`。
- 字体导入属于 `font` 字段；图片/视频导入属于 `media` 字段。只有声明了字段才显示对应控件。
- 启动画面仍由同一主题 Profile 管理；默认主题恢复品牌背景、主题底色、自定义图片和透明度，不再读取另一套可写的通用外观设置。
- 设置只有一个宿主控制的容器。主题工作区通过 `openSettings` 请求进入；V2 主题可用 `settingsPage` 替换容器内的安全设置呈现，不能读取全量设置、替换原生安全入口或冒充全局导航。默认设置入口按宿主导航样式呈现：圆轨模式依次显示首页、插件会话与贡献入口、末尾头像设置按钮，不另显示左下角头像或设置按钮；头像与设置合并为同一入口。默认经典模式将同一头像设置入口放在左下角，不使用头像侧签隐藏样式。仅可信默认适配器可读取宿主缓存的登录头像，不加载远程 URL；未登录或图片不可用时显示人物占位或用户名首字。第三方 chrome 快照不包含账户资料。“设置”提示只在按钮悬停或键盘聚焦时显示。两种入口均为宿主原生视图，启动画面和原生模态期间隐藏。

主题包、首页贡献使用普通插件的开发、安装与发布流程。`main: "index.html"`、图标、README、截图等必需资产不变；不能以特殊 JSON 包绕过插件规范。

| 表面 | 主题可控制 | 宿主保留 |
|---|---|---|
| 主窗内容与业务插件 | 语义颜色、字体、背景、控件与动画参数；插件自行选择主题感知布局 | 业务会话和原生内容区 |
| 启动画面 | 同一 Profile 的声明式启动预设与允许的媒体、外观参数 | ready/路由 ACK、失败恢复与窗口可见门禁 |
| Quick | 隔离页面的输入/结果呈现、检索排序与提供者私有偏好 | 原始粘贴载荷、真实启动、手势校验和窗口尺寸上限 |
| Workspace / Chrome / 设置页 | 各自专用桥允许的数据呈现与动作 | 视图归属、真实导航、原生确认和安全入口 |
| 通知 | `notifications` 中受限的外观字段 | 内容与来源、关闭、计时与通知位置 |

主题控制外观不等于获得任意 CSS 注入、脚本执行或全量设置读取权。固定的原生几何、安全表面和平台材质回退属于宿主能力；不能把它们误当作每个主题都能替换的业务 UI。

## 源码内置主题包

`src/shared/theme/defaultTheme/package.ts` 使用标准 `contributes.themePacks / homePages` 同时声明默认主题与配套 Workspace，并受公共 manifest 类型和 canonical schema 约束；`builtinThemes.ts` 只把该声明提供给注册表。内置包由宿主编译和加载，不在插件仓发布，也不从可写的 `themes/registry.json` 读取；该文件只保存第三方主题注册数据。随宿主编译的 UI 位于 `src/renderer/themes/default/`：Workspace 通过独立 `home.html` 和受限 `enestWorkspace` 运行，Quick 通过同一可切换提供者契约接入，设置呈现位于 `settings/` 并使用可信默认适配器。这个源码内置适配器不向第三方页面开放主壳 `shellApi`。内置包是安装包内的保底主题贡献，不是需要用户安装或授权的业务插件，也不需要改动现有业务插件。

「设置 → 主题 → 主题参数」中，默认主题依次显示「首页与导航」「背景与配色」「背景透明度」「过渡与启动」「字体与字号」「尺寸与间距」「通知样式」。「背景类型」和「插件详情弹出」在各自的分组标题下单独成行，使用分段按钮选择。

- 「首页与导航 → 首页布局」提供空间悬浮桌面（`default`，默认）、立体玩具桌面（`toy`）和沉浸大屏（`cinema`）。还没安装插件时，首屏展示「推荐插件」。安装后在「我的插件」中管理。上下滚动或点右侧圆点可以在首屏和插件市场之间切换。切换背景动效时，首页沿用当前布局及其视差效果。见[默认首页布局](home.md#默认首页布局)。
- 默认配色为「暖色玻璃」（`macos-warm`）。默认主题通过 `palettes` 声明自己的配色，所有主题均可使用宿主的 `theme / dawn / mint / linen / peach / ocean / forest / ink` 共 8 种色板。见[自定义氛围配色](#自定义氛围配色)。
- 「尺寸与间距 → 市场最多列数」绑定 `layout.columns`，范围为 1–6，默认值为 6。用户保存的列数优先。实际列数随窗口宽度和当前布局可用空间调整。
- 「背景与配色 → 背景类型」提供无、渐变氛围、图片和视频。`background.kind` 另支持纯色（`color`）。选取图片或视频会切换背景类型并暂停画景。用户可以直接替换文件，切回渐变或无背景后恢复之前的画景。此时移除暂存的文件只清除文件引用。媒体填充方式 `fit` 为 `cover / contain`。
- `fonts.latin / cjk` 使用中英双槽，单独修改一槽时保留另一槽的主题默认字体；英文预设不夹带中文兜底。支持字体导入、删除和 0.9–1.3 字号比例；宿主固定字号通过 `--appearance-font-scale` 跟随比例，Quick 使用根字号对应的 rem，均不缩放窗口几何；普通插件仍使用 13px 基准。
- `splash.type` 支持 `brand`（品牌）、`none`（主题底色）、`image`（自定义图片）及 `paper`（纸页描线）。`paper` 是宿主提供的声明式预设，使用当前主题的颜色和标题字体，播放纸页、索引彩条和铅笔描线动画；无需也不允许主题脚本接管启动门禁。其它预设继续沿用统一背景动效编排；关闭动效后，显式启动图片优先于静态氛围色。所有预设都在首页 ready 与路由 ACK 完成后才交接，尊重系统减少动态效果；设置页可重播预览，预览期间隐藏原生 Workspace 和全局导航浮层。
- `splash.choreography` 让主题调整开屏的编排，不改渲染器、也不加载外部页面：`markStyle`（`inherit / fold / aurora / orbit / ripple / tunnel / none`，`inherit` 表示沿用背景效果声明的 logoStyle）、`exitStyle`（`fade` 退场淡出、`wipe` 向下擦出、`scale` 轻微缩小后淡出）、`subtitle`（标题下一行说明，≤40 字，缺省显示内置文案）、`tempo`（整段编排时长倍率，0.6–1.6，缺省 1）。开屏是启动第一屏，因此不允许声明 HTML 入口：额外加载会让首屏变慢，风险直接转成白屏。`choreography` 是整块对象，不能作为主题设置的 `binding` 目标。

Quick 小窗使用同一 `appearance-changed` 权威快照，隐藏时仍接收更新，首次懒加载先订阅再水合；不能在显示/复开时把旧 `general.animationLevel` 再写入 DOM。配色、字体、背景和内部圆角跟随主题，Quick 外框与输入条几何以及主窗专属 Tab 样式不互相套用。

这些设置都进入同一主题 Profile；`general.fontFamily`、`general.splashBackground` 等旧键仅作为迁移输入，不重新成为另一套实时设置权威。旧本地媒体经宿主转换为受控资源句柄，Workspace 只读句柄，不读取绝对路径。清除字体会同时复位引用该字体的 Profile 项，保留其它主题数据与不可变迁移备份。

### 画景与配色

新装或恢复默认主题设置后，动画强度为低，开屏和渐变背景保持静止。中、高档开启开屏动画和首页视差。所有档位都要等首页就绪、确认路由并完成绘制检查后才交接。

「主题参数 → 首页与导航 → 加载动画」控制插件启动、页面加载和任务进度，可选择小黄人（默认）或蓝色信使。低档使用慢速跑步和启动环，中、高档显示完整步态，系统开启减少动态效果时加载提示静止。软件开屏单独在「过渡与启动 → 启动画面」中设置。

主题可用 `select` 字段绑定 `{ target: 'animation', key: 'runner' }`，选项和默认值只接受 `sprout`（小黄人）、`courier`（蓝色信使）。使用 `presentation: 'cards'` 显示角色预览。已解析的外观快照通过 `animation.runner` 返回选择，旧宿主可省略。角色与动画强度分别保存。

在「主题参数 → 背景与配色 → 背景动效」选择画景，再把「首页与导航 → 动画强度」设为中或高即可播放。画景素材随宿主提供，可离线使用。低动画档、系统减少动态效果或关闭持续动画时保留静态画面和对应配色。

3 种首页布局共用「画景速度」滑杆，对应 `background.speed`，范围为 0.25–2，默认值为 1。向右拖动可加快画景。可随时预设速度，画景在中档或高档播放时生效。首页视差由动画强度控制。

| 动效 | 画面 | 默认主题的强调色（浅色 / 深色） |
| --- | --- | --- |
| 烟江行舟 `ink-ferry` | 远山、行舟与落篙时泛起的水圈 | `#122420` / `#e8f3ed` |
| 清明上河图 `qingming-bridge` | 燕子飞过虹桥，汴河货船轻摇，两岸亮起灯火 | `#795a37` / `#d7b483` |
| 青瓦听雨 `rainy-alley` | 红伞映在湿润的石板上，细雨从檐下滴落，乌篷船驶过石桥 | `#356966` / `#90c9bb` |
| 晴空海岸 `summer-coast` | 双色流星划过云峰，海鸟滑翔，近浪和远浪交错推进 | `#095ca7` / `#93d2ff` |
| 云海鲸歌 `cloud-whale` | 云鲸摆尾穿过浮岛上空，远处的灯塔与鲸背星纹相映 | `#585987` / `#c6b6e5` |
| 星环彼岸 `ring-horizon` | 碎冰沿星环移动，飞船从日冕下方掠过 | `#405b80` / `#d8b888` |
| 萤火之森 `firefly-forest` | 白鹿与水中倒影一同转头，萤火和蝴蝶在林间飞舞 | `#506542` / `#a4c9a9` |

默认主题按以下顺序取色。同一颜色有多个来源时，右侧优先：

```text
当前模式的基础色 → 生效画景的配色 → 用户保存的颜色字段 → 当前模式的颜色微调
```

画景只替换页面、卡片、文字、边框和强调色。切换画景不会覆盖用户手动选色。例如，用户在浅色模式指定了 `--accent`，换到「晴空海岸」后仍用指定颜色；深色模式未指定时用海岸的深色强调色。宿主按最终取色计算按钮文字对比色 `--accent-contrast`。第三方主题不套用默认主题的画景配色。

默认主题提供「关闭」和七幅画景。旧档案中的 `fold / aurora / orbit / ripple` 可继续显示，切换后可从当前七幅画景中重新选择。沿用旧动效、关闭动效（`none`）或使用图片、视频背景时，恢复用户保存的氛围配色。第三方 `backgroundEffects` 仍只接受 `preset` 或 `video`，不能提供画景图层或脚本。

## 主题样式台与主题切换

安装主题只登记主题包。打开其普通插件 Tab 用于查看组件样式，关闭或重新打开该 Tab 都不切换已选主题，也不会销毁仍在使用的配套首页。固定首页 Tab 与普通样式台 Tab 的生命周期不同。样式台应从自己的主题包声明读取预览数据，宿主快照最多用于跟随浅色／深色模式；不要为预览调用激活接口后再切回来。

## Quick 自绘页面 V1

在 V2 主题包顶层声明：

```json
{ "quick": { "version": 1, "entry": "quick/launcher.html" } }
```

入口是包内相对 HTML，最长 240 字符，只接受安全 ASCII 路径，不含 URL、点段、反斜杠或 `backend/runtime/node_modules/src/test/tests` 目录。入口和依赖必须随插件构建发布。该声明只随用户显式选择的主题生效；省略声明、页面错误或 8 秒内未就绪时回退内置 Quick，不影响已选主题与业务插件会话。

页面运行在 `sandbox="allow-scripts"`、不同源的隔离 iframe，通过宿主提前注入的 **`window.enestQuick`** 交互。没有普通插件 `enest`、`enestShell`、Node 或任意网络／文件访问能力。脚本、样式和资源使用本包相对路径；不能动态访问其它插件资源。主题能看到当次显示的搜索词、安全目录和插件搜索来源的显示文本，因此不要将此接口解释为不接触用户数据；宿主不公开应用路径、完整设置、其它主题历史、剪贴板载荷或原始启动请求；主题也不碰系统权限与亲手操作限制。目录包含稳定 opaque `stateKey`、别名、经过校验的内容匹配声明和宿主发布的图标字节，不再发布宿主计算的 `lastUsedTs/useCount/preferred`。使用次数、近期列表、关键词学习等模型应由提供者通过自己的私有状态实现，不应把这些数据发送到外部。

最小页面脚本（放入包内外部 JS 文件）：

```js
const api = window.enestQuick
const input = document.querySelector('input')
const results = document.querySelector('[data-results]')
const render = state => {
  if (document.activeElement !== input) input.value = state.query
  results.replaceChildren(...state.items.map(item => {
    const button = document.createElement('button')
    button.textContent = item.title
    button.ariaSelected = String(item.id === state.selectedId)
    button.onclick = () => api.action({ type: 'open', id: item.id })
    return button
  }))
  if (!state.plugin) api.action({ type: 'layout', columns: 3, height: Math.min(545, Math.max(248, document.body.scrollHeight)) })
}
input.addEventListener('input', event => {
  if (!event.isComposing) api.action({ type: 'query', query: input.value })
})
input.addEventListener('compositionend', () => api.action({ type: 'query', query: input.value }))
const offState = api.onState(render)
const offFocus = api.onFocus(({ selectAll }) => { input.focus(); if (selectAll) input.select() })
api.getState().then(render)
api.ready()
window.addEventListener('pagehide', () => { offState(); offFocus() }, { once: true })
```

`getState/onState` 提供 `QuickThemeSnapshot`，`onFocus` 请求输入框聚焦。`action` 支持 `query/composition/filter/results/select/open/expand/open-market/open-settings/open-update/refresh-apps/retry/hide/paste/input-clear/plugin-back/plugin-pin/plugin-focus/plugin-detach/layout/key`，完整参数以 SDK 的 `EnestQuickApi` 为准。结果 `id` 是当前目录有效的不透明句柄，不得持久化或用作应用路径；执行仍经过宿主校验。打开、隐藏、固定、`paste` 等动作需要当前真实鼠标或键盘输入（⌘V/⌘X 同样确认手势但不拦截按键），主题自行发送 `key` 不构成授权。`open-market` 打开桌面主窗插件市场，不在小窗加载市场。

`busy` 为真时，主题可给 `items` 中与 `openingItemId` 匹配的图标显示启动环。`selectedId` 表示键盘选中项，可能与点击的条目不同。旧宿主、全局操作或条目已移出列表时，`openingItemId` 可能缺失，此时可显示通用忙碌提示。进入插件后，加载提示跟随 `plugin.loading`。

`availableUpdateVersion` 是 **eNest 软件本身**已检测到的新版本号，下载中和下载完成后仍保留；为 `null` 或缺失（旧宿主）时不显示升级图标。主题可在输入框右侧显示入口，用户点击后调用 `action({ type: 'open-update' })` 打开主窗口的宿主更新对话框。读取快照不会发起联网检查；主题不接收发布说明、下载地址，也不能借此下载、安装或重启应用。

插件态的 `plugin.title` 是当前插件标题。宿主拖动手柄进入插件时即使用清单图标；隔离主题收到的 `plugin.icon` 是同一图片的 data URL，可能稍后到达，不含包路径。`plugin.glyph` 只表示插件通过 `ui.setIcon` 明确设置的替代字形。图片缺失或加载失败时使用通用插件标记，不截取标题首字。

要支持拖出插件，在输入条内预留一个边长为 `bounds.pluginGripSize` 的空槽，向 `layout` 附上 `pluginGrip: { x, y }`（槽左上角相对 iframe 视口的整数 CSS 像素，位置变化时重报）。宿主在槽内显示插件图标；悬停或键盘聚焦时原位显示六点，拖动可分离，点击也可分离。主题只指定位置，不能选择拖动目标或模拟手势。槽必须完整位于输入条内；省略 `pluginGrip` 的下一次 `layout` 可撤下手柄。旧宿主未提供 `pluginGripSize` 时不要留空或上报。标题仍可独立使用 `plugin-focus` 聚焦内容。

快照 `input` 描述宿主保管的粘贴上下文：`{ items: QuickImageContext[], hasText: boolean }` 或 null。`items` 最多 12 项，每项只含不透明 `id`、`kind`（image/file/directory）、展示元数据与不超过 64KB 的 PNG `thumbnail`（文件/目录为内置占位图）；图片原始字节与文件真实路径不进入主题。`action({ type: 'paste' })` 请求宿主读取系统剪贴板图片/文件并入上下文，成功与否以 `ok` 为准，最新上下文在随后的 `onState` 快照 `input` 中到达（没有新内容时保持原上下文）；`action({ type: 'input-clear', id })` 移除单项，省略 `id` 清空全部，同样经快照同步。目录中 `content.type` 为 `img`/`files` 的行只在对应上下文存在时命中；不接管检索的主题沿用默认策略的同一门控。成功启动时上下文由宿主直接组装进插件 `onEnter.input`，主题不经手启动载荷。

### Quick 提供者私有状态

`api.state.read()` 返回 `{ revision, value }`，`api.state.write(value, expectedRevision)` 原子比较 revision 后写入并返回新快照；首次读取为 `{ revision: 0, value: null }`。仅访问当前选中主题的 `source + packId` 命名空间，切换/重新加载后保留，来源卸载时删除。读取、写入自己的文档不需要点击授权；失效页面、换代次、修订冲突、非法值或持久化失败均拒绝，不能当作写入成功。冲突时重新读取并合并自己的模型，不要无限重试。

```js
const previous = await api.state.read()
const saved = await api.state.write({ schemaVersion: 1, favorites: [] }, previous.revision)
```

只接受 null、布尔、有限数字、字符串、稠密数组和普通 JSON 对象；禁止 `__proto__/constructor/prototype` 键、非 JSON 值、循环和自定义实例。深度最多 20、最多 10000 个节点，持久记录含 revision 外壳不超过 128KiB。`id` 每次目录重建可能改变；`catalog[].stateKey` 是跨重建/重启稳定的不透明身份，仅供存储关联，不能用于 `open`，也无法从中还原本地路径。

静态目录按原生 revision 缓存，名称、别名、已持久化启动条目变化时才更新；普通 query 变动不重建目录描述符。宿主与隔离 iframe 之间增量传递目录，但 `getState/onState` 的 V1 API 仍提供完整、可变且互相隔离的快照，主题不需要理解内部 delta 协议。内置默认 Quick 的名称/拼音/多关键词索引与默认 Workspace 使用同一 Worker 实现；仅变更的索引行重新准备，最近使用与内容匹配由默认主题自身处理，不是宿主排序策略。

名称结果展示目录项的 `title`，不以命中词替换。静态功能的标题来自 `features[].title` 或[旧包回退规则](manifest.md#触发词与内容指令)。例如 `jt` 可命中「截图」，结果仍显示「截图」；同一别名命中不同功能时，各自保留标题和启动句柄。Quick 和首页的原生启动目录每项最多公开 100 个去重别名，不发布绝对路径、含控制字符或超过 256 个 UTF-16 码元的词。持久启动条目的声明上限仍是 32 个别名。只有显式触发词可消费下文，单独匹配展示名或自动派生的全拼、首字母不会改变启动参数。

### 文本触发词与启动参数

功能可在 `features[]` 声明 `input: { type: 'text', trigger: 'prefix' }`，表示接受“精确触发词 + 空白 + 正文”；`trigger: 'none'` 表示接受全文但不消费触发词。未声明 `input` 时，同一功能已有不含 `exclude` 的 `over` 文本声明会兼容启用前缀输入；普通名称指令、只有正则或媒体输入的功能不隐式启用。持久启动条目和实时 provider 的私有 payload 不受此规则影响。

安全目录通过 `textInput` 发布这项声明。默认 Quick 与默认 Workspace 将显式前缀命中放在普通名称匹配和查询偏好之前；匹配支持大小写、全角字符与多词别名，按最长匹配别名消费，必须保留非空正文。只输入功能名称、未以空白分隔或没有正文时，不会去掉名称。此能力不改变现有 Tab 导航与快捷键。

例如已声明文本输入的功能包含别名 `fy`，输入 `fy hello` 后，宿主重新核验所选功能和别名，交付 `onEnter.input = { text: 'hello', query: { raw: 'fy hello', trigger: 'fy' } }`；同一次启动的图片和文件上下文仍合并保留。前缀命中的旧 `onEnter.payload` 同时收到正文，便于只消费字符串 payload 的已有文本插件继续使用；未命中前缀时 payload 维持全文语义。原始输入和正文最多 4096 个 UTF-16 码元，正文保持原大小写与尾部空白。

第三方主题可以据此自行设计提示与排序，但只能提交原查询和当前不透明目录句柄；不能自行设置 `input.text`、`query.trigger`、私有 payload 或文件路径。参数由宿主从当前可信目录重新推导，不因主题显示的标题改变。插件是否自动执行、如何把文本同步到自绘控件或接管顶部输入，仍由插件自身实现；宿主不按插件 ID 注入业务行为。

成功完成宿主校验和原生启动后，快照 `opened` 提供 `{ sequence, stateKey, at, query }`；同一 sequence 的重发应去重。只有实际成功的应用/插件/原生入口打开或命令型 feature 的成功 handler 回执产生记录，失败、取消、返回、固定、Tab 不记录；命令执行完成不代表打开了一个窗口。提供者可据此维护自己的近期或偏好，宿主不替它决定计数、保留数量和查询学习规则。默认主题维护自己的最近 20 项与最多 100 个短查询偏好，内置默认首页共用该模型；旧 Quick 配置仍仅在可信默认适配器内解释，第三方不能读取或接管那份旧数据。只自绘呈现、不接管检索的页面继续使用默认检索及其私有模型，不代表能读取共享的默认历史。

上面的最小页面只替换呈现，兼容使用默认主题的检索策略。要接管检索，在 `state.catalog` 上执行自己的匹配、排序与分组，并提交当前版本的句柄投影：

```js
const chooseResults = state => api.action({
  type: 'results',
  catalogRevision: state.catalogRevision,
  queryRevision: state.queryRevision,
  items: state.catalog
    .filter(item => item.title.toLocaleLowerCase().includes(state.query.toLocaleLowerCase()))
    .slice(0, 60)
    .map(item => ({ id: item.id, group: 'matches' })),
})
```

该示例是最小名称匹配，实际主题可实现拼音、内容表达式、最近权重或推荐；内容表达式应在可终止的 Worker 中执行，不能阻塞输入线程。仅在目录／查询版本变化时重新提交，不能每次快照都提交造成反馈循环。首次有效 `results` 后，兼容默认策略停止发布，后续目录与通用插件来源变化仍通过快照到达该主题。未知、重复、过期句柄及过期版本的投影会被拒绝，投影最多 100 项；主题不能通过改标题、组名或顺序改变对应的原生启动目标。`query`、筛选和插件模式切换立即退役旧结果投影与动态来源授权；不必因此改变静态条目 ID，但旧查询结果不能继续执行。切换回默认主题不重造另一套查询状态。

原生宽度上限 720px、总高上限 545px，输入区 64px，业务插件内容区 480px；主题报告的 `layout` 列数限定 1–8，最终尺寸仍受屏幕工作区与宿主约束。业务插件模式中主题页面实际只占顶部 64px，不得替换业务插件 DOM。主题需保留输入法、光标与选区语义，输入法开始／结束使用 `composition` 同步，普通输入使用 `query` 同步。接管 `results` 后自行实现方向／Tab 选择并使用 `select`，Enter 可发送 `key` 或打开已选择句柄；旧呈现模式的方向／Tab 可委托 `key` 给默认策略。Esc、Cmd/Ctrl+K 和插件模式的 Cmd/Ctrl+Enter 由宿主保护。布局报告应仅在内容尺寸或列数变化时提交，避免状态更新反馈循环。

## 设置自绘页面 V1

在 V2 主题包顶层声明：

```json
{ "settingsPage": { "version": 1, "entry": "settings/preferences.html" } }
```

入口使用与 Quick 相同的安全相对 HTML 路径规则，必须随构建包发布。它只在用户当前选择的主题中生效；省略声明时使用源码内置默认设置页，页面失败或 8 秒内未 ready 时保留重试与可信原生设置入口，不改变用户主题选择。默认页的布局、专用组件、CSS 在 `src/renderer/themes/default/settings/`，壳设置控制器只负责提供者选择、容器、原生层切换与安全边界。

页面运行在不同源的 `sandbox="allow-scripts"` iframe，包内资源经独立 `enest-settings` 协议读取；没有普通插件 `enest`、完整 `shellApi`、Node、网络、文件、弹窗或子框架。唯一公开桥 **`window.enestSettings`** 提供 `ready/getState/onState/action`。快照包含安全外观、locale、分组与 `switch/select/number/color` 字段描述符，以及可请求进入的 `nativeSections`；没有原始设置键、账户、开发配置、敏感路径或其它插件的私有值。

字段描述符与原生默认页共用同一份呈现信息：`label`、`help`（说明文本）、`options[].description`（选项副标题）、`presentation`（控件形态偏好）、`disabled`（当前被其它字段锁定，应渲染成不可编辑，写入仍会被宿主拒绝）。快照另带 `presentation.layout`（`tabStyle/density/gap/contentWidth/columns/settingsTransition/detailTransition`）与 `presentation.splash`（`type/opacity`），供自绘页面按当前外观画预览；这些只是语义值，不含路径或凭据。`media`/`font` 类型字段不在快照中发布，媒体与字体导入始终走原生选择器。

写入使用 `{type:'set',fieldId,value}`，只能提交当前快照给出的不透明字段句柄；进入原生页面使用 `{type:'native',section}`，section 必须来自快照。两种动作都要求当前活动、聚焦页面中的真实原生一次性操作，合成事件或加载时自动写回不能获取许可。宿主重校 schema、值、当前主题、字段可见性与页面代次；主题必须等待结果处理失败，不维护第二份持久化真值。

其它插件的字段默认不向主题公开。仅对显式声明 `shareWithThemes: true` 的简单通用字段提供显示描述符，跨插件写入每次经过原生确认，确认后再次校验构建、归属、schema、当前值和活动状态。媒体/字体导入、账号、系统权限提示、系统路径、开发管理和性能采样仍由可信原生界面处理；自绘页面位于宿主设置导航下方，用户可直接切到「通用」「个人资料」「主题」等分区，点击主题名返回自绘页面。完整字段格式、生命周期与最小脚本见[插件自绘设置与窗口边界](settings-and-windows.md)。

## V2 契约

真实类型位于 SDK 的 `ThemePackV2`、`ThemeSettingsSchema`、`ThemeSettingsField`、`ThemeSettingBinding` 和 `ResolvedAppearance`。源码模板是宿主 `src/shared/theme/defaultTheme/package.ts` 中唯一的默认主题；复制结构时必须改为自己的来源和 ID，不能注册 `enest.builtin`。

| 字段 | 作用 |
| --- | --- |
| `schemaVersion: 2` | 完整外观协议版本 |
| `version` | 主题包修订号，正整数 |
| `id / name / description` | 稳定标识、展示名、说明 |
| `source` | 宿主按调用者/manifest 绑定，保留大小写 |
| `mode / tokens` | V1 兼容声明；V2 实际值以两套 `variants` 和宿主模式选择为准 |
| `variants.light / variants.dark` | 两种模式的颜色、字体、控件、背景、布局与动画 |
| `settings` | 动态表单 Schema，自定义参数及其合法范围 |
| `palettes` | 可选，本主题额外声明的氛围配色；id 不得覆盖宿主内置 |
| `home` | 可选配套首页引用；不声明时使用默认首页 |
| `quick` | 可选 `{ version: 1, entry: "quick/launcher.html" }`，在隔离沙箱内自绘 Quick 小窗口；省略或加载失败时使用内置界面 |
| `settingsPage` | 可选 `{ version: 1, entry: "settings/preferences.html" }`，在隔离沙箱内渲染安全设置描述符；原生安全入口不随主题替换 |

每个 variant 都包含：

```ts
const light = {
  tokens: { '--bg': '#f7f4ed', '--surface': '#fffdf8', '--text': '#302c25', '--accent': '#96613e' },
  fonts: { body: '"Avenir Next", "PingFang SC", sans-serif', heading: 'Georgia, "Songti SC", serif', mono: '"SF Mono", monospace', scale: 1 },
  components: { controlRadius: 8, cardRadius: 14, panelRadius: 18, borderWidth: 1 },
  background: { media: null, effect: 'none', texture: 'none', intensity: 0.3, speed: 0.5, direction: 30 },
  layout: { variant: 'default', tabStyle: 'classic', tabOpacity: 1, tabAutoHide: false, density: 1, gap: 16, sidebarWidth: 280, contentWidth: 1040, columns: 3 },
  notifications: { layout: 'card', accent: 'stripe', radius: 14, borderWidth: 1, density: 1, shadow: 'soft' },
  animation: 'medium'
}
const dark = {
  ...light,
  tokens: { '--bg': '#1b1916', '--surface': '#25211c', '--text': '#f3ede5', '--accent': '#dfa674' }
}
```

`layout.variant` 标识当前首页的布局，由首页提供者解释。使用默认首页时，可选择它支持的 3 种布局。提供自有首页时，可自行定义标识并实现相应布局。`home.variant` 用于匹配 `homePages[].variants` 声明的首页入口，两者用途独立。

### 声明配置字段

把首页布局声明为 `select` 字段，绑定 `{ target: 'layout', key: 'variant' }`。选项值须以英文字母开头，仅包含英文字母、数字、下划线和连字符，最长 96 个字符。字段默认值和用户保存的值都必须在选项中。选中后，宿主按主题保存并通过外观快照同步到首页。

```ts
const settings = {
  version: 2,
  groups: [{
    id: 'workspace', title: '工作区',
    fields: [
      {
        key: 'homeLayout', label: '首页布局', type: 'select', presentation: 'cards',
        default: light.layout.variant, binding: { target: 'layout', key: 'variant' },
        options: [
          { label: '空间悬浮桌面', value: 'default' },
          { label: '立体玩具桌面', value: 'toy' },
          { label: '沉浸大屏', value: 'cinema' }
        ]
      },
      { key: 'accent', label: '强调色', type: 'token', default: '#96613e', binding: { target: 'token', key: '--accent' } },
      { key: 'gap', label: '内容间距', type: 'slider', default: 16, min: 0, max: 32, step: 1, binding: { target: 'layout', key: 'gap' } },
      { key: 'tabs', label: '标签页样式', type: 'select', default: 'classic', options: [{ label: '顶部标签', value: 'classic' }, { label: '左侧圆轨', value: 'orb' }], binding: { target: 'layout', key: 'tabStyle' } },
      { key: 'bodyFont', label: '正文字体', type: 'font', default: light.fonts.body, binding: { target: 'font', key: 'body' } },
      { key: 'media', label: '背景媒体', type: 'media', default: null, binding: { target: 'background', key: 'media' } },
      { key: 'motion', label: '动画强度', type: 'select', default: 'medium', options: [{ label: '低', value: 'low' }, { label: '中', value: 'medium' }, { label: '高', value: 'high' }], binding: { target: 'animation', key: 'level' } }
    ]
  }]
}
const pack = {
  schemaVersion: 2, version: 1,
  id: 'studio', name: '工作室', source: enest.getPluginId(), mode: 'system', tokens: {},
  variants: { light, dark }, settings
}
await enest.theme.register(pack)
```

示例是插件页面脚本，不是可单独发布的 manifest。正式分发建议把等价 JSON 放入 `plugin.json.contributes.themePacks`，宿主安装扫描时即可发现，首次开屏无需先打开插件。运行时 `register` 适合编辑器生成/更新主题，不会自动激活它，也不能用来写宿主设置。

### 界面语言与双语文案

配置字段的 `title`、`label`、`help`、`description` 以及选项的 `label` / `description` 由宿主原样渲染，宿主不翻译主题文案。界面语言为英文时，主题可以额外声明对应的 `*En` 英文字段；缺省时回退到中文字段，不会显示键名或空白：

| 中文字段 | 英文字段 | 位置 |
| --- | --- | --- |
| `name` / `description` | `nameEn` / `descriptionEn` | 主题包（主题卡名称与说明） |
| `title` / `description` | `titleEn` / `descriptionEn` | `settings.groups[]` |
| `label` / `help` | `labelEn` / `helpEn` | `settings.groups[].fields[]` |
| `label` / `description` | `labelEn` / `descriptionEn` | `fields[].options[]` |
| `name` | `nameEn` | `palettes[]` 自定义氛围配色 |

```ts
const settings = {
  version: 2,
  groups: [{
    id: 'workspace', title: '工作区', titleEn: 'Workspace',
    fields: [
      { key: 'gap', label: '内容间距', labelEn: 'Content gap', type: 'slider', default: 16, min: 0, max: 32, step: 1, binding: { target: 'layout', key: 'gap' } },
      { key: 'tabs', label: '标签页样式', labelEn: 'Tab style', type: 'select', default: 'classic', options: [{ label: '顶部标签', labelEn: 'Top tabs', value: 'classic' }, { label: '左侧圆轨', labelEn: 'Left orb rail', value: 'orb' }], binding: { target: 'layout', key: 'tabStyle' } }
    ]
  }]
}
const pack = { /* … */ name: '工作室', nameEn: 'Studio' }
```

英文字段与中文字段受同样的长度与字符限制（标题/标签 96 字符，说明 160–240 字符，包说明 300 字符），只做文案，不参与 `key`、`value` 或绑定校验。源码内置默认主题已为全部动态参数提供英文。

### 控件与绑定

| type | 用途 |
| --- | --- |
| `color` | 跨深浅模式共享的主题颜色参数 |
| `token` | 当前深浅模式的颜色微调，存入 `profile.colors[mode]` |
| `slider` | 有 `min/max/step` 的数字参数 |
| `switch` | 开关；`background.effect` 的开关启用/禁用 variant 自带的背景效果 |
| `select` | `options` 白名单选择，保留 string/number/boolean 类型；选项可带 `description`，选中后在字段下方显示该选项说明 |
| `font` | 字体栈选择及宿主字体导入 |
| `media` | 宿主选择并授权的图片/视频，`null` 使用主题材质 |

| binding.target | 允许的 key |
| --- | --- |
| `token` | `--bg`、`--surface`、`--surface-2`、`--surface-3`、`--text`、`--text-2`、`--text-3`、`--accent`、`--ok`、`--warning`、`--danger`、`--border`、`--border-strong`、`--link` |
| `layout` | `variant`、`density`、`gap`、`sidebarWidth`、`contentWidth`、`columns`、`tabStyle`、`tabOpacity`、`cardOpacity`、`marketCardOpacity`、`downloadOpacity`、`tabAutoHide`、`orbDock`、`settingsTransition`、`detailTransition` |
| `component` | `controlRadius`、`cardRadius`、`panelRadius`、`borderWidth` |
| `font` | `body`、`heading`、`mono`、`cjk`、`latin`、`scale` |
| `background` | `texture`、`intensity`、`speed`、`direction`、`effect`、`media`、`warmth`、`grain`、`scale`、`wash`、`kind`、`palette`、`color`、`opacity`、`fit` |
| `splash` | `type`、`media`、`opacity` |
| `animation` | `level` |
| `notification` | `layout`、`accent`、`radius`、`borderWidth`、`density`、`shadow` |

独立首页从 `snapshot.appearance.layout.variant` 读取当前布局。默认首页也将该值写入根元素的 `data-appearance-layout`。第三方首页可通过快照里的 `layout.sidebarWidth` 决定侧栏宽度。

下表列出主要样式变量，透明度字段见[背景透明度](#背景透明度)。主题只声明字段，不向宿主注入样式选择器。

| 字段 | 注入的 CSS 变量 | 影响的表面 |
| --- | --- | --- |
| `tokens.*` | 同名变量（`--bg`、`--accent` 等），另派生 `--accent-contrast` / `--accent-soft` / `--ok-soft` / `--warning-soft` / `--danger-soft` / `--link` / `--glow-color` / `--bg-dot` / `--border-dashed` | 全壳：卡片、文字、边框、按钮、图标 |
| `fonts.body / heading / mono` | `--font` / `--font-heading` / `--font-mono` / `--mono` | 正文、标题、代码与数字 |
| `fonts.scale` | `--appearance-font-scale`、`--font-size-base` | 全壳字号；设置页所有 `font-size` 都乘这个比例 |
| `components.controlRadius` | `--appearance-control-radius`，并重映射 `--radius-sm` | 输入框、下拉、按钮、分段控件 |
| `components.cardRadius` | `--appearance-card-radius`，并重映射 `--radius-lg` | 卡片、确认面板、通知卡 |
| `components.panelRadius` | `--appearance-panel-radius`，并重映射 `--radius-xl` | 弹层、面板 |
| `components.borderWidth` | `--appearance-border-width` | 控件与卡片的描边宽度（设置页的输入框、日志面板等同样跟随） |
| `layout.density` | `--appearance-density` | 目录页留白，以及设置页的控件高度、卡片内距、字段间距 |
| `layout.gap` | `--appearance-gap` | 目录页与首页的栅格间距 |
| `layout.contentWidth` / `columns` / `sidebarWidth` | `--appearance-content-width` / `--appearance-columns` / `--appearance-sidebar-width` | 目录页容器宽度、市场列数上限与侧栏宽度 |
| `background.*` | `--appearance-bg-effect` / `-texture` / `-intensity` / `-speed` / `-duration` / `-direction` / `-warmth` / `-grain` / `-scale` / `-wash` | 背景层与背景动效 |
| `notifications.*` | `--appearance-notification-radius` / `-border-width` / `-density` | 通知卡 |

### 背景透明度

默认主题在「设置 → 主题 → 主题参数 → 背景透明度」提供 4 个滑块。向右拖动会让底色更透明，文字和图标保持清晰。

这 4 项都声明了 `presentation: 'transparency'`。字段的 `min`、`max`、`default` 以及档案、外观快照和样式变量均使用**不透明度**。表单按 `(1 − 不透明度) × 100%` 显示透明度。例如首页插件卡片的滑块显示 18%，对应 `marketCardOpacity: 0.82`。

| 调整区域 | 布局字段 | 样式变量 | 不透明度范围（默认值） | 滑块范围（默认值） |
| --- | --- | --- | --- | --- |
| 首页插件卡片 | `layout.marketCardOpacity` | `--market-card-opacity` | 0.6–1（0.82） | 0%–40%（18%） |
| 设置卡片及内部控件 | `layout.cardOpacity` | `--appearance-card-opacity` | 0–1（0.2） | 0%–100%（80%） |
| 标题栏 | `layout.tabOpacity` | `--appearance-tab-opacity` | 0–1（0） | 0%–100%（100%） |
| 右上角下载与安装管理面板 | `layout.downloadOpacity` | `--download-opacity` | 0.8–1（0.92） | 0%–20%（8%） |

首页插件卡片和下载管理不能完全透明。设置卡片内的下拉框、输入框和日志面板通过 `--settings-inset-surface` 等变量跟随 `cardOpacity`，不改变首页插件卡片或下载管理的透明度。系统要求减少透明度或增强对比度时，默认主题可改用实色，不改写保存值。

拖动滑块时，当前页面即时预览。宿主保存后向各窗口同步，保存失败时恢复上次确认的值。第三方主题可按需声明这些字段，沿用普通滑杆时直接显示不透明度。

「背景与配色 → 背景不透明度」单独调整画景、氛围色或媒体本身。`background.opacity` 对应 `--appearance-bg-opacity`，范围为 0–1，默认主题取 0.85。这个滑块和「过渡与启动 → 启动图片不透明度」都直接显示不透明度。

### 导航与字段约束

`layout.settingsTransition`（`slide / fade / none`）和 `layout.detailTransition`（`pop / card / fade / none`）是可选的呈现参数，可在 variant 中声明，也可绑定为 `select`。内置默认主题的两项均为 `none`，设置页、设置标签和插件详情直接切换。选择 `slide` 时从窗口右边缘逐渐显现设置，背景不随页面横移；切换标签时标题和标签栏保持原位，正文按标签顺序从对应方向交接。插件详情选择 `card` 时从触发卡片展开，无来源时改为轻弹。两种过渡中，[独立首页](home.md#首页外观快照)只收到 `layout.detailTransition`。这些值不改变路由、窗口或动画强度；默认主题在系统开启「减少动态效果」时直接切换。

默认主题在「主题参数 → 首页与导航 → 标签栏样式」提供经典顶栏（`classic`）和悬浮圆轨（`orb`）。两者共享插件会话，圆轨模式仍保留窗口控制与拖拽区。当前主题可在 `variants` 中指定导航样式，也可绑定 `layout.tabStyle` 让用户选择。

拖动圆轨把手会写入当前主题中绑定 `layout.orbDock` 的字段。该字段只接受 `left` 和 `right`。换边时，宿主会检查字段是否已声明、可见、可编辑，且允许目标方向。

同一设置声明中，字段 `key` 和绑定目标都不能重复。最多 12 组，所有组共用 52 个字段的上限，每个 `select` 最多 12 项。`visibleWhen: { field, equals }` 只能引用已声明字段，不能使用表达式或循环依赖；引用与声明顺序无关，可以引用排在后面的字段。`help` 提供字段说明。

例如，默认主题根据 `tabStyle` 的值切换可见字段。选中经典顶栏时显示「自动隐藏标题栏」（`layout.tabAutoHide`），选中悬浮圆轨时显示「圆轨停靠」（`layout.orbDock`）。

`disabledWhen` 让字段保持可见，条件满足时暂停编辑，并保留已保存的值。可声明单个条件或 1–8 条条件组成的数组，任一成立即禁用。每条条件为 `{ field, equals, not? }`，`not: true` 表示取反。条件只能引用其它已声明字段。下面的示例允许随时选择媒体，使用图片或视频背景时禁用画景和速度，关闭画景时禁用速度。

```js
const mediaBackground = [
  { field: 'backgroundType', equals: 'image' },
  { field: 'backgroundType', equals: 'video' }
]
const fields = [
  {
    key: 'backgroundType', label: '背景类型', type: 'select', presentation: 'dropdown', default: 'gradient',
    binding: { target: 'background', key: 'kind' },
    options: [
      { label: '无', value: 'none' }, { label: '渐变', value: 'gradient' },
      { label: '图片', value: 'image' }, { label: '视频', value: 'video' }
    ]
  },
  {
    key: 'media', label: '背景图片或视频', type: 'media', default: null,
    binding: { target: 'background', key: 'media' }
  },
  {
    key: 'backgroundEffect', label: '背景动效', type: 'select', default: 'none',
    binding: { target: 'background', key: 'effect' }, disabledWhen: mediaBackground,
    options: [{ label: '关闭', value: 'none' }, { label: '晴空海岸', value: 'summer-coast' }]
  },
  {
    key: 'backgroundSpeed', label: '画景速度', type: 'slider', default: 1,
    min: 0.25, max: 2, step: 0.05, binding: { target: 'background', key: 'speed' },
    disabledWhen: [...mediaBackground, { field: 'backgroundEffect', equals: 'none' }]
  }
]
```

隔离设置页和圆轨拖动请求写入时，宿主会复核字段的可见性和禁用条件。如果存量配置同时选了图片或视频和动效，宿主按 `background.kind` 解析，优先使用媒体。切回其它背景类型后恢复原动效。

默认表单按声明顺序渲染分组和字段。全部为 `token` / `color` 的组显示色板网格。同组相邻的 `layout`、`component`、`notification` 滑杆合并为两列调节块。配色、画景和首页布局卡片按选项数分列，窄屏可横向滚动。首页布局卡片优先展示选项自带的 `preview`，缺省时使用静态布局示意。隔离设置页面可自行排列已发布的字段。

### 渲染提示与缩略图

默认通用表单的 DOM、控件行为、焦点顺序、无障碍标签、动效档位、即时预览、保存与回滚由源码内置默认主题实现，主题包可提供两类声明数据：想用哪种控件形态，以及每个选项想显示什么缩略图。这些提示不能夹带 HTML、CSS、脚本或 CSS 选择器。需要完全不同的设置布局时声明隔离 `settingsPage`，不能注入或篡改可信原生表单。

默认表单优先使用字段声明的 **`presentation`**。例如，显式指定 `dropdown` 时，即使选项带有缩略图，也使用下拉框。

| 值 | 适用条件 | 呈现 |
| --- | --- | --- |
| `segmented` | `select`，选项 1–5 个 | 横向分段按钮 |
| `dropdown` | `select`，选项至少 1 个 | 分组首个字段显式声明时，字段名和下拉框紧跟在分组标题后。其他位置使用普通下拉框 |
| `cards` | `select`，选项至少 1 个 | 带缩略图的卡片网格 |
| `slider-cluster` | `slider`，且 binding 有数值语义范围 | 与相邻同类滑杆合并成一个紧凑调节块 |
| `transparency` | `slider`，仅限 `layout` 下的 `marketCardOpacity`、`cardOpacity`、`tabOpacity`、`downloadOpacity` | 将不透明度换算为[透明度百分比](#背景透明度) |

值与字段类型或绑定不匹配时，注册失败并提示 `presentation does not fit this field`。

**选项级 `preview`** 决定卡片缩略图，两种互斥形态：

```ts
options: [
  { label: '晨雾', value: 'mist', preview: { kind: 'swatch', stops: ['#cfd8dc', '#eceff1'] } },
  { label: '丝绸', value: 'silk', preview: { kind: 'asset', src: 'assets/previews/silk.webp' } },
]
```

- `swatch` 的两个停靠色必须是安全画法，宿主渲染成 135° 线性渐变。
- `asset` 是本包 `assets/` 下的相对路径，扩展名限 `png / jpeg / jpg / gif / webp / svg`；宿主会改写成 `enest://plugin/<source>/assets/...` 再交给渲染层，主题不能直接填任意 URL。
- 同一选项同时声明 `swatch` 和 `asset` 会被拒绝（`cannot mix swatch and asset`）。
- 缩略图只对 `select` 字段有意义。`font` 字段永远渲染成下拉加字形预览，因此给字体选项声明 `preview` 会被拒绝（`preview is not rendered for font fields`），而不是静默丢弃。

省略 `presentation` 时，默认表单将带有 `preview` 的选项、`background.effect` 和 `background.palette` 显示为卡片。其余 `select` 在 5 项以内使用分段按钮，超过 5 项使用下拉框。

### 自定义氛围配色

`background.palette` 可以引用宿主内置的 8 套配色，也可以引用主题自己声明的新配色。声明写在 pack 顶层：

```ts
const pack = {
  // …
  palettes: [
    { id: 'studioGlow', name: '工作室暖光', css: 'radial-gradient(ellipse 80% 60% at 10% 0%, #d9b3a0 0%, transparent 62%), linear-gradient(160deg, #f6eee6, #e4cbb9)', swatch: 'linear-gradient(135deg,#d9b3a0,#f6eee6)' },
  ],
}
```

- `css` 是真正铺到背景上的画法，`swatch` 是设置页配色卡片的小样，省略时复用 `css`。声明过的配色即使字段没写 `preview`，也能在卡片上显示自己的小样，不会退化成占位符。
- 两者都只接受安全画法：长度 ≤1024，字符限字母数字与 `_#.,()% +-`，函数只能来自渐变、颜色空间与 `var/calc/min/max/clamp` 这组白名单。`url()`、`expression()`、尖括号、反斜杠和分号拼接一律拒绝。
- `id` 不能与内置的 `theme / dawn / mint / linen / peach / ocean / forest / ink` 重名，也不能在同一 pack 内重复。
- 只有声明过的 id 才能出现在 `variants[].background.palette`、字段默认值、`options` 和 profile 补丁中；未声明会被拒绝，避免存下一个渲染不出来的值。

数字的宿主边界：density 0.8–1.2，gap 0–32，sidebarWidth 220–440，contentWidth 640–1920，columns 1–6；font.scale 0.9–1.3；control/card/panel 圆角上限分别 24/32/40，borderWidth 0–6；强度、warmth、grain、wash 为 0–1，speed/背景 scale 为 0.25–2，direction 0–360。字段自己的范围必须在这些边界内，透明度字段按[对应区域](#背景透明度)校验。`tabStyle` 只接受 `classic / orb`；`tabAutoHide` 必须是布尔值，开启后整条标题栏收起到宿主保留的 8px 顶部唤出区，指针移入即恢复 36px 标题栏。插件和首页原生视图随之重排，但不得覆盖这 8px 热区。`animation.level` 只接受 `low / medium / high`。默认工作区的内容宽度直接对应容器最大宽度，默认 1520px，与原页面一致，不加隐藏偏移。

背景材质名称和布局标记是描述数据，不是执行任意 shader、CSS 或脚本的入口。默认首页渲染默认材质及通用参数；自定义首页可在自己的隔离页面实现新的材质。保留的 V1 `backgroundEffects` 是兼容协议，不再对应一套独立的设置选项卡。

### 通知样式

每个 variant 可选 `notifications`，省略时由宿主补齐安全默认。`layout` 支持 `card / compact / banner`，`accent` 支持 `stripe / icon / none`，`shadow` 支持 `none / soft / raised`；圆角 0–24、描边 0–6、密度 0.8–1.2。通过 `binding: { target: 'notification', key: 'radius' }` 等声明动态设置。

通知仍由可信原生 overlay 绘制，主题只控制这些经验证的样式值和语义颜色。它不能注入通知 HTML/CSS/JS，隐藏来源或关闭按钮，也不能改变内容、位置或计时策略。外观切换更新当前卡片变量，不重新创建卡片或重置剩余时间。位置是通用行为设置，不属于通知样式。

## 持久化、同步和迁移

主题身份始终是 `(source, id)`，不能只按短 ID 读写。每个主题的 profile 独立保存 values、分模式 colors 和 quarantined；Schema 升级后不合法/已删除字段进入隔离区，不直接应用，也不删除用户原值。注册与激活分离，停用或卸载来源后，主题与首页成对回退到默认主题，原 profile 保留。

主进程 `appearanceService` 是唯一外观权威：先校验和持久化，再广播 `appearance-changed`。renderer 不维护另一套字体/背景设置 store。各页面根据单调 `revision` 接收快照；主题切换不应重建编辑器、清空草稿、断开连接。系统减少动态效果和 FPS 限制只改变 effective 动画强度，不改写保存值。

过渡版 `warm`、已移除的内置主题和旧 `legacy-custom` 选择统一迁至 `default`。旧版本颜色、背景动效、氛围/媒体、双字体、字号、动画档、Tab 和开屏设置迁入默认 Profile 生效；旧 Profile、quarantine 和迁移备份保留，不重新展示旧主题。V1 注册/读取 API 为兼容保留；新主题必须使用 V2 才会出现在主题选择和动态设置中。

普通插件消费外观：

```ts
let revision = -1
const apply = appearance => {
  if (appearance.revision < revision) return
  revision = appearance.revision
  // 更新 token、布局与编辑器配色；不重建业务实例。
}
const off = enest.theme.onAppearanceChange(apply)
apply(await enest.theme.getAppearance())
addEventListener('pagehide', off, { once: true })
```

官方 PluginKit 的 `useAppearanceLayout` 接收同一快照，保留合法自定义 layout 标记。无需把新主题 ID 加进 PluginKit 的白名单。

## 配套首页与资源安全

在 `contributes.homePages` 声明完整工作区，再在 pack 中使用 `home: { source: 插件ID, id: 首页ID, variant: 声明的变体 }`。不提供 home 时，仍可使用默认工作区的目录、已安装和详情。自定义页面只收到 `enestWorkspace`（兼容别名 `enestHome`），不拥有 `enest`、`shellApi` 或设置入口；进入设置用 `openSettings` 动作请求宿主切换原生设置视图。宿主路由只有 `catalog/detail`，已安装是主题本地筛选；握手、ACK、描述符、可见性、崩溃回退及多入口构建见[主题工作区](home.md)。

资源只接受受控宿主导入或当前插件包内资产。不允许远程 URL、任意文件路径、跨插件私有资源、路径穿越或宿主 DOM 注入。主题可实现普通设置容器，不接管关闭窗口、原生确认、系统权限提示和恢复入口。每来源最多 8 个主题包，禁用/卸载按 source 回收。

## 发布前检查

以下是需要完成的检查项，不是本指南已完成目标平台验收的声明：

1. manifest 校验、SDK 类型和生成文档一致；首次扫描即可发现声明式主题。
2. 无配置的新安装直接加载源码内置主题和启动动画，首页 ready/路由 ACK 完成后进入；没有首启选卡或完成标记。设置中仍可切换已安装主题，失败保留已确认外观。
3. 主题 Tab 自动显示 Schema 字段，通用 Tab 无外观编辑器；保存/重启/恢复默认只影响当前 profile。
4. 浅深色、系统模式、字体/媒体/布局/Tab 样式同步主窗、Quick、独立窗、Orb 和主题感知插件。
5. 自定义首页完成 ready 握手；禁用/卸载/崩溃可回到默认首页，无原生层遮挡设置/选择页。
6. 隐藏停帧、减少动态效果、资源释放与业务草稿保留通过真实应用测试。

自由桌面（含其浮动画布）不属于主题标准。主题可提供[宿主文件检索入口](home.md#文件检索入口)，但不会收到系统文件结果。
