# AGENTS.md — eNest 开发标准

## 软件性质与职责

eNest 是插件化桌面壳，不是把一组业务工具写在一起的桌面应用。宿主使用 Electron、React、TypeScript；业务插件可自行选择前端框架。依赖版本以 `package.json` 和锁文件为准。

- **宿主拥有通用原生能力**：窗口、实例生命周期、隔离与亲手操作限制、系统权限提示、安装更新、文件句柄、私有存储、全局快捷键、系统集成与 MCP 传输。
- **插件拥有业务**：界面、算法、数据模型、协议驱动、业务后台和自己的设置页面。不得按插件 ID 增加专属处理器、驱动回退或默认安装逻辑。
- **主题拥有呈现**：首页/目录/详情、Quick、启动动画、外观参数及受限设置页面。宿主拥有安全控制器、持久化、输入资格和故障回退，不把可信原生入口交给主题。
- 唯一源码内置主题为 `enest.builtin / default`，浅/深是同一主题的模式。声明在 `src/shared/theme/defaultTheme/package.ts`，实现在 `src/renderer/themes/default/`，随壳编译，不从插件仓安装。第三方主题走相同贡献契约，不为主题 ID 写页面分支。
- `eNest_plugin/` 是独立 Git 仓库，包含官方插件、SDK、共享包、构建工具和开发 skill。修改跨仓契约时同步两边，但用户未要求不得 commit/push。

## 文档的唯一入口

- `docs/site/`：产品官网和下载页；`docs/site/plugin/`：官方插件 API 与开发指南。这两个是给外部用户看的，发布到网站。
- `docs/internal/`：内部技术文档，只给维护者看，不发布到网站，也不放进官网和 API 文档的目录。规则见下文「内部技术文档的存放与命名」。
- 本文件：宿主性质、工程边界与开发约束。根 `README.md`：项目入口与常用命令。
- 不再建立 `docs/engineering/`、`docs/TASK_STATES/` 或重复的架构/阶段/审计报告。修复过程和当次验证结论留在任务回复、PR 或 Git 记录；只有用户明确要求交付独立文档时再创建。
- 长期有效的契约直接更新对应官方指南，不能只写在过程报告中。产品页不把开发版本称为已发布版本，不把源码、截图、静态检查或构建通过称为原生验收。
- `docs/site/plugin/api-types.md` 与插件 SDK 类型由脚本生成，不手改；`eNest_plugin/docs/developer/` 和 AI 技能 `eNest_plugin/skills/enest-development/references/` 是同一批官方指南的同步副本，不另立一套标准，也不在副本中修改。`docs/site/plugin/` 供网页版显示并作为唯一编辑点，改完运行同步命令，两处副本同时更新。
- 工具自己的必要使用说明紧邻工具保存；运行报告、截图和性能输出使用被忽略的 `.cache/verification/`，不得回写 `docs/`，任务临时产物用完清理。

### 内部技术文档的存放与命名

内部技术文档单独放在 `docs/internal/`，路径固定为 `docs/internal/<分支名>/<年月日>-<中文名称>.md`。只按分支和日期两级存放，不按源码模块分子目录，也不放进 `docs/site/`。

```text
docs/internal/
  feat/quick-launcher/                    分支：照抄 Git 分支名
    20261208-全局快捷键冲突处理.md         文件：年月日 + 中文名称
  main/
    20261208-插件私有存储与文件句柄.md
    20261210-运行日志按天切分.md
```

1. **分支**：照抄写文档时所在的 Git 分支名，原样保留 `feat/`、`fix/` 这类前缀，不改写、不翻译。在 `main` 上直接写的文档放 `main/`。
2. **文件名**：`年月日-中文名称.md`。日期写文档创建那天的八位数，如 `20261208`；中文名称说明这份文档讲什么功能，用名词或名词短语，不加「说明」「文档」「总结」这类后缀，也不写「最终版」「修订」「第二稿」。改内容就改原文件。
3. **文档归属靠名称和索引，不靠目录**：涉及哪块代码写在文档开头，并在 `docs/internal/README.md` 的清单里登记。不建 `hotkey/`、`quick/` 这类和源码对应的模块目录。
4. **只收长期有用的内容**：内部技术方案怎么设计、为什么这样定、有哪些约束和边界。当次验证结论、修复过程、阶段汇报不放进 `docs/internal/`。同一功能只有一份文档，有新做法就更新它，不按日期留多份。
5. **登记索引**：新增或改名文档后，同步更新 `docs/internal/README.md` 的清单。

