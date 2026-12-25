<p align="center">
  <a href="https://hyqf98.github.io/eNest/"><img src="assets/icons/enest-icon-256.png" width="96" height="96" alt="访问 eNest 官网"></a>
</p>

<h1 align="center">eNest</h1>
<p align="center">开源桌面软件聚合平台</p>

<p align="center">
  <a href="https://github.com/hyqf98/eNest/actions/workflows/build.yml"><img src="https://github.com/hyqf98/eNest/actions/workflows/build.yml/badge.svg" alt="构建状态"></a>
  <a href="#从源码启动"><img src="https://img.shields.io/badge/desktop-macOS%20%7C%20Windows%20%7C%20Linux-36645a" alt="桌面平台：macOS、Windows、Linux"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-386790" alt="许可证：Apache 2.0"></a>
</p>

<p align="center">
  <a href="https://hyqf98.github.io/eNest/"><strong>访问 eNest 官网</strong></a> · <a href="#下载安装包">下载安装包</a> · <a href="#从源码启动">从源码启动</a> · <a href="https://hyqf98.github.io/eNest/plugin/">插件开发指南</a> · <a href="https://github.com/hyqf98/eNest_plugin">官方插件仓库</a>
</p>

<p align="center">
  <a href="https://hyqf98.github.io/eNest/assets/videos/enest-plugins.mp4">
    <img src="docs/site/assets/videos/enest-plugins.webp" width="880" alt="播放 eNest 宣传片，从小窗口记下待办，到桌面工作台完成视频制作，时长 2 分 48 秒">
  </a>
</p>

<p align="center">
  <a href="https://hyqf98.github.io/eNest/assets/videos/enest-plugins.mp4"><strong>观看宣传片</strong></a> · 2 分 48 秒 · 中文字幕 · <a href="docs/site/assets/videos/enest-plugins.mp4">仓库中的 4K 原片</a>
</p>

eNest 把常用工具做成插件，你可以按需安装。比如做一期视频，用「屏幕助手」录下操作，用「视频剪辑」裁掉多余的片段，再把「画板」和「配色卡」并排打开做封面。

## 桌面主窗口与插件市场

首页就是插件市场。可以直接搜索工具名，也可以按「效率」「开发」「设计」等分类浏览。装好的工具会出现在「已安装」一栏，点图标就能打开。同时打开多个工具后，点击标签页切换工具，或把标签拖出主窗口，和其他窗口并排使用。

