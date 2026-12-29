# 宿主开发与集成

eNest 是插件化桌面壳，不是内置各类业务工具的应用集合。宿主使用 Electron + React + TypeScript，负责原生能力、安全边界、生命周期与数据服务；插件拥有业务界面、算法、协议驱动和数据模型，主题拥有可替换的外观与呈现。插件可以使用其它前端框架。本指南可独立阅读；参与宿主仓库开发时，还须遵守该 checkout 根目录的 `AGENTS.md`。

| 目录 | 职责 |
| --- | --- |
| `src/main` | 原生窗口、插件宿主、IPC、亲手操作策略、系统权限、文件能力、持久化和网络 |
| `src/preload` | contextBridge API 与生命周期事件桥接，不放业务实现 |
| `src/renderer` | React UI、zustand 状态、主题和动画，不直接调 Node |
| `src/shared` | 三端共享类型、协议与常量，避免运行时依赖 |
| `tests` | 单元用例、浏览器 mock/样例目录、原生探针与打包夹具，不进入生产依赖图 |

跨目录导入使用 `@main`、`@preload`、`@renderer`、`@shared`，同目录可用 `./`。新增顶层目录同时维护 electron-vite 与 node/web tsconfig 别名。IPC 通道在 `src/shared/types/ipc.ts` 定义。

`@test` 仅用于验证支持与 DEV 浏览器预览。源码唯一允许的入口是 `shellApi.ts` 在 `import.meta.env.DEV` 分支中的动态加载；正式构建移除该分支，缺失 preload 时不能使用假数据兜底。

同一层内按能力组织：插件市场元数据与下载在 `src/main/plugin/market/`，进程采样和诊断记录在 `src/main/plugin/diagnostics/`；默认主题的目录页和搜索在 `src/renderer/themes/default/workspace/`，主窗与 Quick 共用的文件结果视图在 `src/renderer/themes/default/file-search/`。宿主通知、模态和拖窗分别在 renderer 的 `features/notification/`、`features/modal/`、`features/plugin-window/`。主题数据校验和偏好迁移分别在 `src/shared/theme/schema/`、`src/shared/theme/profile/`，不属于某个窗口。移动实现时也要更新静态夹具、构建入口和外部消费者，而不是在原位置留一层重导出。

手维护源码使用中文注释，优先说明读者从代码名看不出的约束：例如 `await` 后为什么要复核实例、哪个窗口拥有拖动租约，或者为何在等待新图时暂时保留上一帧。样式注释写表面和级联意图；类型注释写归属、单位或缺省含义。SDK 和 API 类型索引的注释随生成命令同步，不直接编辑生成件。

## 修改能力

壳只提供可复用的能力和运行容器，插件拥有业务实现。新增插件功能先判断能否用浏览器代码、WASM、私有存储与已提供的网络/文件 API 完成；文本处理、图片算法、业务表单、协议编解码和业务数据模型应放在插件仓库。不要为“某插件新增一个功能”就向主进程增加同名处理器。

只有需要新的原生资源访问且现有能力无法表达时，才扩展宿主通用接口，同时处理共享类型、preload、主进程分发、亲手操作标记与关闭清理。`src/main/ipc/pluginHandlers.ts` 的 `METHOD_INTERACTIVE` 表决定每个方法是否只认亲手操作：会弹系统窗口、抢焦点的方法标 `true`，后台与 MCP 调用返回 `interaction-required`；其余方法标 `false`，后台同样可用。文件只接受用户经宿主选择器选定的目标或当前实例持有的句柄，选择目标即授权；拖入路径仍须宿主确认，不能静默访问任意路径。所有方法仍校验归属、参数、配额和运行代次。

SSH、数据库、中间件和 DSH 的协议驱动、业务 DTO 与后端路由在插件仓库，通过 manifest 的 `backend.entry` 和通用 RPC 运行。专注阶段、统计和旧记录解释由番茄插件负责，壳只提供通用 deadline 计时能力，不存在内置驱动回退。数据库与中间件的协议细节都在插件自己的后端；宿主不按资源类别提供对应业务处理器。

旧宿主数据的迁移仍需原生侧验证来源和归属：剪贴板固定 OWNER 防止其他插件领取用户历史，计时旧容器按原 `pluginId` 分区移交；业务解释留在插件中。不能为了清除插件 ID 字面量就移除这些护栏。坏的旧计时数据保留并延后重试，不得阻断所有插件的通用计时服务。