`docs/site/` 是网站发布目录，只放官网和 API 文档，内部技术文档不得放进去。`docs/internal/` 不在发布范围内，不会被发布到网站。

## 工程目录与导入

| 区域 | 职责 | 禁止内容 |
| --- | --- | --- |
| `src/main` | 原生窗口、宿主服务、IPC、持久化、资源与系统权限 | React UI、插件业务驱动 |
| `src/preload` | 最小 contextBridge 与事件桥接 | 业务实现、能力决策 |
| `src/renderer` | 壳控制器、主题、React UI 和动画 | 直接访问 Node/Electron 主进程 API |
| `src/shared` | 跨端 DTO、IPC 常量、无平台依赖的纯模型 | 原生运行时依赖 |
| `src/native` | 平台辅助程序源码、专属编译模块与说明 | 生成的二进制、测试夹具、插件业务驱动 |
| `scripts` | 构建入口、打包发布、静态审计和可选服务示例 | 宿主运行时代码 |
| `tests` | 用例、mock、fixture、浏览器预览、原生探针 | 正式运行时依赖 |

`src/` 内跨目录导入必须使用 `@main`、`@preload`、`@renderer`、`@shared`，分别指向 `src` 下同名目录；只有同目录可用 `./`。禁止跨目录 `../` 链。新增别名须同时维护 `electron.vite.config.ts` 和两份 `tsconfig.*.json`。

`@test` 指向 `tests`，只能用于验证支持。唯一允许的源码入口是 `shellApi.ts` 在 `import.meta.env.DEV` 且没有原生 preload 时动态加载浏览器预览；正式依赖图不得包含夹具，缺失 preload 必须失败而非使用假数据兜底。

### 命名与源码边界

- 按职责命名，遵循所在目录的大小写习惯；React 组件 PascalCase，hook 使用 `use` 前缀，独立脚本通常 kebab-case。
- 手维护源码用中文说明模块职责。跨进程调用注明信任边界或资源归属，异步流程解释何时失效，样式说明影响的表面或级联关系；已有准确说明不重复堆叠。UI 中文文案不是注释，生成文件从源头更新，不在每行复述语法或复制作者头。
- 先分进程层，再按功能归包：市场资源与诊断分别在 `src/main/plugin/market/`、`src/main/plugin/diagnostics/`；默认工作区在 `src/renderer/themes/default/workspace/`，受信任的宿主通知、模态和拖窗控制归各自 `features/`。构建脚本选能力包，原生编译细节放在 `src/native/<能力>/`，静态审计在 `scripts/audit/`。单一功能的文件不因名字是 hook、store 或 service 就拆散，也不为原路径保留转发空壳。
- 原生表面的 HTML 与其 TS(X)、CSS 同包，在 `scripts/build/renderer-pages.ts` 登记。文件名是稳定的窗口地址：开发保留 `/` 和各 `/<文件名>.html`，生产仍从 `out/renderer/` 顶层加载。入口 HTML 的模块引用从 renderer 根 URL 写起（如 `/features/quick/quick.tsx`）；拖拽预览等模板不是窗口入口，不登记。
- 禁止给维护代码附创建日期、数字轮次、`final/new/copy` 等标签。`win32`、`sha256`、真实协议版本、资源尺寸和生成哈希等技术标识保留。
- 测试使用 `.test.mjs`、`.browser.test.mjs`、`.native.test.mjs` 等有意义后缀，全部放在 `tests/`。只为测试提供的观察器、伪数据和包装函数不能留在 `src`。
- 清理代码前核对生产调用者和跨仓消费者；重命名同步导入、脚本、CI 和现行文档，不靠保留死入口维持旧断言。
- 产品快捷键探测、代理连通检查和开发诊断是真实功能，不能仅凭名称中的 test/probe 删除。独立验证配置的 `ENEST_TEST_USER_DATA` / `ENEST_TEST_DATA_ROOT` 安全钩子保留，避免触碰用户真实目录。
- `.ts` 写类型与逻辑，JSX 放 `.tsx`（JS 插件可用 `.jsx`）；选择器、布局、主题状态和 `@keyframes` 写在 `.css`。运行时测量的几何、用户选色、CSS 变量和动画参数可以由代码赋值；不要用模板字符串、`cssText` 或一串固定 `style` 重写样式表。独立预览页、导出文档、shader、worker 或系统 helper 需要另一种语言时，优先按原语言维护、构建时组装；必须内联的说明加载或隔离原因，不为分文件放宽 CSP 或 preload 沙箱。
- `audit:source` 会报告直接赋给 `cssText` 的固定声明，以及写成脚本字符串的常见 WebGL 着色器；动态样式、级联顺序和跨窗口载入时机仍要按实际调用点复核。
- 大小按工作树物理行统计（含空行与注释），**超过 500 行复核职责，超过 1,000 行的手维护文件**在改动时说明拆分边界或保留理由。这是评审提示，不是构建失败条件，也不是性能指标。词典、生成声明、依赖、派生副本和打包产物另计；优先拆能独立演进的逻辑，不制造转发空壳。

