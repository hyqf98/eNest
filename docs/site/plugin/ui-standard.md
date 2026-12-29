# UI 集成标准

eNest 插件可以使用任意前端技术（HTML / CSS / Canvas / WebGL / 任意框架）绘制界面。壳子通过 `plugin.json` 的 `ui` 段统一管理：

- **插件条 chrome** — 标题栏下的工具条高度与形态
- **主题变量** — CSS 变量注入 + 运行时推送
- **背景透明** — 透出壳子壁纸 / 动效背景
- **配色偏好** — 强制 light/dark 或跟随壳子

宿主布局只有 `quick`（紧凑工具）和 `shell`（完整工作台）。独立窗口是挂载位置，不是布局。`getLaunchMode()` 读取当前布局，`onModeChange()` 只在布局改变时触发。

插件 **无需依赖壳子 DOM**，也拿不到壳子 React 树；集成面全部通过 `ui` 配置 + `enest.ui.*` / `enest.theme.*` API 完成。

---

## 配置一览

在 `plugin.json` 中声明（全部可选）：

```jsonc
{
  "ui": {
    "chrome": "none",             // none | minimal（default 已废弃，等价 none）
    "themeAware": true,            // 是否接收壳子主题注入与推送
    "background": "opaque",        // opaque | transparent
    "preferredColorScheme": "auto" // light | dark | auto
  }
}
```

| 字段 | 默认 | 说明 |
|------|------|------|
| `chrome` | `none` | 插件工具条形态：无条全幅 / 细条 28px。`default`（标准 48px）已废弃，运行时等价 `none` |
| `themeAware` | `true` | 壳子在加载完成后注入 CSS 变量，主题切换时推送事件 |
| `background` | `opaque` | `transparent` 时 WebContents 底色透明，可透出壳子壁纸 |
| `preferredColorScheme` | `auto` | 强制 light/dark，或跟随壳子与系统主题 |

缺省整段 `ui` 时，行为与上表默认值一致（`DEFAULT_PLUGIN_UI`）。非法枚举值在安装 / 加载时被归一回默认，不会导致安装失败。

> 源码：`src/shared/types/plugin/presentation.ts` → `PluginUiConfig` / `resolvePluginUi()`

---

## Chrome 模式

```text
┌──────────────────────────────────────┐
│  壳子标题栏（TITLEBAR 36px）           │  主窗示意，渲染层绘制
├──────────────────────────────────────┤
│  插件条                               │  minimal 28 / none 0（缺省）
│  （仅名称）                           │
├──────────────────────────────────────┤
│                                      │
│  插件内容（WebContentsView）          │  高度 = 窗口高 − 标题栏 − 插件条
│                                      │
└──────────────────────────────────────┘
```

| chrome | 插件条高 | 适合 |
|--------|----------|------|
| `none`（缺省） | 0 | 沉浸场景：游戏、看板、可视化、全幅 Canvas；插件页完全由插件自身渲染 |
| `minimal` | 28px | 需要更多纵向空间的界面：仅细条 + 名称 |
| `default` | — | **已废弃**：加载时被归一为 `none`（不再渲染名称 + URL 标准条），仅为兼容旧 manifest 保留枚举值 |

壳子布局插件区时会读取 `manifest.ui.chrome`，为 **每个已打开插件单独** 计算内容区边界。多插件并存时各自使用自身 chrome 高度。

上图是主窗结构，不是所有挂载位置的统一外框。Quick 有宿主输入区；插件一律以实际内容视口为准，不自行补宿主标题栏高度。

### 沉浸式布局检查清单

使用 `chrome: "none"` 时：

- [ ] 页面自身 `margin: 0`，根元素撑满
- [ ] 不要假设顶部还有 48px 安全区
- [ ] 若需要自定义头部，在页面内自己画，并预留窗口控制按钮避让（若有）

---

## 布局与挂载位置

宿主布局只有 `quick`（紧凑工具）和 `shell`（完整工作台）。独立窗口是挂载位置，不是布局。`getLaunchMode()` 读取当前布局，`onModeChange()` 只在布局改变时触发。

| 动作 | 布局与位置 |
|---|---|
| Quick 搜索 / 启动快捷键 | 通过统一启动器选择请求布局：显式目标优先，否则使用启动偏好（缺省 quick）；未适配时用 `views.default`。最终 quick 布局进入 Quick，其余布局进入主窗；已有常驻位置的普通 Quick 搜索见下行 |
| 普通 Quick 搜索再次打开已有独立窗口 | 未指定显式启动目标时，聚焦原位置并交付载荷，不迁移已有实例 |
| Workspace 目录、详情中的打开 / 首页搜索结果 | 同样走统一启动器，但显式请求 shell；未适配时仍按最终布局选择 Quick 或主窗，可将已有独立窗口移到该位置，不属于普通 Quick 搜索的原地聚焦分支 |
| 宿主主窗普通打开（`ShellOpenPlugin`） | 不走上述启动偏好解析；请求 shell 布局并在主窗打开，回退为 quick 布局时也留在主窗。已有独立窗口则原地聚焦 |
| 用户明确固定到主窗 / 拖入 Quick | 挂载到指定位置；布局选择 shell / quick，未适配则用 `views.default`，不再按回退布局改换目标位置 |
| 拖出独立窗口 | 保留原布局，不把所有独立窗口强制改成 shell |

`views.default` 仅用于未适配的目标。只声明 shell 的插件从 Quick 打开时在主窗呈现。

因此，不能仅凭按钮位于主窗就推断其打开策略。Workspace 的显式 shell 启动请求、宿主 `ShellOpenPlugin` 普通打开，以及固定/拖入等指定位置的迁移，是不同路径。相关实现分别位于 `homeDataService` / `pluginLauncher`、`shellHandlers` / `PluginHost.openPlugin` 和宿主 placement 控制器；插件不调用这些内部接口。

两种布局共用业务模型和运行实例。迁移不重载页面；不要在每次布局变化时重建连接、后台任务或编辑器。

壳子负责原生窗口、输入条和插件内容区边界。插件拥有自己的页面、搜索、滚动区域、断点和宽高设置；壳子不注入插件内部布局，也不会缩放整张页面。

### 感知布局模式