参考 `PluginRuntimeScope` 将连接和在途操作绑定当前代次；等待原生确认或系统授权后再次检查代次，不能把旧调用交给新页面。文件从 `localFiles` 获取带用途句柄，不接受 renderer 提供的本地绝对路径当作授权。manifest schema 随 SDK 生成检查，不能只更新文档。

`ipcSecurity` 注册 shell、Quick、orb、detached 等窗口身份和允许通道。插件 IPC 另外校验运行实例与主 frame。preload 打成自包含 CJS，生产 Electron sandbox 必须开启。浏览器能力限制在 `pluginSessionPolicy`；改变策略需覆盖跨插件、非法 origin、localhost 端口及实例关闭测试。

## 原生视图与响应式

插件和主题 Workspace 的 `WebContentsView` 在 shell DOM 上方，renderer 模态层无法盖住它们。目录与详情走 `navigateWorkspace` 与路由 ACK，已安装是主题本地筛选；设置入口通过 `openSettings` 请求宿主隐藏 Workspace 并切换 `set-view: settings`。`SettingsSurfaceController` 选择主题隔离 `settingsPage`，未提供或故障时回退源码内置默认主题设置，不存在“受保护设置恢复”通道。账号、开发者、系统权限提示和路径/媒体选择由可信原生表面负责。classic 标题栏高度与 `TITLEBAR_HEIGHT`/CSS 变量保持 36px 一致。orb 顶层原生 rail 在插件挂载后需重新置顶。

Grid/Flex 的可缩项设置 `min-width:0` / `min-height:0`，控制滚动拥有者，标题栏像素和图标像素无需机械改成百分比。动画使用 `marketMotion` 的 d/dy/ease；低动画档尊重现有约定。

外观由主进程 `appearanceService` 解析，页面只消费 `ResolvedAppearance`；主题设置按 Schema 投影到主题 Tab，提交以宿主持久化的 revision 为准，不建立另一份可写外观 store。主题工作区只使用 `enestWorkspace` 的目录、外观与动作；设置描述符属于独立 `enestSettings` 桥，两者都不获得完整 `shellApi`。契约见[主题包规范](themes.md)、[主题工作区](home.md)与[设置页面](settings-and-windows.md)。

默认 Workspace、Quick 策略、设置布局和启动编排分别留在 `src/renderer/themes/default/` 的对应目录；源码内置默认主题随宿主编译，是保底主题，不是磁盘中必须安装的业务插件。公共控件、语义 Token 应用、背景引擎、原生几何与安全控制器仍是共享设施，不应复制到每个主题。主题通知只能改变受限外观，不能改写来源、内容、关闭和计时语义。

## 扩展公共 API 的完整链路

公共能力按运行表面暴露，不是把所有宿主接口注入每一页：

| 运行表面 | 标准入口 | 公开契约与范围 |
| --- | --- | --- |
| 普通插件主页面 | `enest`，兼容别名 `zapi` | `EnestPluginApi`；本插件能力、贡献、事件与生命周期 |
| 主题 Workspace | `enestWorkspace`，兼容别名 `enestHome` | `EnestWorkspaceApi`；目录、详情、外观与受限动作 |
| 主题 Quick 页面 | `enestQuick` | `EnestQuickApi`；当前目录快照、查询动作与提供者私有状态 |
| 主题导航页面 | `enestChrome` | `ThemeChromeApi`；导航状态与受限导航动作 |
| 主题设置页面 | `enestSettings` | `EnestSettingsApi`；安全字段描述符与已发布的原生设置入口 |
| 沙箱后台页面 | `enestBackground` | `PluginBackgroundBridge`；本插件后台文档、事件和受限历史移交 |
| 包内辅助页面 | `enestAux` | `AuxiliaryPageApi`；当前辅助窗口上下文与消息 |
| 插件 Node 后端 | `process.parentPort` | [后端协议](backend.md)中的业务 RPC、宿主控制请求与关闭消息 |

壳窗口、独立窗 chrome、安装、通知和模态框的桥属于可信内部表面，不属于普通插件可用的能力。SDK 能描述某个类型，不代表该页面会得到对应对象。MCP 的工具处理器通过普通插件 API 注册，服务启停、令牌与连接配置仍只在可信设置中管理，不能向主题或插件开放全量管理桥。