主题也可以通过插件安装。比如装好「素描本」后，在「设置 → 主题」里选中它，首页和小窗口就会换成手绘风格。[观看插件安装与主题切换](https://hyqf98.github.io/eNest/assets/videos/enest-plugins.mp4#t=15.708)

![eNest 主窗口：插件市场展示数据库推荐卡片及已安装的演示工具](assets/readme/desktop-plugin-marketplace.png)

想把便签、时钟留在桌面上，可以另装「自由桌面」。圈出一块画布就能摆放小组件，还可以按区域收纳文件、设置壁纸和程序栏。

## Quick 小窗口

在「设置 → 快捷键 → 小窗口」启用呼出键。写稿时按下快捷键，就能搜索应用、插件和指令。切回原来的应用时，小窗口会收起。再次呼出时，还能接着用刚才的插件。

装好「待办清单」后，在小窗口输入「发布视频」，选「添加到待办」。需要安排截止日期、拆分子任务时，点右上角的「移到主窗口」。刚才的待办会跟着移过去，你可以直接把它拆成「录屏」「剪辑」「做封面」三步。[观看从小窗口到主窗口的操作](https://hyqf98.github.io/eNest/assets/videos/enest-plugins.mp4#t=32.042)

![Quick 启动器：搜索框下方列出备忘录、计算器、截图和番茄钟等常用入口](assets/readme/quick-launcher.png)

| <img src="docs/site/assets/plugins/screen-assistant.svg" width="20" height="20" align="middle" alt=""> 屏幕助手 | <img src="docs/site/assets/plugins/pomodoro.svg" width="20" height="20" align="middle" alt=""> 番茄钟 |
| --- | --- |
| 选区域、全屏或长截图，决定截完是标注、复制还是贴图。需要录一段操作时，切到「录屏」。 | 在顶部写下这轮要做的事，开始 25 分钟专注。可以切换长短休息，查看专注记录并导出 CSV。 |
| ![屏幕助手小窗口：区域截图已选中，下方可选择截图后的操作](assets/readme/quick-screen-assistant.png) | ![番茄钟小窗口：25 分钟专注计时待开始，下方是专注记录](assets/readme/quick-pomodoro.png) |

## 在主窗口里使用插件

这些工具按需安装。数据库用完整窗口放连接列表和查询页；游戏盒子和漫画屋则把空间留给封面、分类和搜索结果。

<details>
<summary><img src="docs/site/assets/plugins/database.svg" width="20" height="20" align="middle" alt=""> <strong>数据库</strong>：按环境管理连接，打开查询工作台</summary>

新建连接时可以取一个好认的名字，选择数据库类型和环境，再填写主机与身份信息。图中是尚未连接的 MySQL 配置页，保存前可以测试连接，也可以勾选只读或 TLS。

![数据库插件的新建连接窗口：数据库类型、环境、主机、只读与 TLS 选项](assets/readme/desktop-database-connection.png)

</details>

<details>
<summary><img src="assets/readme/icons/game-box.svg" width="20" height="20" align="middle" alt=""> <strong>游戏盒子</strong>：按平台找游戏，管理自己的游戏和下载</summary>

在「发现」里切换 PC 或主机游戏，按名称搜索、按分类筛选。点封面右上角的心形可以收藏；「我的游戏」和「下载管理」有各自的入口。

![游戏盒子发现页的桌面布局：分类、搜索和收藏，封面与条目来自离线演示数据](assets/readme/desktop-game-box.png)

</details>

<details>
<summary><img src="assets/readme/icons/comic-house.svg" width="20" height="20" align="middle" alt=""> <strong>漫画屋</strong>：跨来源搜索，按榜单挑一部漫画阅读</summary>

知道书名可以直接搜；想找新作，可以在「发现」里切换来源，按最近七天、最近三十天或总榜浏览。选中封面后再挑章节阅读。

![漫画屋发现页的桌面布局：搜索、来源筛选和「本周选读」，展示公开演示书架](assets/readme/desktop-comic-house.png)

</details>

## 快捷键与系统集成

**快捷键注册。** 新装时，小窗口呼出键默认关闭，不会抢占系统组合键。开启后可选 `Alt + Space`（Mac 上是 `Option + Space`）、`Ctrl + Space`，或录入自己的组合，以设置页标记的「生效中」为准。插件快捷键单独配置，同一插件可以为小窗口和主窗口分别绑键。

<details>
<summary>查看快捷键设置：呼出键预设与插件绑定</summary>

![快捷键设置：小窗口呼出键尚未启用，下方可添加插件快捷键](assets/readme/settings-keyboard-shortcuts.png)

</details>

**默认打开方式。** 在「设置 → 通用」中，可以让 `.md` 交给 Markdown 编辑器、让 `.json` 交给 JSON 工具。候选来自已安装插件声明的文件类型；操作系统的默认应用关联需在安装版中按系统流程确认。

**让智能助手调用插件**

通过模型上下文协议（MCP），智能助手可以调用已启用插件提供的工具。例如，先让「配色卡」比较两种文字颜色与背景的对比度，再让「画板」把封面标题改成更清晰的颜色。[观看插件协作演示](https://hyqf98.github.io/eNest/assets/videos/enest-plugins.mp4#t=78.333)

在「设置 → 通用 → MCP 服务」打开服务，选择要开放的工具，再把连接配置复制到助手客户端。服务默认关闭，只接受本机连接。文件选择、授权确认等操作仍需你亲手完成。

<details>
<summary>查看通用设置：默认打开方式与 MCP 管理</summary>

![通用设置：默认打开方式的插件声明，以及处于关闭状态的 MCP 服务](assets/readme/settings-open-with-mcp.png)

</details>

## 水滴屏、托盘小组件与性能监控

片中以下画面来自开发版，安装包支持的功能以[发行记录](https://github.com/hyqf98/eNest/releases)为准。

| 视频片段 | 在 eNest 里怎么用 |
| --- | --- |
| [01:35 水滴屏](https://hyqf98.github.io/eNest/assets/videos/enest-plugins.mp4#t=95.208) | 在「设置 → 通用」开启水滴屏。插件消息和任务进度会显示在屏幕顶部，任务结束、消息清空后自动收起。 |
| [01:47 托盘小组件](https://hyqf98.github.io/eNest/assets/videos/enest-plugins.mp4#t=106.792) | 装好「待办清单」和「中国日历」，点托盘图标查看卡片，长按拖动就能排序。Mac 上也可以点程序坞（Dock）里的 eNest 图标展开面板。 |
| [02:11 性能监控](https://hyqf98.github.io/eNest/assets/videos/enest-plugins.mp4#t=131.167) | 打开「设置 → 性能」，按内存或处理器占用排序，展开插件查看进程明细和内存峰值。 |

## 安装与运行

### 下载安装包

在[官网下载页](https://hyqf98.github.io/eNest/download.html)按平台选择安装包，或从 [GitHub 最新发行页](https://github.com/hyqf98/eNest/releases/latest)下载正式版。

| 平台 | 架构 | 安装包 |
| --- | --- | --- |
| macOS | Apple 芯片（arm64）/ Intel（x64） | `.dmg` |
| Windows | x64 | `.exe` 安装向导，另有免安装 `.zip` |
| Linux | x64 | `.AppImage`，另有 `.deb` |

安装包未做代码签名与公证，首次打开时系统可能提示未知开发者，核对文件来源与发布页的 SHA-256 后再放行。GitHub 自动生成的 Source code 压缩包不是安装包。

### 从源码启动

需要 Git 和 Node.js **22.12.0 或更新版本**。仓库使用 npm 锁文件；CI 打包使用 Node.js 24。

```bash
git clone https://github.com/hyqf98/eNest.git
cd eNest
npm ci
npm run dev
```

启动前的脚本会准备 Electron 和本机辅助程序。macOS 需要 Xcode Command Line Tools；Linux 需要编译器及相关开发库，具体依赖见 [构建工作流](.github/workflows/build.yml)。没有安装对应工具链时，先补齐环境，再运行开发命令。

### 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动桌面开发环境 |
| `npm run dev:debug` | 启动开发环境，并开放本机 CDP 调试端口 9331 |
| `npm run typecheck` | 检查主进程、preload 和页面的 TypeScript 类型 |
| `npm run audit:contracts` | 静态检查插件 API、亲手操作标记与 IPC 分发契约 |
| `npm run audit:source` | 静态检查源码、测试夹具和插件的职责边界 |
| `npm run build` | 构建应用与许可证文件，输出到 `out/` |
| `npm run audit:source -- --build-output` | 检查构建产物中的夹具标记与 preload 依赖 |
| `npm run pack:dir` | 生成当前平台的未打包应用目录 |
| `npm run dist` | 生成当前平台安装包，不上传发布 |

主进程或 preload 改动后需要重启开发进程；页面开发支持 HMR。用例只在明确需要时按文件单独运行，没有要求时不要全量跑；入口和隔离数据要求见 [tests/README.md](tests/README.md)。

打包配置在 [electron-builder.yml](electron-builder.yml)。原生辅助程序从 `src/native/` 构建到 `.cache/native/bin/`，安装包仍放在应用资源的 `native/` 目录下。CI 使用各平台的原生构建任务，只有 `v*` 标签触发公开发布，手动构建不会自动发布。签名、更新元数据和跨平台打包说明见 [发布工具文档](scripts/packaging/README.md)。设置页支持通过默认浏览器登录 GitHub，选择插件备份到自己的私库或在另一台电脑恢复；发布者的一次性配置、自动建库及恢复范围见 [GitHub 登录与私库同步](scripts/auth/README.md)。

## 开发自己的插件

插件是一个 Web 页面，加上一份 `plugin.json` 清单。可以使用 React、Vue 或原生 JavaScript，通过 `window.enest` 调用通知、私有存储、文件选择、快捷键等宿主能力，不需要把业务写进 Electron 主进程。

按[插件快速开始](docs/site/plugin/getting-started.md)创建插件后，到「设置 → 开发者」点击「加载插件」，选择包含 `plugin.json` 的源码目录，也可以直接粘贴目录路径。加载后可在「开发中」列表启动调试；使用 Vite 的插件可以在桌面窗口里看到热更新。

![插件开发者设置：选择本地插件目录，或粘贴目录路径后加载](assets/readme/settings-plugin-development.png)

官方插件、SDK、共享组件和构建工具在独立的 [eNest_plugin 仓库](https://github.com/hyqf98/eNest_plugin)。如果要联调官方插件或生成 SDK，将它克隆到宿主根目录下：

```bash
git clone https://github.com/hyqf98/eNest_plugin.git eNest_plugin
```

这个目录不纳入宿主 Git。插件仓库有自己的依赖与构建步骤，按它的 README 操作即可；只运行宿主不要求检出全部插件源码。

插件也可以贡献主题或 MCP 工具。向其他用户分发时应提供 `.enestplugin` 或符合插件包结构的 `.zip`；仓库的源码 ZIP 不能直接当作插件安装。独立插件工程也可以直接从 GitHub 安装：在插件市场点「安装插件」粘贴仓库地址，宿主会克隆、安装依赖、构建后安装。

| 入口 | 内容 |
| --- | --- |
| [开发文档导航](docs/site/plugin/README.md) | 官方指南与示例入口 |
| [工程格式](docs/site/plugin/structure.md) / [plugin.json](docs/site/plugin/manifest.md) | 源码目录、插件清单与发布包 |
| [API](docs/site/plugin/api.md) / [TypeScript 类型](docs/site/plugin/api-types.md) | 宿主接口与 SDK 类型 |
| [存储](docs/site/plugin/storage.md) / [系统权限](docs/site/plugin/permissions.md) | 记录、图片、文件输出与系统权限 |
| [多布局适配](docs/site/plugin/dual-mode-tools.md) / [生命周期](docs/site/plugin/lifecycle.md) | Quick、主窗、独立窗与实例回收 |
| [主题](docs/site/plugin/themes.md) / [设置与窗口](docs/site/plugin/settings-and-windows.md) | 自定义呈现和设置页面 |
| [Node 后端](docs/site/plugin/backend.md) / [MCP](docs/site/plugin/mcp.md) | 本机业务后端与工具调用 |

## 数据与系统权限

安装版默认使用 `~/.eNest`，可以在设置中更换。通过 `npm run dev`、`npm run dev:debug` 或 `npm start` 启动时，数据固定保存在当前项目根目录的 `.enest/`，浏览器会话保存在 `.enest/chromium/`。每个项目副本首次启动都是空白环境，不导入安装版数据；再次启动会保留该副本的设置和插件。

插件的记录、图片资源和输出文件按插件隔离，同一插件在同一环境的不同窗口使用同一份数据。这是本地存储，不是云同步。

插件页面没有 Node.js 能力。调用宿主能力不需要声明或授权：截图、剪贴板、联网、系统查询在后台同样可用；会弹系统窗口、抢焦点的操作（文件选择与保存、拖入确认、打开外部浏览器、网页登录、回贴、置顶窗口、辅助窗口、呼出小窗、启动栏）只认用户亲手点击，后台运行与 MCP 调用会被拒绝。用户文件通过宿主选择器和文件句柄访问，知道一个路径并不等于获得读取权限。操作系统层的权限（屏幕录制、辅助功能、麦克风、摄像头、通知）由宿主统一提示，用户到系统设置里打开。主题也不能替代账号、系统权限提示、文件选择等原生确认。

有些插件自带本机 Node.js 后端（清单里的 `backend.entry`）。声明后即以完整本机信任运行，不受页面沙箱限制，请只安装你信任的插件。详见 [系统能力与系统权限](docs/site/plugin/permissions.md) 和 [后端说明](docs/site/plugin/backend.md)。

## 仓库结构

宿主使用 Electron、React 和 TypeScript，业务代码留在插件仓库中。

```text
src/main          原生宿主与通用服务
src/main/plugin/market        插件目录、元数据和市场资源
src/main/plugin/diagnostics   插件进程、内存与性能采集
src/preload       最小安全桥，原生表面入口集中在 entries/
src/renderer      原生窗口的 HTML 随所属功能存放，由 React 或 TypeScript DOM 渲染
src/renderer/features         宿主表面控制器与界面
src/renderer/themes/default   内置默认主题的呈现
src/shared        跨端契约、常量和纯模型；插件 schema 位于 plugin/schemas/
src/shared/theme  外观解析，schema/ 校验主题，profile/ 维护用户偏好及迁移
src/native        按能力放置原生辅助程序及其平台编译逻辑
tests             用例、夹具与开发预览
docs/site         官网与官方插件 API 文档，发布到网站
docs/internal     内部技术文档，只给维护者看，按分支和日期归档
scripts/build     将功能包中的窗口 HTML 映射到稳定的开发和发行地址
scripts/audit     源码边界和插件 IPC 契约的静态审计
scripts/packaging 打包配置生成、发布清单、许可证与原生产物核对
assets/icons      运行时图标
build             打包图标和系统关联声明
eNest_plugin      独立插件仓库，不纳入宿主 Git
```

## 反馈与贡献

遇到问题可以提交 [Issue](https://github.com/hyqf98/eNest/issues)。请写明操作系统与处理器架构、eNest 和插件版本，以及能复现问题的步骤；截图和脱敏日志也有帮助。某个插件自身的问题，可以提交到 [插件仓库](https://github.com/hyqf98/eNest_plugin/issues)。

修复问题、补充文档和改进插件都欢迎。较大的功能或接口调整，建议先开 Issue 讨论。修改宿主前请阅读 [AGENTS.md](AGENTS.md)；维护官网可参考 [网站说明](docs/site/README.md)；内部技术文档的存放和命名规则见 [内部技术文档](docs/internal/README.md)。提交日志或截图前，请去掉令牌、个人文件路径和连接信息。

## 许可证

eNest 宿主采用 [Apache License 2.0](LICENSE)。插件和第三方依赖遵循各自的许可证。