- URL query 携带 `?mode=quick|shell`（与 `?pid` / `?code` 并列），插件首个脚本可同步读取——但这只是**初始值**。
- 运行时以 `enest.getLaunchMode()`（当前值）与 `enest.onModeChange(cb)`（订阅变更）为准；模式变化同时经 `mode-change` 事件推送。
- `onEnter` 载荷也带 `mode: 'quick' | 'shell'`；不要依赖每次迁移重新进入业务。

```js
function applyMode(mode) {
  document.documentElement.dataset.mode = mode // 紧凑 / 完整
}
const offMode = enest.onModeChange(applyMode)
applyMode(enest.getLaunchMode())
enest.onDestroy(offMode)
```

模式由入口与已声明布局共同决定；CSS 容器查询处理当前模式内的宽度变化，不能仅用宽度推断入口。

`@enest/plugin-kit` 将 `kit.mode` 同步到 `data-mode`，提供 `.quick-only` 与 `.shell-only`。插件可通过 `kit.onMode(cb)` 订阅变化。

Kit 默认增强 `<select>`。短弹窗、可滚动表单等无法容纳下拉菜单的区域，可在创建控件时使用 `<select data-pk-native>` 保留系统选项菜单；标签、键盘导航和表单校验仍使用原生行为。

`await enest.ui.openInShell()` 将调用插件的现有视图移到主窗口，不新建实例、不重连，也不重放查询。它请求 shell 布局；未适配时保留 manifest 默认布局，因此不能以调用成功推断 `getLaunchMode()` 必为 shell。使用同一个会话与编辑器 model，分别保存各布局自己的呈现偏好。`ResizeObserver` 负责在迁移后重新布局终端和编辑器。

### 编辑区焦点与快捷键

使用 `enest.ui.setInputContext('terminal' | 'editor' | 'overlay' | 'workbench')` 声明当前焦点用途。终端、编辑器和临时选择列表优先处理自己的按键，壳子不会抢走 Esc、Ctrl/Cmd+K 或 Ctrl/Cmd+Enter。只有 `workbench` 上下文保留 Quick 的全局搜索、关闭和固定快捷键。中文输入组合期间不拦截。`enest.ui.focus()` 聚焦当前插件；返回全局搜索使用 `enest.ui.focusSearch()`。

工作台与轻工具的快捷键、默认参数等业务偏好放在插件 UI 的可见设置入口，用插件私有存储保留，不借用 `openSettings` 打开壳设置。已有快捷键注册仍走对应的宿主 API，不能用普通偏好写入代替系统注册。

需要在壳设置中公开插件页面时，第三方插件仍可选用 `contributes.settings[].items`，例如 `{ "key": "workbench", "type": "page", "label": "工作台与快捷键", "entry": { "code": "settings" } }`；插件用 `onEnter` 处理 `code === 'settings'`。这不是官方工具自己的设置入口所依赖的机制。

轻工具可以显式导入 `@enest/plugin-kit/tool-settings` 和 `@enest/plugin-kit/tool-settings.css`，调用 `createToolSettings(React, UI)`（`UI` 为插件自己的标准控件模块），使用 `SettingsFrame` 和 `SettingsGroup`，并在工具栏用 `SettingsGear className="pk-set-inline"` 打开。设置应与实际工具行为对应；窄窗中正文可滚动、关闭操作可达，关闭时焦点返回入口。

### 本地文件与原生拖出

`enest.localFiles.pick()` 打开以当前插件容器为父窗口的选择器；`fromDrop([...event.dataTransfer.files])` 将真实磁盘文件转换为插件私有句柄。之后使用句柄 ID 访问所选内容，禁止把远程路径用作本地文件路径。

拖出必须分两步：先准备真实的本地文件并获取 `exportId`，再在用户 `dragstart` 中调用 `enest.localFiles.startDrag(exportId)`。本地文件用 `prepareDrag({ handleIds })`，SSH 远程文件用下载准备接口。`dragend` 调用 `endDrag()` 释放失焦保护。句柄与导出记录随插件运行实例清理。

### 内容区尺寸

```jsonc
{
  "window": {
    "width": 760,
    "height": 400,
    "minWidth": 480,
    "minHeight": 240
  },
}
```

Quick 默认呼出显示两行常用项，总高 248px；输入搜索后也先显示实际网格的两行匹配项，跨分组累计行数，超过部分通过「更多 N」展开并可收起。查询或类别改变时收起，同查询的增量结果不打断已展开状态；键盘选择只操作当前可见项。搜索随折叠/展开后的内容调整高度，最多 545px。进入插件后才统一展开为 720 × 545px：输入区 64px、内容区 480px、底边 1px。插件实际视口为 718 × 480px；屏幕工作区不足时整体缩小。manifest 的 `window.width` / `height` / `minWidth` / `minHeight` 保留兼容，不改变 Quick 外框。

- `await enest.ui.resize({ width, height })`：保留兼容调用及参数校验，支持只传高度；不改变 Quick、主窗或独立窗尺寸。
- `await enest.ui.setHeight(height)`：与 `resize({ height })` 等价，调用成功不改变固定视口。
- 两个接口都不需要声明或授权，单位均为 CSS px，参数必须是正有限数。
- 显示器空间不足时，插件应响应实际 viewport 大小并自行滚动。不要假定 Quick 永远是 720px 宽，也不要假定同一入口只能在小窗运行。
- 壳子不根据 `body.scrollHeight` 撑大窗口。内容很长时使用内部滚动；需要更大空间时，提供固定到主窗入口。

### 各布局共用的响应式约束

```css
html, body, #app { width: 100%; height: 100%; margin: 0; }
* { box-sizing: border-box; }
#app { display: grid; grid-template-rows: auto minmax(0, 1fr); }
.content { min-width: 0; min-height: 0; overflow: auto; }
.items { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); }
@media (max-width: 640px) {
  .optional-sidebar { display: none; }
}
```

Canvas / 图表应监听实际内容区的 `ResizeObserver` 或 `resize`，不依赖窗口外框推断尺寸。