1. 先定义共享 DTO、输入边界、资源预算、是否需要亲手操作和失效语义；不要在 preload、主进程与插件 SDK 各写一份请求类型。
2. 接通 preload、IPC 分发和真实处理器；声明存在但调用落入 `unknown method` 不算实现。只读接口也必须校验真实调用者，不能信任参数中的插件 ID。
3. 异步调用绑定运行代次、数据根和资源所有者；原生选择、系统授权与磁盘操作等待后重新校验。关闭、禁用和卸载有明确取消与清理路径，旧任务不得向新实例交付结果。
4. 明确 Promise 成功的含义。排队、内存可见、原子提交和磁盘同步不是同一状态；提交后丢失回执不能声称没有副作用。参考[存储标准](storage.md)。
5. 更新 canonical manifest schema、官方 API 指南、示例和生成类型；兼容别名标注 deprecated，不偷偷扩大旧能力。共享类型存在不代表所有页面都获得相应桥。
6. 用独立验证源码覆盖边界与失败路径，并区分静态检查、构建和原生运行验收。新验证源码放 `tests/`，不进入生产源码或生产依赖图。

扩展后端控制协议也遵循上述要求。本机后端的完整信任与前台沙箱不是同一级；不要把插件自有 Node 驱动的能力包装成“受前台文件沙箱限制”。具体见[本机后端](backend.md)与[系统能力与系统权限](permissions.md)。

## 本地开发与检查

```sh
npm ci
npm run dev
npm run typecheck
npm run audit:contracts
npm run build
npm run audit:source -- --build-output
```

主进程或 preload 改动后重启 dev；renderer 可 HMR。API 生成工具位于插件仓库，不依赖宿主被忽略的本地 scripts 或 packages：

```sh
node /path/to/eNest_plugin/scripts/generate-api-types.mjs --host-root /path/to/eNest
node /path/to/eNest_plugin/scripts/generate-api-types.mjs --host-root /path/to/eNest --check
node /path/to/eNest_plugin/scripts/sync-developer-docs.mjs --host-root /path/to/eNest
node /path/to/eNest_plugin/scripts/sync-developer-docs.mjs --host-root /path/to/eNest --check
```

加载反馈的样式和图像由宿主 `src/renderer/styles/loading.css`、`sprout.svg` 与 `runner.svg` 维护。修改后在宿主根目录运行 `node eNest_plugin/scripts/sync-plugin-ui.mjs --write --host-root .` 同步插件仓，再将 `--write` 换成 `--check` 核对副本。

`generate-api-types.mjs` 从宿主契约生成 SDK 声明和 `api-types.md`，还同步 manifest schema 副本以及 SDK 使用的 MCP、启动声明和市场资源校验器。manifest 结构的编辑点是插件仓的 `docs/plugin-manifest.schema.json`，宿主和 SDK 的 schema 副本不手改。手写指南只改本目录：`sync-developer-docs.mjs` 将其发布到插件仓的 `docs/developer/` 和 AI 技能 `skills/enest-development/references/`。只改指南无需重写类型，但应确认生成检查和指南同步检查均通过。

`audit:contracts` 静态核对 preload 方法、亲手操作映射、主进程分发与 IPC 接收端；`audit:source` 扫描物理文件、语法树依赖和可选构建产物。两者都不执行应用或测试，不能替代原生行为、跨窗口或资源回收验收。公开类型与 SDK 还需通过 typecheck 和生成一致性检查。

浏览器预览样例及页面组合都在 `tests/fixtures/browser-preview/`，图标生成器也只能写入该目录。开发服务通过 `/preview/` 提供独立预览入口，`/preview/?surface=quick` 预览 Quick；正常 `/` 仍是正式壳入口，不导入浏览器市场页。预览入口不在生产构建输入中，原生视图、系统关联、快捷键与性能不能用浏览器样例代替验收。开发源码通过开发注册加载，不作为市场安装失败后的本地源码兜底；安装器只处理明确选定的发行包或已确认的市场来源，并再次核对完整清单身份。

`npm run dev`、`npm run dev:debug`、`npm start` 都以 Electron 返回的项目路径为准，将数据写入项目下的 `.enest/`，将 Chromium 会话写入 `.enest/chromium/`。首次启动不导入安装版的插件、账号或设置；换项目副本或 worktree 即换环境。设置页可以打开该目录，不能迁移。打出的安装包仍沿用正式数据目录。