## API 与安全标准

新增能力先查官方 API 和共享组件；只有现有能力无法表达的通用原生需求才扩展宿主。一次改动必须覆盖共享类型、IPC 常量、preload、主进程分发、亲手操作标记、参数/配额、生命周期清理、SDK 和对应官方文档。

- IPC 名称只在 `src/shared/types/ipc.ts` 定义。跨端 DTO 复用 `src/shared/types/`，不在 main/preload/renderer/mock 各写一套同名接口。
- 每种原生表面在 `ipcSecurity` 显式登记角色和通道白名单；插件调用校验实例、主 frame、origin 和运行代次。异步确认或加载完成后再次校验，旧调用不能交给新实例。
- 页面关闭 Node 集成、开启 contextIsolation 与 sandbox；preload 为自包含 CJS。插件自有 `backend.entry` 经通用 RPC 运行，声明即为完整本机信任，utilityProcess 不是操作系统沙箱。
- 能力按是否需要亲手操作分类，标记集中在 `src/main/ipc/pluginHandlers.ts` 的 `METHOD_INTERACTIVE`。会弹系统窗口、抢焦点的操作只在用户亲手点击时执行，后台与 MCP 调用拒绝并返回 `interaction-required`；其余能力后台同样可用。所有方法仍校验身份、归属、参数与配额。
- 系统层权限（屏幕录制、辅助功能、麦克风、摄像头、通知）统一由 `src/main/plugin/systemPermissionService.ts` 处理，插件不自己判断。缺权限时由宿主弹出说明框，不代用户点「允许」。
- 文件访问只走宿主选择器选定目标或当前实例持有的句柄；选择目标即授权，拖入路径仍须确认，路径字符串不能充当授权，也不存在可声明的文件权限名。密钥仅经宿主密钥库，不放在普通设置或日志。
- 所有后台任务绑定当前实例及取消信号；关闭、禁用、升级、卸载和退出必须回收。MCP 可以截图、读写剪贴板、联网，但不弹系统窗口、不代选文件、不自动安装、不把隐藏任务拉到前台；需要亲手操作的方法返回 `interaction-required`。取消不代表已撤销业务副作用。
- 旧数据迁移只移交已验证来源和所有者的原始数据，业务解释留在插件。目录同名、文件哈希相同或数据库完整，均不能证明旧目录属于 eNest；来源不明不自动搬迁或删除。保留原数据、提交标记和归属校验；不能为消除插件 ID 字面量而开放任意旧数据路径。
- 新增或变更公开方法时，按 [API 契约说明](docs/site/plugin/api.md#公开方法的契约说明) 写明表面、是否需要亲手操作、参数单位/上限、成功回执、错误/取消、资源归属与平台降级。声明、静态路由一致和目标平台可用是三种不同的证据。

## 数据与设置

- 全局 UI 状态使用 `shellStore`；宿主持久化由 `settingsStore` 管理，数据库为 `{dataRoot}/data/enest.db`，`~/.eNest/settings.json` 只保存数据根引导信息。保留用户指定目录，不把持久化只做在 renderer state/localStorage。
- 安装版导入 `~/eNest` 时，只认旧版实际写入且匹配本 Electron 配置的 `.migrated`。在临时目录完成校验后整体提交；已有数据根只留存快照，不逐文件合并，不删除来源。开发和显式隔离环境跳过这一步。详见[宿主开发指南](docs/site/plugin/host-development.md#旧版安装数据)。
- 插件统一使用 `enest.storage`：KV、`assets` 图片资源和 `files` 完成输出各有明确生命周期。`set/remove` 是缓冲写入；需可靠提交时等待 `flush/commit`，KV 事务不等于跨图片/文件事务。旧 `blobs` 只是兼容入口，不再新增平行存储接口。
- 插件设置可以通过 `SettingsSectionContribution` 注册到宿主，也可声明 `page` 入口在插件内自绘；均按插件归属持久化，不能读写宿主保留设置键。
- 主题只获得白名单描述符和不透明字段 ID；插件字段只有 `shareWithThemes: true` 才可公开，每次跨插件写入原生确认并复核版本、当前值和代次。账号、开发者、路径/媒体选择保留可信原生入口。
- 默认通知使用 `notifyService`；显示时读取 `general.notifyPosition`。主题只能控制受限视觉语义，不能篡改通知来源、内容、关闭与计时。

## 主题、页面与控件

- 外观唯一链路是 `appearanceService → ResolvedAppearance → useAppearance/appearanceDom`。不新增独立可写的字体、背景、动画或 Tab 外观 store；预览通过 `updateThemeProfile` 提交，以确认 revision 为准，失败恢复。
- 新主题使用 `ThemePackV2` 与 schema；`theme.register` 只登记，不自动切换。`layout.variant` 是可扩展语义，不是内置主题枚举。
- 默认目录、详情、设置、Quick、开屏及专属 CSS/动效归 `themes/default/`。公共基础控件、Markdown、安全控制器、跨窗口背景引擎可共享，不把真实主题实现放回公共组件。
- Workspace 只有 `catalog/detail` 路由和匹配代次的 ACK；已安装是提供者本地筛选。设置经 `openSettings` 请求切换宿主设置视图，不是 Workspace 路由，也没有旧的“受保护设置恢复”通道。
- `SettingsSurfaceController` 选择隔离 `settingsPage`，未提供或故障时使用内置默认设置。Workspace、Quick、设置、chrome、辅助页各用自己的受限桥，不得获得普通插件 `enest` 或完整 `shellApi`。
- Quick 默认检索、拼音、排序、最近/推荐和旧历史解释归默认主题；宿主只提供安全目录、来源传输、成功启动事实及 source/pack 私有 JSON/CAS。图片预览在输入框左侧，不移到上方；缩略图不授予路径/原始数据访问权。
- 启动直接加载有效主题，隐藏预热与开屏并行；ready、路由 ACK、提交后复用同一首页。不恢复首启选主题、确认标记或正常“准备首页”中间页，不绕过故障恢复门禁。
- 基础控件统一复用 `src/renderer/components/ui/`（Radix 行为 + 主题 CSS）；升级公共控件时同步派生插件仓 `src/ui` 模板，不在页面重复造裸控件。
- GSAP 时长、位移和缓动走 `marketMotion` 的 `d/dy/ease`；CSS 动画尊重动画档位和减少动态效果。背景材质不覆盖选中控件状态，不改变现有 CSS 级联顺序。

## 窗口、快捷键与生命周期

- 插件使用原生 `WebContentsView`，位于 shell DOM 之上；模态、菜单和拖动不能仅靠 CSS z-index。classic/orb 共享会话，orb 原生导航在插件挂载后保持置顶，启动可见性由 `App` 统一控制。
- 标题栏几何与 `TITLEBAR_HEIGHT` / `--titlebar-h` 保持一致；折叠、展开同步原生内容 bounds，不在页面重复补高度。
- 插件切换主窗、Quick、独立窗必须走宿主 placement/生命周期，不重造业务实例来伪装移动。全局快捷键统一处理归属、冲突、录制租约、注册结果与持久化回滚；不能先保存再忽略系统注册失败。
- 自由桌面（桌面工作区与浮动画布合为一个可选插件）按需安装、保存自己的布局和组件；不是宿主主题或第三种插件视图。不自动恢复旧 `panels`、安装插件、读取其他插件业务数据或运行用户画出的代码。旧布局只经用户显式导出和导入。
- 内置文件名检索默认关闭、按需查询，使用会话绑定的结果 ID；不向普通插件、主题或 MCP 提供文件枚举。原生程序选择和启动需按插件归属验证，桌面 helper 的消息不能充当用户手势。

## 开发与交付

Node.js 版本满足 `package.json.engines`；使用现有工具链与锁文件，不擅自全局安装工具。主进程/preload 修改后重启 dev，纯 renderer 可使用 HMR。网络相关实现沿用 `proxyService`，不得绕过用户代理配置。

```bash
npm run dev
npm run typecheck
npm run audit:source
npm run build
npm run audit:source -- --build-output
```

公共契约或指南变更后，从宿主根目录同步并检查。类型生成器还维护 manifest schema 副本和 SDK 校验器；仅改手写指南时可对类型只跑 `--check`。后两条把全部指南同步到插件仓的 `docs/developer/` 与 AI 技能的 `references/`：

```bash
node eNest_plugin/scripts/generate-api-types.mjs --host-root .
node eNest_plugin/scripts/generate-api-types.mjs --host-root . --check
node eNest_plugin/scripts/sync-developer-docs.mjs --host-root .
node eNest_plugin/scripts/sync-developer-docs.mjs --host-root . --check
```

### 发版

版本号固定三段 `主版本.次版本.修订号`，例如 `0.0.3`。三段都写满，不省略，也不补零成 `0.0.03` 这种多位数。平时提交代码不动版本号，只有发版时才改。

1. **发版由用户触发。** 代码改完、检查通过后停下来汇报，等用户明确说「发版」才走下面的流程。用户没说就不建标签、不提交版本号、不推送。
2. **先定版本号再动手。** 读完上次发版以来的全部提交，按改动量定：
   - 修订号加一：修缺陷、改文案、调样式，没有新入口也没有新能力。`0.0.3` → `0.0.4`。
   - 次版本号加一，修订号归零：新增功能、新增插件能力、系统权限或界面有用户看得见的变化。`0.0.3` → `0.1.0`。
   - 主版本号加一，其余归零：数据格式或插件接口有不兼容改动，旧插件、旧数据不能直接沿用。`0.3.0` → `1.0.0`。
   - 一次发版同时包含几类改动时取最高的那一级。拿不准就取低一级，宁可多发一次。
3. **版本号写进三个地方**，必须一致：`package.json`、`package-lock.json`（顶层和 `packages[""]` 两处）、`CHANGELOG.md` 顶部新增的小节。
4. **更新日志写给用户看。** 小节固定用「新功能」「使用上的改进」「修复」「插件」「安装说明」，和已有版本保持一致，用不到的小节可以不写。每条说清改了什么、对使用有什么影响，不写提交标题、不写文件名。发布页正文由 `scripts/packaging/release-notes.mjs` 从这里取，小节缺失或为空时构建直接失败。
5. **提交并打标签。** 提交信息写 `chore(release): 宿主版本升到 x.y.z`，标签名 `vx.y.z`，打在版本提交上，推标签即触发构建发布。
6. **发完的验收标准。** 发布页显示的版本、三份更新清单里的 `version`、标签名三者一致，缺一个都算没发成。

**版本只能往前走。** 新版本号必须大于线上最新正式版，补发旧版本的修补包也不允许把版本号写低。原因：宿主更新和插件市场都从 `releases/latest` 取版本，而 `latest` 认的是最近一次发布，不看版本号大小。先发 `0.0.5` 再发 `0.0.4`，`latest` 会指到 `0.0.4`，所有用户被引到旧版本。确实要给旧分支出修补版，版本号照样往上加，不回头。

- **除非用户明确要求，禁止全量跑测试**。用户没有点名要跑测试时，不要执行 `npm test`、`npm run test:packaging`、不带文件路径的 `node --test`、`node --test tests/`、`npm run test:ui`、`npm run test:backend`、`npm run test:tools` 这类会扫整个目录的命令，也不要自行验证改动去跑项目已有的用例。需要确认改动是否正确时，只做类型检查和静态检查（`npm run typecheck`、`npm run audit:source`、`npm run audit:contracts`）。用户要求跑测试时，优先只跑和改动相关的单个用例文件，并写明实际执行了哪些文件、哪些没跑；只有用户明确说「全量」时才跑全部。
- 历史测试出问题直接跳过。构建或打包被存量用例卡住时，用跳过测试的方式继续，不去分析、修复或逐个排查历史用例的失败原因，也不为变绿去修改无关的历史断言。静态检查、构建和真实运行验收分别报告，没执行的明确写「未执行」。
- 性能评估分宿主、主题/renderer、插件/扩展、发布包与目标平台；写清版本或脏工作树、场景、样本数、单位和未测项。分别记录下载件、解包应用、`app.asar`、按需插件；不得用 `out/`、开发进程瞬时内存或其他架构的数字代替发布指标。具体口径见[宿主开发指南](docs/site/plugin/host-development.md#性能与包体评估)。
- 修改前检查工作区，保留已有改动；遇到未知并发改动先确认，不用 reset/checkout 覆盖，不擅自提交或推送。
- 打包图标只认 `build/icon.{icns,ico,png}`；`assets/icons` 是运行时资源。系统关联声明同步 `build/open-with.json` 与 builder；通用运行时/许可证不能为减包体随意裁剪。
- 原生 helper 增删或改名时，一起核对 `scripts/build-native.mjs`、builder 的平台 `extraResources`、`native-release.mjs` 的文件清单与 `release-manifest.mjs` 的格式规则。可执行文件验证目标架构；可移植脚本按平台、文件名和格式精确识别，不靠放行任意文件绕过校验。
- 不提交 `out/`、`release/`、插件 `dist/`、用户数据或临时验证产物。提交前保证所需 typecheck、静态边界、生成一致性和两仓 diff 检查通过；未执行的目标平台行为明确标注。