没有搜索、导航或状态内容的顶栏，不为纯操作单独占一行。常用操作贴近输入或结果标题，低频操作放进该区域自己的「更多」；只在操作对象存在时显示依赖它的操作。小窗应回收实际内容高度，不把整排按钮移到另一行，也不遮挡内容或裁掉键盘焦点。

行级右键菜单应有同位置可见、可聚焦的入口（如行尾「⋯」），且复用相同操作和目标；不要只靠悬停或右键。常规监测和列表浏览不把危险动作设为普通点击，显式操作命令可保留直接入口，但不能绕过确认或取消。

```js
// 需要更大工作区时，将已有插件视图固定到主窗。
async function expandWorkspace() {
  await enest.ui.openInShell()
}
```

### 加载与任务进度

官方插件使用 `@enest/plugin-kit/style.css` 自带的加载样式。只需加载反馈的独立页面可单独导入 `@enest/plugin-kit/loading.css`，构建时保留相对引用的 `sprout.svg` 和 `runner.svg`。主题感知页面的根元素通过 `data-runner` 跟随加载角色，默认使用小黄人（`sprout`）。

- 内容区等待时给容器设置实际可用高度，用 `<div class="pk-loading-state" role="status">正在加载…</div>` 居中显示跑步小人、进度条和文字。保留内容的刷新可用 `span.pk-loading-state.is-compact`，图标按钮可用 `span.enest-runner`。等待结束后切换到结果、空态或错误提示，移除加载节点。
- 已知进度时给 `.enest-progress` 设置 `--enest-progress`（如 `42%`）、`role="progressbar"`、可读名称和对应的 `aria-valuenow`（如 `42`）。带文案的整页提示可用 `.pk-loading-state[data-determinate="true"]` 和相同的进度变量。暂停时给进度条设置 `data-paused="true"`。
- 总量未知时直接使用默认的加载提示，或给 `.enest-progress` 设置 `data-indeterminate="true"`，省略百分比和 `aria-valuenow`。系统开启减少动态效果时使用静态提示。

### Quick 主题表面与搜索空态