仅在用户明确要求时运行测试。使用临时 `ENEST_TEST_DATA_ROOT` 和独立 `ENEST_TEST_USER_DATA`，不要让测试读取用户真实剪贴板、SSH 密钥、数据库或配置。这两个变量优先于项目目录，也保护打包应用验证。原生 smoke 脚本在 `tests/main/plugin/`、`tests/main/window/`，按各文件开头说明启用；默认跳过不能报告为实测通过。常规主进程测试用 `node --test tests/main/<模块>/<相关.test.mjs>`。

普通插件后台空闲 3 分钟后尝试休眠。超过 6 个驻留实例时，优先回收最久未使用且可以休眠的后台页面。可见独立窗口和活动任务有各自的保留条件。默认保活的开发调试实例单独计数，详见[生命周期](lifecycle.md)。性能改动记录同机同场景的数据，新功能不得自行添加无法回收的轮询。

性能统计只归属已确认的 PID 与启动身份，不按进程名猜测所有者，也不收集命令行或凭据。共享进程和宿主无法细分的内存单独标注；未知指标显示不可用，不用零值伪装成功。平台内存口径不同，不能把 macOS physical footprint、Windows private bytes 与 Linux RSS 当作完全等价的数据。停止资源须等待实际退役，不能从界面移除行后就宣布操作完成。

### 旧版安装数据

安装版只检查 `~/eNest/.migrated`：旧版写入的 `from` 必须匹配当前 Electron `userData`，`migratedAt` 必须是旧版使用的 ISO 时间。来源不符不遍历；不以目录名或一个有效的 SQLite 文件推断归属。隔离环境不检查这个目录。

只复制 `settings.json`、`data/`、`plugins/`、`themes/`；个人文件和旧日志留在原地。先在同卷临时目录核对文件摘要、源树是否变化，有宿主数据库时再检查 KV 表和数据库完整性。校验失败不启用半份数据。默认根 `~/.eNest` 不存在时整份导入；已存在时只留存在 `~/.eNest/migration-imports/legacy-root/`，不覆盖引导设置、不向正在用的数据库或插件目录补文件。快照和 `.legacy-root-imported.json` 回执一起提交，正常重启不重放；任何分支都不删除 `~/eNest`。

## 性能与包体评估

先记录宿主和插件各自的 revision、是否含未提交改动、Electron 版本、OS/架构与运行模式。源码能说明复杂度和限额；只有运行采样能说明实际延迟、内存和帧耗时。引用历史数据应给出日期、样本数和起止事件；没有同条件基线就不报提升百分比。源码分层和物理行数的评审口径见[工程与发布格式](structure.md#手维护源码的分工)。

| 分组 | 应分别记录的指标 |
| --- | --- |
| 宿主启动、IPC 与持久化 | 区分冷/热启动、`app-ready` 到首窗显示、首页可见与首帧绘制。标明插件数、数据量，检查主线程同步 I/O、全量扫描和串行等待。 |
| Workspace、Quick 与设置 | 输入到结果、窗口切换及高 DPI 转场分别观察；注明目录大小、可见项、动画档位。窗口隐藏、失焦、减少动态效果需单列，不能根据前台 FPS 推算后台成本。 |
| 插件、扩展与共享包 | 单插件按首次加载、业务峰值、关闭/休眠后拆开观察；区分惰性 chunk、驱动进程和共享运行时，不把全部可选插件算进宿主空载。 |
| 安装包与解包应用 | 用字节或 MiB（1,048,576 字节），分列下载件、解包后常规文件、`app.asar` 及其依赖、Electron Framework、原生 helper 和独立插件包。包含关系不能相加；逻辑字节不是磁盘分配块。 |
| 原生平台 | 按 `macOS arm64/x64`、`Windows x64`、`Linux x64` 列出包格式、helper 架构和未验收项；Linux 再区分 X11/Wayland。生成包、安装启动、更新、系统授权和桌面交互是不同检查。 |

包体应取实际构建的文件；发布流水线的 `release-manifest-<platform>-<arch>.json` 记录字节数和摘要，`runtimeValidated: false` 只表示有静态产物证据。未取得对应产物就标“未测”，不以 Electron 下载包或另一个架构折算。不要为缩包删除许可证或必要运行时，也不要关闭内容校验来取得一个数字。运行用例仍须遵守本地验证约定；不启动应用也能完成的源码盘点、类型/契约检查和包内容检查要与实机验收分开。

保留工作区未提交改动；用户未要求时不 commit/push。不提交 out、插件 dist 或用户数据。插件自有 runtime 与未验证操作系统在验收报告中单独标注；静态检查和构建通过不能替代原生运行验收。
