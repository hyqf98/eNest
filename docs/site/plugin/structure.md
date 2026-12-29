# 工程与发布格式

插件开发可以直接编写网页，使用 Vue、React，也可以用其他工具生成浏览器能运行的页面。正式安装都使用 `plugin.json`、`index.html` 和 `assets/`。带本机后端的插件还需提供编译后的后端入口。[插件本机后端](backend.md)

## 独立网页模板

```text
notes/
├── plugin.json
├── index.html
└── assets/
    ├── app/main.js
    ├── app/style.css
    ├── market/icon.svg
    └── market/README.md
```

复制插件仓的 `templates/notes/` 可以直接从「设置 → 开发者」加载。静态工程可以省略 `package.json`。需要用 Make、Deno 等独立工具编译或启动服务时，在根目录增加可选的 `enest.dev.json`。[独立工具](debug.md#独立工具)

## 使用包管理器的工程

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
└── dist/                        # 默认发布根，不提交 Git
    ├── plugin.json
    ├── index.html
    ├── assets/
    └── backend/                # 可选；含编译入口和锁定的生产依赖
```

源码目录名必须等于 manifest.id 的末段，例如 `com.example.notes` 使用 `notes/`；完整 ID 仍是安装与数据归属的唯一身份，不能只按末段匹配插件。`main` 固定为 `index.html`，始终相对于运行根，不能写 `dist/index.html`。框架工程通常把公开资源放在 `public/assets/`，构建后位于 `dist/assets/`，manifest 中都写 `assets/...`。

官方仓 `plugins/` 下的工程需要 `package.json`。独立工程提供这个文件时，`name` 等于插件标识的末段，`version` 与清单版本一致，`type` 为 `module`。宿主、源码校验器和打包器使用同一份清单格式。`plugin.json` 必须是普通文件，大小不超过 256 KiB。

图标固定 `assets/market/icon.svg`（正方形 viewBox 的 SVG），详情固定 `assets/market/README.md`，截图位于 `assets/market/screenshots/`。开发期截图数组可以为空，发布必须有 1–8 张 PNG/JPEG/WebP 实际界面截图，每张固定 1200×800；完整规格见 [plugin.json 契约](manifest.md#图标与截图规格)。README 图片相对于自身位置，例如 `![主界面](./screenshots/01-main.png)`。

## 手维护源码的分工

例如宿主的拖拽预览：`src/renderer/features/plugin-window/dragPreview.html` 管结构，同目录的 `dragPreview.css` 管样式。原生预览窗口没有 preload，也不加载外部资源；宿主使用构建时导入的两份文本和已转义的展示值生成一个 `data:` 页面，不需要放宽 CSP。

| 内容 | 放在哪里 | 评审时看什么 |
| --- | --- | --- |
| 类型、协议、状态与算法 | `.ts` 或 `.js`/`.mjs` | 不在逻辑文件里维护整页 HTML、整套 CSS 或大段平台脚本。插件可以沿用原有框架，不要求把 JS 全部迁成 TS。 |
| 组件结构与交互 | React 的 `.tsx`/`.jsx`；Vue 的 `.vue` | JSX 与事件处理可以共存；Vue 保留框架的 `template`、`script`、`style` 分区。固定样式用类名，运行时计算的宽高、颜色和 CSS 变量可由组件传入。 |
| 外观与动效 | `.css` 或框架的样式区 | 选择器、媒体查询、主题状态与关键帧留在样式中；不嵌入可执行脚本。时间线、手势和取消逻辑归代码。 |
| 自包含交付、隔离脚本与原生 helper | 原语言文件，按入口构建或作为资源加载 | 导出的 HTML 可以含样式，沙箱 preload 可以只有一个 CJS；这是产物约束，不要求把 CSS、worker 或 PowerShell 源码先写成字符串。确需内联时就地说明理由，不放宽页面隔离。 |

盘点时将手维护源码与 `dist`、vendor、生成的 SDK、同步的 UI 模板副本分开。物理行数含空行和注释：超过 500 行检查是否混合多个职责，超过 1,000 行在改动时指出可独立拆出的边界或保留理由。例如将请求取消和连接收尾留在同一会话模块，把列表渲染、样式和导出器拆出；不要为了行数拆散事务或照抄公共控件。文件大并不等于运行慢，性能须按实际执行路径评估。

## 构建与打包

**独立目录打包**。可以用系统压缩工具直接压缩发布内容，或用插件仓的打包工具。下面的命令在插件仓根目录执行，需要该工具自身的 Node.js 依赖。

```bash
node scripts/pack-plugin.mjs --from=/path/to/notes/dist --out=/path/to/packages
```

`--from` 指向干净的发布目录。静态插件可指向补齐截图的 `notes/`。该命令校验发布目录和压缩包，直接生成 `.enestplugin`。项目可位于官方仓外，打包时跳过源码构建步骤。省略 `--out` 时写入发布目录的上一级。目标平台由产物元数据决定，`--target` 可核对目标平台。

**官方插件打包**。仓库的 `npm run build` 自动枚举所有插件；`npm run pack` 构建、校验并生成 `{短名}@{version}.enestplugin`，例如 `notes@0.1.0.enestplugin`。ZIP 根就是 `dist` 的内容，没有 `dist/` 或插件 ID 外层目录。安装位置由宿主管理，默认数据根下为 `plugins/{完整id}/{version}/`，插件不能依赖它直接读写用户数据。

将 `.zip` 或 `.enestplugin` 发布包拖入 eNest 即可安装。ZIP 拖入后显示加号蒙版，松开后右上角显示实际安装进度和结果；可一次拖入多个包，最多并行安装 3 个。两种扩展名使用相同的 manifest、路径和包内容校验，源码仓库 ZIP 不能直接作为发布包安装。插件编辑器的普通文件拖入保持原有行为。

插件市场标题行的「安装插件」按钮是同一套安装的另一个入口，可从三种来源安装，进度与日志同样显示在右上角。按钮打开一个按来源分段切换的对话框，只显示当前来源需要的控件；提交后对话框立即关闭，任务交给右上角的安装浮层：

- **仓库**：粘贴 `https://github.com/<用户名>/<仓库>`，可加 `#<分支|标签|提交>` 指定版本，或 `#<分支>:<子目录>` 指定插件所在的子目录。
- **文件夹**：填写发布目录的本地路径（根目录含 `plugin.json` 与 `index.html`），或点输入框旁的文件夹按钮从系统选择器选取，选中即开始安装。
- **安装包**：填写 `.zip` 或 `.enestplugin` 的本地路径，或用同一个选择器按钮选取。

从 GitHub 安装时，仓库根或指定子目录必须是独立的插件目录，包含 `plugin.json`。根据仓库的内容选择路径。

| 仓库内容 | 宿主处理方式 |
| --- | --- |
| 没有 `package.json` | 直接校验发布目录。用其他工具预先构建时，可使用 `#main:release` 指定干净的发布子目录。宿主只在本地开发时读取 `enest.dev.json`，该文件不能放入发布目录 |
| `package.json` 声明 `enest.build.command` | 直接执行构建命令，由它准备依赖。`enest.build.env` 可以传入构建环境变量 |
| `package.json` 声明包管理器脚本 | 按 `enest.build.manager` 或锁文件选择工具，安装依赖，再运行 `enest.build.script`、`scripts.build` 或 `scripts.pack` |

有构建步骤时，产物放在 `enest.output` 指定的子目录，缺省为 `dist/`。产物缺少清单时，仓库安装器会在临时构建目录中补一份去掉 `development` 的源码清单。已有清单会直接送交安装器校验。

仓库安装需要 Git，构建步骤还需要本机能运行相应的工具。依赖安装和构建可以执行仓库代码，仅使用信任的仓库。宿主按顺序处理仓库任务，取消时会终止本次任务的进程树并清理临时目录。拖入的安装包开始解压后无法取消。

安装浮层可以收起成右上角的一个小圆钮：进行中播放下载动效，全部完成显示对勾，有失败显示感叹号，多个任务时带数量角标；点击圆钮重新展开面板。收起只影响显示，任务照常进行。

发布 manifest 删除 `development`。普通前端包包含 `plugin.json`、`index.html` 和 `assets/**`；主题还可包含与清单精确对应的 Workspace、Quick、Chrome、设置 HTML 入口及其许可资源，不能把任意额外 HTML 放进包就获得加载资格。声明了 `backend.entry` 的包还可包含 `backend/**`，其中 `backend/node_modules` 仅容纳构建工具按锁文件收集的生产依赖。源码、测试、根目录 node_modules、环境配置、源码映射、符号链接、越界路径不进入包；第三方依赖所需的运行时源码与资源保留在后端依赖区。脚本使用外部模块文件，不使用内联 JavaScript 或内联事件属性。WASM 可使用，但不开放一般 eval。

共享 kit 是 `@enest/plugin-kit` workspace 包，由 Vite 打进产物。后端也可通过 workspace 包共享业务实现，例如 `@enest/ssh-backend`。不要向每个插件复制可漂移的共享源码。构建只能写产物目录（`enest.output`，缺省 `dist`），不能生成代码到 `src` 或原始资源目录。前端开发服务器支持热更新。带后端的插件需要产物目录下的 `backend`。修改后端代码后重载插件，壳会检查入口并按需构建。详见[开发加载](debug.md)。

任何声明后端的插件都可带私有 `runtime/` 附件，不为某个插件 ID 单独豁免；附件与 `backend/` 一样不由页面协议公开，存在附件也不代表宿主会自动执行它。本机后端具有完整 Node 信任，不受 Chromium 页面沙箱约束。市场下载包上限统一为 **256 MiB**，安装解压总量上限为 **2 GiB**；市场安装核对目标插件 ID、版本及摘要，本地安装仍校验清单、资源与分发目标。

## 数据与源码分离

私有 JSON 业务数据使用 `enest.storage`，需要提交回执时使用 `flush/commit`；图片使用 `enest.storage.assets`（`storage.blobs` 仅保留兼容），有序输出由 `files.stream` 创建、完成后由 `storage.files` 管理，偏好使用声明式 settings。其它后台文档、用户文件与密钥不能混为同一存储域，见[存储标准](storage.md)。不要写入源码目录、安装目录或拼接用户 HOME。默认数据根为 `~/.eNest`；用户可在壳设置显式覆盖。

壳的设置主体和插件 KV 在 `data/enest.db` 中，默认根的 `settings.json` 只保存数据根引导信息。Cookie/localStorage 使用每插件独立的 session partition；需要跨重新加载、休眠可靠保存的业务数据应走宿主 storage API。