业务插件仍只渲染自己的内容区域。主题插件可在 `ThemePackV2.quick` 声明隔离的自绘搜索栏、结果和装饰页面，专用 API 是 `window.enestQuick`，不是普通插件 `enest.quickInput`，也没有完整 `shellApi`。原生宽高与业务视图边界归宿主；加载失败回退内置页面，详见[Quick 自绘页面 V1](themes.md#quick-自绘页面-v1)。

全局搜索在插件和本机应用均无匹配、搜索阶段结束且无已报告错误时，提供「去插件市场」入口。按钮打开桌面主窗当前主题的插件市场目录并收起 Quick，不在小窗嵌入市场；分类过滤、输入法组合与搜索失败不能伪装成确认无结果。

### Quick 交互与键盘

输入条始终属于壳子。嵌入插件后，在顶部输入新的全局关键词会先退回搜索结果；插件自身的内容搜索应放在插件页面里。

| 操作 | 行为 |
|------|------|
| `Esc` | 退出插件，回 Quick 列表；再次按下隐藏 Quick |
| `⌘Enter` / `Ctrl+Enter` | 固定到主窗，同一 WebContentsView 迁移，状态保留 |
| `⌘K` / `Ctrl+K` | 回到顶部全局搜索框并选中已有搜索词 |
| 点击输入条返回按钮 | 回到 Quick 列表 |

插件内容获得焦点时，以上键盘约定由主进程拦截。插件自定义快捷键应避开这些组合。插件在 `onOut` 中暂停动画、轮询，在可重入的 `onEnter` 中恢复。

---

## 主题变量

### 注入方式（三种）

**1. 自动注入（推荐）** — `themeAware: true` 时：

- 插件页 `did-finish-load` 后壳子 `executeJavaScript` 向 `document.documentElement` 写入 CSS 变量
- 壳子设置页切换主题、系统主题变化（`mode: system`）、主题包切换时 **再次注入**，并 IPC 推送变更

**2. 协议 CSS（首屏兜底）**：

```html
<link rel="stylesheet" href="enest://plugin/<插件id>/__enest_theme.css" />
```

由主进程按当前主题动态生成，适合首屏防闪烁；运行时仍应监听 `onThemeChange`。

**3. JS API（动态 / Canvas 用）**：

```js
const { mode, tokens } = await enest.theme.getTokens()

const off = enest.ui.onThemeChange(({ mode, tokens }) => {
  // 更新 Canvas 取色 / WebGL uniform / 自绘 UI
})
```

### 主题变量完整列表

下表是基础兜底色。默认主题的七幅画景各有浅色、深色配色，用户手动选色优先。插件直接使用宿主给出的颜色，不按画景名称写死色值。实心按钮的底色取 `--accent`，文字和图标取 `--accent-contrast`，不要固定为白色。次要操作用表面色与边框，危险操作仍用 `--danger`。见[画景与配色](themes.md#画景与配色)。

| 变量 | 含义 | light 兜底 | dark 兜底 |
|------|------|-----------|-----------|
| `--bg` | 页面背景 | `#f6f6f4` | `#17191b` |
| `--surface` | 卡片 / 主表面 | `#ffffff` | `#202326` |
| `--surface-2` | 次级表面 | `#eeefed` | `#292d31` |
| `--surface-3` | 浮层表面 | `#e5e7e4` | `#33383d` |
| `--border` | 常规边框 | `rgba(41,44,46,0.08)` | `rgba(242,243,243,0.09)` |
| `--border-strong` | 强边框 | `rgba(41,44,46,0.16)` | `rgba(242,243,243,0.16)` |
| `--text` | 主文字 | `#292c2e` | `#f2f3f3` |
| `--text-2` | 次级文字 | `#666c70` | `#adb3b8` |
| `--text-3` | 弱化文字 | `#82888b` | `#7e878f` |
| `--accent` | 强调色 | `#bd542b` | `#e98654` |
| `--accent-contrast` | 实心主按钮的文字与图标色 | 按最终底色计算 | 按最终底色计算 |
| `--ok` | 成功色 | `#318469` | `#77bfa4` |
| `--ok-soft` | 成功色淡底（自动派生） | `color-mix(in srgb, --ok 12%, transparent)` | `color-mix(in srgb, --ok 16%, transparent)` |
| `--warning` | 警告色（需注意但不阻断） | `#a86a12` | `#e0b25f` |
| `--warning-soft` | 警告色淡底（自动派生） | `color-mix(in srgb, --warning 12%, transparent)` | `color-mix(in srgb, --warning 16%, transparent)` |
| `--danger` | 危险色 | `#c54f46` | `#e79589` |
| `--link` | 链接色 | `#bd542b` | `#e98654` |

> 基础色以 `src/shared/theme/presets.ts` 的 `THEME_TOKEN_PRESETS` 为准；实际值由活动主题 variant 与 Profile 解析为同一 `ResolvedAppearance`，插件不自行叠加旧 overrides。`--accent-soft` / `--ok-soft` / `--warning-soft` / `--danger-soft` / `--link` / `--glow-color` / `--bg-dot` / `--border-dashed` 为派生 token（`resolveThemePalette`，soft 比例 light 12% / dark 16%）。

注入时还会设置：

- `document.documentElement.dataset.theme` = `"light"` | `"dark"`
- `color-scheme` 与之一致（影响表单控件原生外观）
- 主题感知插件注入与主壳同源的滚动条样式，轨道、滑块和悬停颜色随 `--surface / --text-3 / --accent` 等语义变量变化；不需要插件自行复制固定浅色或深色滚动条。横向滚动同样适用，显式隐藏的标签栏和轮播滚动条继续隐藏。

### 控件尺寸与对齐

使用 `@enest/plugin-kit` 和同步的 `src/ui` 控件。同一工具栏使用同一档高度，图标在方形按钮内居中，文字与输入框沿同一条中线排列。只显示图标的按钮也要有可读名称和操作提示。

| 场景 | 控件高度 | 图标宽高 |
| --- | --- | --- |
| 行内操作、紧凑工具栏 | `--pk-control-size-sm`（24px） | `--pk-icon-size-sm`（14px） |
| 普通工具栏与表单 | `--pk-control-size`（28px） | `--pk-icon-size`（16px） |
| 主要操作 | `--pk-control-size-lg`（32px） | `--pk-icon-size-lg`（18px） |

控件圆角使用 `--pk-control-radius`，随主题变化。相邻图标、组内操作、组间、内容边距分别从 `--pk-space-1` 到 `--pk-space-4`（4、8、12、16px）中选用。小窗口优先将次要操作收进菜单，不挤压图标或遮住保存、关闭等操作。

### 开发工具工作台

SSH 与中间件继续在自己的样式入口导入 `@enest/plugin-kit/paper-workbench.css`。`html[data-paper]` 的 `paper`、`cream`、`dark`、`board` 分别对应白纸、米黄、深色和黑板；`auto` 是跟随明暗的偏好，不是第五套配色。共享样式用系统中文字体与等宽数字区分界面和数据，不加载展示字体。终端 ANSI、代码高亮和协议标识仍由各插件定义，不随通用强调色重写。

左右卡片的外边距用 `--wb-frame-inset`。桌面并排的工作区和设置目录统一留 `--wb-frame-gap`（6px），露出同一画布底色。可拖宽时让分隔条占用这段间距，不在其两侧再叠加 `gap`；侧栏隐藏时同时收起分隔条。窄窗或 Quick 改为抽屉、上下导航时不保留空列。导航和数据区分别用 `--wb-card-nav` 和 `--surface`；`--wb-rule` 用于结构分界，`--wb-field-border` 用于输入，行悬停和选中分别用 `--wb-row-hover`、`--wb-selection`。数据密集页不加纹理或硬投影。只读、耗时和告警放在对应的连接、结果或终端旁，不为已保存连接数单独占一行。

中间件的主导航使用 `.wb-toolrail` / `.wb-toolrail-button`，入口从左栏顶部排列，设置不另占底栏。点击「连接」是查看连接列表，不是创建连接或会话；空列表也不弹表单。「新建连接」和「新建查询」作为独立操作。切换到设置再返回应保留原有标签与草稿。

数据库完整桌面窗口只跟随 eNest 的浅色、深色与强调色，不提供纸面主题选择，也不读取或迁移旧的纸面偏好。左上角固定图标栏放置工作入口、连接、工作标签、助手与历史、资源，设置放在底部。图标栏旁只显示当前工具的列表：连接显示搜索和连接树，工作区显示纵向标签，助手显示会话列表；原来的右侧常驻工具条移除。Quick 保持现有紧凑结构，只跟随宿主的基础颜色、字体和控件样式。

完整桌面窗口使用一条连续的单一工作底面。编辑器与数据表格保持不透明；导航、工具栏、状态栏、菜单、弹窗和按需侧滑面板由插件内部绘制玻璃表面，使用模糊、边缘高光和柔和阴影。大面积控件容器不再叠放第二层白色卡片：结构页的字段、索引和关系共用一条左边线，数据区只保留分隔线和行状态。正文以 13px 为基础，辅助文字不小于 12px，控件与数据行按同一高度轴对齐，表格行高约为 36px。新增玻璃效果不要求宿主提供原生透明窗口或新的外观接口。

长任务在主区标签中完成并保留草稿，包括连接配置、表设计、导入、数据比较、历史、助手、资源和设置。确认、命名和简短输入使用弹窗；待提交变更、语句预览、复杂字段与代码提示使用贴近触发元素的侧滑面板；菜单从触发位置展开。关闭标签前检查运行中的任务和待提交写入。

主要操作常驻当前上下文，低频操作随指针悬停、键盘聚焦、选中对象或右键出现。对象树、结构字段、索引、关系、结果单元格和列头使用同一套右键命令；键盘可通过 `Shift+F10` 或菜单键打开同一菜单，关闭后焦点回到触发元素。只隐藏入口，不降低权限、事务或危险操作确认规则。

玻璃只用于窗口外框、导航与浮层，不逐行应用到滚动表格。插件需要支持系统的减少动态效果、降低透明度和增强对比度偏好：减少动态时去掉缩放、位移与回弹，降低透明度时切换为不透明表面，增强对比度时加强文字、边界、焦点和状态图标。窗口变窄时可以收起或覆盖第二列；宿主标题栏、窗口按钮和系统菜单保持原样。

助手主区与可复用浮层只订阅同一会话的 A2UI 控制器，不创建第二个处理器。调用 A2UI 的结果直接落在消息底面上，不重复加卡片边框；`DbTable` 继续承担只读分析表格，不接管可编辑结果网格的虚拟滚动、事务变更和分页。只读预览可以显示待确认内容，写操作确认仍必须回到原助手会话完成。

从工作台向助手转交上下文时，调用方明确给出连接、来源和内容，默认插入草稿，只有“解释错误”“分析结果”等明确动作才立即发送。附件进入模型前按类型限额并移除凭据；连接绑定以附件为准，不能发送时悄悄换成当前连接。助手忙碌时保留草稿，不打断当前回答，也不自动继续危险确认。

驱动结果保留共同的结果外壳、来源说明、导出范围、错误与空态。关系数据库普通行集继续使用可编辑结果网格；Redis 键值、MongoDB 文档和 TDengine 时序结果由结果适配器按结果形状选择专用视图，无法判断时退回通用表格。后端只提供格式与形状元数据，不传组件名或样式名；所有视图沿用同一份选区、导出和发送到助手的上下文接口。

设置的层次是目录、当前分类、功能组。正文用 `.wb-prefs-canvas`（内距、画布颜色）与 `.wb-prefs-stack`（靠左、最多 816px）；一组使用一张 `.wb-prefs-card`，不要为每一行再画框。`.wb-prefs-cardhead` 将组标题和操作对齐，`.wb-prefs-row` 为标签和值提供相同的起始轴，`.wb-prefs-field` 组合字段和校验反馈。控件、普通行和标准字段宽度分别用 `--wb-prefs-control`（至少 32px）、`--wb-prefs-row`（至少 42px）、`--wb-prefs-field`（252px 上限）；代码输入、规则正文和表格可以用满可用宽度。窄窗可堆叠字段、横向滚动分类或使用分区选择；滚动归正文，不裁剪表单操作。颜色读当前主题；在白纸模式下用中性灰区分画布和白卡，石板蓝只用于主操作、选中和焦点。

`@enest/plugin-kit/paper-settings` 的 `createPaperChoices({ value, onChange, options? })` 只供仍采用纸面主题的插件使用。它用一个预览区展示当前选择的字体、侧栏、工具条和强调色，旁边的选项共享一条选择轴。预览直接读取工作台色板，不使用截图；自动模式同时展示明暗，窄窗自动重排。默认使用导出的 `PAPER_OPTIONS`（`{ id, label, desc? }`），回调仍把所选 ID 交给插件持久化。数据库的外观设置只说明当前跟随 eNest，不显示第二套主题选项。`createSettingsNotice({ title, detail, icon, action })` 用于空目录、缺少系统权限等状态，可传 `info`（默认）或 `lock` 图标，以及确实能重试的按钮节点。两者均返回 DOM 节点。`title` 写明当前状态，可选的 `detail` 默认收在「处理方法」里；浏览页面不自动请求任何授权。

### 滚动区域与提示留白

宿主滚动条的唯一样式源为 `src/shared/theme/scrollbar.css`；官方 plugin-kit 派生同一规则。独立 Workspace 与自绘页面不继承壳 DOM 样式，应在自己的样式中使用相同语义变量，不能依赖壳层 CSS 穿透原生视图。

有长文本的弹框正文应设置 `min-width: 0`、`scrollbar-gutter: stable`，并在滚动容器内保留右侧内容间距。统一通知由宿主提供这层留白；代码块可独立横向滚动，不把按钮与整张提示一起滚走。不要通过设置全局 `overflow: auto` 获得滚动条，也不要让标准 `scrollbar-width: thin` 覆盖 Chromium 的完整主题样式。

### 在 CSS 中使用

```css
:root {
  /* 可选：本地兜底，壳子注入后会被覆盖 */
  --bg: #f6f6f4;
  --text: #292c2e;
  --accent: #bd542b;
}

body {
  background: var(--bg);
  color: var(--text);
  font-family: Inter, 'PingFang SC', sans-serif;
}

.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  color: var(--text);
}

.card .hint { color: var(--text-2); }

button.primary {
  background: var(--accent);
  color: var(--bg);
  border: none;
  border-radius: 8px;
}

.badge-ok {
  color: var(--ok);
  background: var(--ok-soft);
}
```

### 在 JS 中读取（含 Canvas）

```js
function cssVar(name, fallback) {
  return (
    getComputedStyle(document.documentElement)
      .getPropertyValue(name)
      .trim() || fallback
  )
}

let accent = cssVar('--accent', '#5b8cff')

const api = window.enest // zapi 仅作 deprecated 兼容别名
api?.theme.getTokens().then(({ tokens }) => {
  accent = tokens['--accent'] || accent
})
api?.ui.onThemeChange(({ tokens }) => {
  accent = tokens['--accent'] || accent
  redraw()
})
```

### 叠加顺序

```text
宿主 light/dark 基础值
        ↓
活动主题 variants[mode] 与字段默认值
        ↓
生效画景的配色（仅默认主题）
        ↓
用户保存的颜色字段 → 当前模式的颜色微调
        ↓
ResolvedAppearance（含派生色与动态效果约束）
        ↓
document.documentElement 上的 CSS 变量
```

`preferredColorScheme: "light" | "dark"` 会 **强制** 该配色（忽略壳子当前 mode）；`auto` 时跟随壳子，壳子为 `system` 则读系统偏好。

`themeAware: false` 时壳子 **不注入、不推送** 主题；你可以在页面内自带完整默认值。

---

## 主题包注册（主题类插件）

新主题使用 `ThemePackV2`，优先在 `plugin.json.contributes.themePacks` 声明，安装扫描即可发现，无需先打开普通插件页面。运行时 `enest.theme.register(pack)` 仅登记或更新自己的主题，不会自动激活，也不能写宿主设置。

主题选择卡片只显示合法 V2 包。用户确认后由宿主事务激活，外观通过统一快照同步；`theme-packs-changed` 只是注册表列表通知，不是主题已应用的信号。旧 V1 注册/读取 API 仅保留兼容，不作为新主题模板。

注册不需要声明或授权，仍校验真实来源、字段与配额。完整示例、动态设置 Schema 和迁移边界统一维护在[主题包规范](themes.md)，四路由布局与受限桥接见[主题工作区](home.md)，这里不重复维护另一份主题实现。

---

## 透明背景（background: transparent）

当 `background: "transparent"` 时：

- 主进程将插件 `webContents` 背景设为 `#00000000`，加载完成后再确认一次
- 插件页 **必须** 使用 `background: transparent`，否则会盖住壳子背景
- 可透出壳子的纯色 / 图片 / 视频背景，适合动态壁纸上的小组件与可视化


```css
html, body {
  margin: 0;
  height: 100%;
  background: transparent !important;
}
```

!> 忘记把 `body` 背景改透明，是最常见的「透明不生效」原因。

---

## Canvas / WebGL 动态绘制

壳子 **不限制** 绘制技术：Canvas2D、WebGL、WebGL2、SVG、WebGPU 均可。

### 必须遵守

1. **透明底**：`background: transparent` 时，Canvas 用每帧 `clearRect`，WebGL 创建上下文时 `alpha: true`，勿绘制不透明底色。
2. **取色走主题变量**：优先读 `--accent` / `--text` 等变量或 `theme.getTokens()`，避免写死与壳子冲突的色值。
3. **主题变更重绘**：`onThemeChange` 时更新 uniform / 重画一帧。
4. **性能自控**：壳子不会替你降帧；不可见时在 `onOut` / `visibilitychange` 里暂停 rAF。

### Canvas2D 骨架

```js
const canvas = document.getElementById('c')
const ctx = canvas.getContext('2d')

function resize() {
  canvas.width = canvas.clientWidth * devicePixelRatio
  canvas.height = canvas.clientHeight * devicePixelRatio
}
window.addEventListener('resize', resize)
resize()

let accent = '#5b8cff'
const api = window.enest // zapi 为 @deprecated 别名

function applyTokens(tokens) {
  accent = tokens['--accent'] || accent
}

api?.theme.getTokens().then(({ tokens }) => applyTokens(tokens))
api?.ui.onThemeChange(({ tokens }) => applyTokens(tokens))

let raf = 0
function frame(t) {
  // 透明底：每帧清空，勿 fillStyle 不透明矩形铺底
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = accent
  const r = 40 + Math.sin(t / 400) * 12
  ctx.beginPath()
  ctx.arc(canvas.width / 2, canvas.height / 2, r * devicePixelRatio, 0, Math.PI * 2)
  ctx.fill()
  raf = requestAnimationFrame(frame)
}

api?.onEnter(() => { if (!raf) raf = requestAnimationFrame(frame) })
api?.onOut(() => { cancelAnimationFrame(raf); raf = 0 })
```

### WebGL 要点

```js
const gl = canvas.getContext('webgl', {
  alpha: true,          // 透明底必需
  premultipliedAlpha: true
})

// 清屏用透明色
gl.clearColor(0, 0, 0, 0)
gl.clear(gl.COLOR_BUFFER_BIT)
```

入口、市场资源与构建方式遵循 [工程结构](structure.md)。

---

## 完整示例：沉浸式 Canvas 插件

**plugin.json**

```json
{
  "id": "com.example.viz",
  "name": "可视化",
  "version": "1.0.0",
  "main": "index.html",
  "ui": {
    "chrome": "none",
    "themeAware": true,
    "background": "transparent",
    "preferredColorScheme": "auto"
  }
}
```

**index.html**

```html
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>可视化</title>
  <style>
    :root {
      --bg: #17191b;
      --text: #f2f3f3;
      --accent: #e98654;
    }
    html, body {
      margin: 0;
      height: 100%;
      overflow: hidden;
      background: transparent !important;
      font-family: Inter, 'PingFang SC', system-ui, sans-serif;
      color: var(--text);
    }
    canvas { width: 100%; height: 100%; display: block; }
    .hud {
      position: fixed; left: 16px; bottom: 16px;
      padding: 10px 14px; border-radius: 10px;
      background: color-mix(in srgb, var(--bg) 70%, transparent);
      border: 1px solid color-mix(in srgb, var(--text) 12%, transparent);
      font-size: 12px; color: var(--text);
      backdrop-filter: blur(8px);
      pointer-events: none;
    }
  </style>
</head>
<body>
  <canvas id="c"></canvas>
  <div class="hud">theme-aware · transparent · chrome=none</div>
  <script type="module" src="./src/main.js"></script>

</body>
</html>
```

**src/main.js**

```js
const api = window.enest // zapi 仅作 deprecated 兼容别名
    const canvas = document.getElementById('c')
    const ctx = canvas.getContext('2d')
    let accent = getComputedStyle(document.documentElement)
      .getPropertyValue('--accent').trim() || '#5b8cff'

    function resize() {
      canvas.width = canvas.clientWidth * devicePixelRatio
      canvas.height = canvas.clientHeight * devicePixelRatio
    }
    window.addEventListener('resize', resize)
    resize()

    api?.theme.getTokens().then(({ tokens }) => {
      accent = tokens['--accent'] || accent
    })
    api?.ui.onThemeChange(({ tokens }) => {
      accent = tokens['--accent'] || accent
    })
    api?.ui.setTitle('可视化')

    let raf = 0
    function frame(t) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.strokeStyle = accent
      ctx.lineWidth = 2 * devicePixelRatio
      for (let i = 0; i < 6; i++) {
        const phase = t / 1000 + i
        ctx.beginPath()
        for (let x = 0; x <= canvas.width; x += 8) {
          const y = canvas.height / 2 +
            Math.sin(x / 80 + phase) * (30 + i * 10) * devicePixelRatio
          x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)
        }
        ctx.globalAlpha = 0.2 + i * 0.1
        ctx.stroke()
      }
      ctx.globalAlpha = 1
      raf = requestAnimationFrame(frame)
    }
    api?.onEnter(() => { if (!raf) raf = requestAnimationFrame(frame) })
    api?.onOut(() => { cancelAnimationFrame(raf); raf = 0 })
```

---

## 官方插件技术栈（React + Radix）

插件体系本身**框架无关**——任何能构建为静态产物的技术（Vue、Svelte、原生 HTML/CSS/JS、Canvas/WebGL）都在同一包格式与运行约束下工作，第三方开发者可自由选型。

**eNest 官方插件**（插件仓 `plugins/*`）统一采用与壳一致的技术栈：

| 层 | 选型 |
|----|------|
| UI 框架 | React 18 + react-dom（版本对齐壳 `package.json`） |
| 行为组件 | Radix UI（按需引入，版本对齐壳） |
| 标准控件层 | 插件内 `src/ui/`（`pk-*` 前缀，从壳 `src/renderer/components/ui/` 派生，token 直读） |
| 依赖方式 | 每插件独立声明、构建打进各自 dist（插件间不共享 runtime） |

约定的动机：官方插件与壳保持同一套组件抽象与心智模型，视觉 token（本文件的变量契约）天然一致；第三方插件不受此约束。

新官方插件的创建与旧插件迁移流程见插件仓 `docs/developer/react-migration-sop.md`（含构建链配置、`#root` 挂载、CSS 级联顺序、原生 select 保留等实测要点）。

---

## 设计语言与样式规范（插件 UI 集成标准）

官方插件仓的标准控件模板在 `templates/plugin-ui/`。修改模板后在插件仓执行 `npm run ui:sync`，再用 `npm run ui:check` 检查差异。插件仍随包携带自己的 `src/ui/`，不依赖宿主源码；只使用 CSS 的插件不会被加入 React 入口。

本节是插件作者的 **视觉与主题契约**。与前文「能注入哪些主题变量」互补：这里规定 **必须使用哪些主题变量、如何排版层级、主题如何跟随壳子**。

### 必须使用的壳子主题变量（`themeAware: true` 时）

`themeAware: true`（缺省）时，壳子在 `did-finish-load` 后向 `document.documentElement` 注入 CSS 变量，并在主题变更时推送；插件 UI **必须** 优先读这些变量，而不是写死与壳子冲突的色值/字号。

| 类别 | Token |
|------|--------|
| 颜色 · 底与表面 | `--bg` `--surface` `--surface-2` `--surface-3` |
| 颜色 · 边框 | `--border` `--border-strong` |
| 颜色 · 文字 | `--text` `--text-2` `--text-3` |
| 颜色 · 强调与语义 | `--accent` `--accent-soft` `--ok` `--ok-soft` `--danger` `--danger-soft` |
| 圆角 | `--radius-xl` `--radius-lg` `--radius-md` `--radius-sm` `--radius-pill` |
| 阴影 | `--shadow-soft` `--shadow-float` |
| 字体与字号 | `--font` `--mono` `--font-size-base` |

> 注入时还会同步设置 `document.documentElement.dataset.theme` 与 `color-scheme`，便于第三方样式库自适应。

自绘界面通过 `enest.theme.getTokens()` 与 `enest.ui.onThemeChange` 读取颜色，键名用 `tokens['--accent']`，不要写成 `tokens['var(--accent)']`。布局、字体和背景参数见[主题包与动态设置标准](themes.md#控件与绑定)。

### 设计语言：简约现代化

与壳子市场页 / 设置页保持同一气质，避免「第三方小部件」割裂感。

| 原则 | 做法 | 反例 |
|------|------|------|
| 少边框、多留白 | 卡片优先 `surface` + 间距分组；边框仅用于分隔必要区域 | 每个控件 1px 描边、密集分割线墙 |
| 层级用 surface / 阴影 / 透明度 | `surface` → `surface-2` → `surface-3` 递进；浮层用 `--shadow-soft` / `--shadow-float` | 用越来越重的描边表示层级 |
| 圆角克制 | 控件与卡片用 `--radius-sm` / `--radius-md`；大容器可用 `--radius-lg`，慎用 `--radius-xl` | 全页混用极大/极小圆角 |
| 主操作轻量 | 主操作优先 **悬浮按钮 FAB** 或 **ghost icon button**，图标 + tooltip | 顶部/底部一整条实心长按钮 |
| 次级操作收纳 | 次级/危险/低频操作进 **右键 context menu** | 工具栏塞满次要按钮 |
| 工具栏克制 | 只保留高频 1–3 个入口；避免「按钮墙」 | 多行工具栏、每项都是长文案按钮 |

### 插件外观与局部覆盖

| 约定 | 内容 |
|------|------|
| `plugin.json` → `ui.themeAware` | **缺省 `true`**（`DEFAULT_PLUGIN_UI` / `resolvePluginUi()`）。一般插件 **不要** 显式写 `false` |
| 未设置插件本地覆盖 | 页面、设置对话框和 Portal 弹层沿用宿主注入的当前有效插件外观。自绘内容仍需响应 `onThemeChange` |
| 已有插件本地覆盖 | 保留现有显式偏好；覆盖应同时作用于页面、Portal 和独立挂载，不只挂在页面内容容器。纯业务工具无需额外提供明暗开关 |
| `plugin.json` → `ui.preferredColorScheme` | 控制宿主注入时的强制配色，不等于插件私有的外观偏好，也不会修改宿主主题 |

### 无主题注入时的默认色板

壳子未注入（`themeAware: false`、首屏竞态、独立预览）时，页面应自带兜底色板，注入后由主题变量覆盖即可。

| Token | light 兜底 | dark 兜底 |
|-------|------------|-----------|
| `--bg` | `#f6f6f4` | `#17191b` |
| `--surface` | `#ffffff` | `#202326` |
| `--surface-2` | `#eeefed` | `#292d31` |
| `--surface-3` | `#e5e7e4` | `#33383d` |
| `--border` | `rgba(41,44,46,0.08)` | `rgba(242,243,243,0.09)` |
| `--border-strong` | `rgba(41,44,46,0.16)` | `rgba(242,243,243,0.16)` |
| `--text` | `#292c2e` | `#f2f3f3` |
| `--text-2` | `#666c70` | `#adb3b8` |
| `--text-3` | `#82888b` | `#7e878f` |
| `--accent` | `#bd542b` | `#e98654` |
| `--accent-soft` | `color-mix(in srgb, #bd542b 12%, transparent)` | `color-mix(in srgb, #e98654 16%, transparent)` |
| `--ok` | `#318469` | `#77bfa4` |
| `--ok-soft` | `color-mix(in srgb, #318469 12%, transparent)` | `color-mix(in srgb, #77bfa4 16%, transparent)` |
| `--danger` | `#c54f46` | `#e79589` |
| `--danger-soft` | `color-mix(in srgb, #c54f46 12%, transparent)` | `color-mix(in srgb, #e79589 16%, transparent)` |

结构与字体变量（两套主题共用）：

| Token | 兜底 |
|-------|------|
| `--radius-xl` | `24px` |
| `--radius-lg` | `18px` |
| `--radius-md` | `14px` |
| `--radius-sm` | `10px` |
| `--radius-pill` | `999px` |
| `--shadow-soft` | light：`0 1px 2px rgba(15,23,42,0.04), 0 8px 24px rgba(15,23,42,0.05)`；dark：`0 1px 0 rgba(255,255,255,0.04) inset, 0 8px 28px rgba(0,0,0,0.4)` |
| `--shadow-float` | light：`0 16px 40px rgba(15,23,42,0.1)`；dark：`0 16px 48px rgba(0,0,0,0.55)` |
| `--font` | `"Inter", "SF Pro Display", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif` |
| `--mono` | `"JetBrains Mono", "SF Mono", ui-monospace, monospace` |
| `--font-size-base` | `14px` |

活动主题包与用户 overrides 会覆盖上表；兜底仅作「无壳子注入」时的保底。

### 右键 Context Menu 模式

插件内浮层菜单不依赖壳子 DOM，由插件自绘：

| 要求 | 说明 |
|------|------|
| 自定义浮层 | `position: fixed/absolute`，`z-index` 高于内容层；表面用 `--surface-3`（或 `--surface` + `--shadow-float`），文字 `--text` / `--text-2`，圆角 `--radius-sm`/`--radius-md` |
| 键盘 Esc | 打开后监听 `keydown`，`Esc` 关闭并 `preventDefault`（若插件无更优先快捷键） |
| 点击外部关闭 | `pointerdown` 目标不在菜单内时关闭；注意与拖拽、滚动的边界 |
| 定位与视口 | 菜单展开方向避开视口边缘；必要时翻转对齐（右/下溢出则向左/上弹出） |
| 项层级 | 破坏性操作用 `--danger` 着色并靠后；分隔线用 `--border`，避免过重 |

### FAB（悬浮主操作）放置

| 指南 | 说明 |
|------|------|
| 位置 | 缺省 **右下角**；有侧栏时可靠右侧 rail，与内容流脱钩 |
| 层级 | `z-index` 必须高于滚动内容与列表，低于 context menu / 模态 |
| 安全边距 | 尊重页面 `padding` 与小窗（Quick）/ 透明布局的安全区（避免贴边、避开滚动条） |
| 尺寸与命中 | 触控/鼠标友好（建议 ≥ 36–40px）；图标用 `--accent` 或 surface+accent 组合，配 tooltip |
| 阴影与状态 | 使用 `--shadow-float` 托起；禁用态降低透明度，勿换与主题冲突的硬编码色 |
| 冲突 | 同屏仅一个主 FAB；次级动作进 context menu 或展开菜单，不并排堆多个 FAB |

### 插件作者检查清单

- [ ] `plugin.json` 未无故关闭 `ui.themeAware`（缺省已是 `true`）
- [ ] 颜色、圆角、阴影、字体全部读上表主题变量；本地仅保留对齐默认主题的兜底色板
- [ ] 无本地覆盖时沿用当前有效插件外观；已有显式覆盖时页面、弹层和独立挂载保持一致
- [ ] 主题变更：`onThemeChange` 更新 CSS 变量消费者 / Canvas uniform / 自绘控件
- [ ] 层级用 surface + 阴影，而非密集描边
- [ ] 主操作为 FAB 或 ghost icon button；工具栏无长条按钮墙
- [ ] 次级/危险操作进入右键菜单；菜单支持 Esc 与点击外部关闭
- [ ] FAB 右下或侧栏、z-index 正确、尊重安全边距
- [ ] `themeAware: false` 或独立打开时，兜底调色板不「白屏/黑屏」
- [ ] 已声明的 quick/shell 布局均按实际内容区绘制，不补宿主标题栏高度；冷启动读当前 mode，后续订阅 `onModeChange`，尺寸变化另由 `ResizeObserver` 处理

---

## 校验与兼容

| 情况 | 行为 |
|------|------|
| 整段 `ui` 缺失 | 使用全部默认值（chrome=none 全幅渲染，无插件名条） |
| 字段非法枚举 | 回退该字段默认，不影响安装 |
| 写 `chrome: "default"`（旧插件） | 已废弃：加载时归一为 `none`，不再渲染标准条 |
| `themeAware: false` | 不注入、不推送主题；`chrome` / `background` 仍生效 |
| `preferredColorScheme: light/dark` | 强制配色；`theme.getTokens()` 返回强制后的 mode |

---

## 相关文档

- [enest API](api.md) — `ui.*` / `theme.*` 完整签名
- [plugin.json](manifest.md) — 清单字段
- [示例插件](examples.md) — 可运行样例


## 响应式空间约定

Quick/主窗使用真实启动模式；不要用 600px 断点猜测模式。宽度只决定是否收起侧栏、换行工具栏或调整列数。固定图标、1px 边框和 36px 宿主标题栏可保留像素；内容尺寸随容器变化。

```css
html, body, #app { margin: 0; width: 100%; height: 100%; min-width: 0; }
body { font: var(--font-size-base, 14px)/1.5 var(--font, sans-serif); }
.workspace { display: grid; grid-template-rows: auto minmax(0, 1fr); height: 100%; min-height: 0; }
.toolbar { display: flex; flex-wrap: wrap; gap: .5rem; }
.content { min-width: 0; min-height: 0; overflow: auto; padding: clamp(.75rem, 2vw, 1.5rem); }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 1rem; }
.table-scroll { max-width: 100%; overflow: auto; }
```

容器查询的 container-type 设置在被查询组件的祖先上，不能通过查询自身改变自己的大小。不要用 body overflow:hidden 掩盖不可达的按钮。至少验收窄 Quick、桌面主窗和 150% 字号，表格/终端可局部横向滚动，页面本身不应意外横溢出。
