# 工程与发布格式

eNest 插件以浏览器前端为入口。HTML/JavaScript、Vue、React 使用同一份 manifest 和同一种发布包；可选的插件自有 Node 后端通过 `backend.node` 授权后运行于独立 utility process。框架与后端编译由插件工具链完成，详见[插件本机后端](backend.md)。

```text
plugins/notes/
├── plugin.json
├── package.json
├── index.html
├── src/                         # 前端源码、组件、样式
├── backend/index.ts             # 可选的 Node 后端源码
├── public/assets/
│   ├── market/icon.svg
│   ├── market/README.md
│   ├── market/screenshots/01-main.png
│   └── vendor/                  # 字体、WASM 等原样分发资源
├── tests/
└── dist/                        # 唯一发布根，不提交 Git
    ├── plugin.json
    ├── index.html
    ├── assets/
    └── backend/                # 可选；含编译入口和锁定的生产依赖
```

源码目录名必须等于 manifest.id 的末段，例如 `com.example.notes` 使用 `notes/`；完整 ID 仍是安装、权限与数据归属的唯一身份，不能只按末段匹配插件。`main` 固定为 `index.html`，始终相对于运行根，不能写 `dist/index.html`。源码中的公开资源位于 `public/assets`；构建后位于 `dist/assets`，manifest 中都写 `assets/...`。

源码根必须包含 `package.json`，其 `name` 等于 manifest.id 的末段、`version` 与 manifest.version 一致，且 `type` 为 `module`。宿主、源码校验器和打包器使用同一份 manifest schema；manifest 必须是普通文件，大小不超过 256 KiB。共享 schema 的修改随 SDK 生成同步到宿主，检查模式不写文件。

图标固定 `assets/market/icon.svg`（正方形 viewBox 的 SVG），详情固定 `assets/market/README.md`，截图位于 `assets/market/screenshots/`。开发期截图数组可以为空，发布必须有 1–8 张 PNG/JPEG/WebP 实际界面截图，每张固定 1200×800；完整规格见 [plugin.json 契约](manifest.md#图标与截图规格)。README 图片相对于自身位置，例如 `![主界面](./screenshots/01-main.png)`。

## 手维护源码的分工

例如宿主的拖拽预览：`src/renderer/features/plugin-window/dragPreview.html` 管结构，同目录的 `dragPreview.css` 管样式。原生预览窗口没有 preload，也不加载外部资源；宿主使用构建时导入的两份文本和已转义的展示值生成一个 `data:` 页面，不需要放宽 CSP。

| 内容 | 放在哪里 | 评审时看什么 |
| --- | --- | --- |
| 类型、协议、状态与算法 | `.ts` 或 `.js`/`.mjs` | 不在逻辑文件里维护整页 HTML、整套 CSS 或大段平台脚本。插件可以沿用原有框架，不要求把 JS 全部迁成 TS。 |
| 组件结构与交互 | React 的 `.tsx`/`.jsx`；Vue 的 `.vue` | JSX 与事件处理可以共存；Vue 保留框架的 `template`、`script`、`style` 分区。固定样式用类名，运行时计算的宽高、颜色和 CSS 变量可由组件传入。 |
| 外观与动效 | `.css` 或框架的样式区 | 选择器、媒体查询、主题状态与关键帧留在样式中；不嵌入可执行脚本。时间线、手势和取消逻辑归代码。 |
| 自包含交付、隔离脚本与原生 helper | 原语言文件，按入口构建或作为资源加载 | 导出的 HTML 可以含样式，沙箱 preload 可以只有一个 CJS；这是产物约束，不要求把 CSS、worker 或 PowerShell 源码先写成字符串。确需内联时就地说明理由，不放宽页面权限。 |

盘点时将手维护源码与 `dist`、vendor、生成的 SDK、同步的 UI 模板副本分开。物理行数含空行和注释：超过 500 行检查是否混合多个职责，超过 1,000 行在改动时指出可独立拆出的边界或保留理由。例如将请求取消和连接收尾留在同一会话模块，把列表渲染、样式和导出器拆出；不要为了行数拆散事务或照抄公共控件。文件大并不等于运行慢，性能须按实际执行路径评估。

## 构建与打包

仓库的 `npm run build` 自动枚举所有插件；`npm run pack` 构建、校验并生成 `{短名}@{version}.enestplugin`，例如 `notes@0.1.0.enestplugin`。ZIP 根就是 `dist` 的内容，没有 `dist/` 或插件 ID 外层目录。安装位置由宿主管理，默认数据根下为 `plugins/{完整id}/{version}/`，插件不能依赖它直接读写用户数据。

将 `.zip` 或 `.enestplugin` 发布包拖入 eNest 即可安装。ZIP 拖入后显示加号蒙版，松开后右上角显示实际安装进度和结果；可一次拖入多个包，最多并行安装 3 个。两种扩展名使用相同的 manifest、路径和包内容校验，源码仓库 ZIP 不能直接作为发布包安装。插件编辑器的普通文件拖入保持原有行为。

插件市场标题行的「安装插件」按钮是同一套安装的另一个入口，可从三种来源安装，进度与日志同样显示在右上角。按钮打开一个按来源分段切换的对话框，只显示当前来源需要的控件；提交后对话框立即关闭，任务交给右上角的安装浮层：

- **仓库**：粘贴 `https://github.com/<用户名>/<仓库>`，可加 `#<分支|标签|提交>` 指定版本，或 `#<分支>:<子目录>` 指定插件所在的子目录。
- **文件夹**：填写发布目录的本地路径（根目录含 `plugin.json` 与 `index.html`），或点输入框旁的文件夹按钮从系统选择器选取，选中即开始安装。
- **安装包**：填写 `.zip` 或 `.enestplugin` 的本地路径，或用同一个选择器按钮选取。

从仓库安装要求仓库**根目录（或指定子目录）就是一个独立插件工程**：有 `plugin.json`，`package.json` 的 `build` 脚本能在本仓库内独立完成构建，并且不依赖未发布到 npm 的包。宿主会把仓库克隆到临时目录，依次执行包管理器 `install` 与 `build`，随后按与拖入安装包**完全相同**的校验和路径安装——因此产物同样要满足发布包契约：`plugin.json` 带完整的 `icon` 与 `market`（图标、说明文档、1–8 张 1200×800 的市场截图），缺少任何一项都会在安装阶段被拒绝，具体原因显示在浮层的日志里。独立工程按[快速开始](getting-started.md)用 `vite build` 构建时产物里没有 `plugin.json`，宿主在构建结束后自动补写一份去掉 `development` 的清单；构建脚本自己生成了清单时不覆盖。

这一步会执行仓库自带的依赖安装脚本与构建脚本，只在信任该仓库时使用。它不支持把多个插件聚合在 `plugins/` 下的官方仓库结构，也不读取私有仓库凭据。需要 Node.js 与 git 在 PATH 中；同一时刻只处理一个仓库任务，多余的任务排队等待。仓库任务进行中可在浮层里取消，宿主会终止克隆、依赖安装或构建的整棵进程树并清理临时目录；拖入安装包一旦开始解压则不能取消。

安装浮层可以收起成右上角的一个小圆钮：进行中播放下载动效，全部完成显示对勾，有失败显示感叹号，多个任务时带数量角标；点击圆钮重新展开面板。收起只影响显示，任务照常进行。

发布 manifest 删除 `development`。普通前端包包含 `plugin.json`、`index.html` 和 `assets/**`；主题还可包含与清单精确对应的 Workspace、Quick、Chrome、设置 HTML 入口及其许可资源，不能把任意额外 HTML 放进包就获得加载权限。声明了 `backend.entry` 的包还可包含 `backend/**`，其中 `backend/node_modules` 仅容纳构建工具按锁文件收集的生产依赖。源码、测试、根目录 node_modules、环境配置、源码映射、符号链接、越界路径不进入包；第三方依赖所需的运行时源码与资源保留在后端依赖区。脚本使用外部模块文件，不使用内联 JavaScript 或内联事件属性。WASM 可使用，但不开放一般 eval。

共享 kit 是 `@enest/plugin-kit` workspace 包，由 Vite 打进产物；后端也可通过 workspace 包共享业务实现，例如 `@enest/ssh-backend`。不要向每个插件复制可漂移的共享源码。构建只能写产物目录（`enest.output`，缺省 `dist`），不能生成代码到 `src` 或原始资源目录。前端开发服务器可使用 HMR；带后端的插件需要产物目录下的 `backend`，开发态首次加载缺产物时由宿主按构建命令自动构建一次，之后修改后端代码仍需重新构建并重载实例。

任何声明后端的插件都可带私有 `runtime/` 附件，不为某个插件 ID 单独豁免；附件与 `backend/` 一样不由页面协议公开，存在附件也不代表宿主会自动执行它。`backend.node` 表示完整本机 Node 信任，不受 Chromium 页面沙箱约束。市场下载包上限统一为 **256 MiB**，安装解压总量上限为 **2 GiB**；市场安装核对目标插件 ID、版本及摘要，本地安装仍校验清单、资源与分发目标。

## 数据与源码分离

私有 JSON 业务数据使用 `enest.storage`，需要提交回执时使用 `flush/commit`；图片使用 `enest.storage.assets`（`storage.blobs` 仅保留兼容），有序输出由 `files.stream` 创建、完成后由 `storage.files` 管理，偏好使用声明式 settings。其它后台文档、用户文件与密钥不能混为同一存储域，见[存储标准](storage.md)。不要写入源码目录、安装目录或拼接用户 HOME。默认数据根为 `~/.eNest`；用户可在壳设置显式覆盖。

壳的设置主体和插件 KV 在 `data/enest.db` 中，默认根的 `settings.json` 只保存数据根引导信息。Cookie/localStorage 使用每插件独立的 session partition；需要跨重新加载、休眠可靠保存的业务数据应走宿主 storage API。
