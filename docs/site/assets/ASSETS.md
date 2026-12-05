# 官网资源说明

产品页只使用本目录内的静态图像与字体，不在运行时读取嵌套插件仓库，也不请求远程字体。资源随站点发布；插件开发文档的 Docsify 依赖另见 `../plugin/index.html`。

## 插件目录与图标

- `catalog.json` 是仓库根目录下 `eNest_plugin/plugins/*/plugin.json` 的展示快照，当前收录 **38 个插件**：效率 14、开发 17、设计 4、媒体 1、其它 2。主题插件「素描本」计入目录，源码内置默认主题不计入。
- 每项包含 `id`、`slug`、`name`、`description`、`category`、`icon`。名称、说明和分类来自 manifest；首页可采用更简短的展示说明，但不能改变能力边界。
- `plugins/{slug}.svg` 复制自对应插件 `public/assets/market/icon.svg`，保持原始图标，不重新绘制。图标快照与官网目录条目一一对应，包括开发版可选插件 `free-canvas` 和 `free-desktop`。
- 更新目录时同时更新 JSON、首页静态卡片和图标。首页计数包含工具与主题，因此统一称为「插件」，不使用旧的工具数量推断当前目录。目录里可展开的星图保留 33 枚精选插件图标，不代表完整目录数量。
- 目录是源码项目的展示，不是发行附件清单；安装版本与可用性以插件市场和实际发布资料为准。

## 产品标志与许可

`icons/enest-icon-256.png` 是 eNest 产品标志的站点副本，来源为宿主仓库的 `assets/icons/enest-icon-256.png`。产品与官方插件图标保留其来源标识；涉及第三方产品的名称与标志仍归各自权利人。

宿主源代码许可见仓库根目录 `LICENSE`（Apache License 2.0）。不要将宿主许可自动套用于第三方标志或供应商资源；需要再分发时核对相应来源的许可。字体使用单独的 OFL 许可，见下节。

## 软件界面截图

`screens/` 仅保留官网正在使用的九张 WebP。2026-11-30 从当前源码构建并重启 macOS 上的 eNest（宿主 `0.0.1`），分别指定独立的 `ENEST_TEST_USER_DATA` 和 `ENEST_TEST_DATA_ROOT`，不复制用户档案。主窗中的 23 个已安装插件是本次演示选择，不是官方插件总数。

| 文件 | 来源与内容 | 像素尺寸 |
| --- | --- | --- |
| `screens/native-shell-light.webp`、`screens/native-shell-dark.webp` | 同一原生主窗口的默认主题，浅色与深色；精选卡片使用更新后的市场图 | 1200 × 800 |
| `screens/native-quick-empty.webp` | 原生 Quick 的常用入口，搜索框为空 | 720 × 236 |
| `screens/native-quick-search.webp` | 在 Quick 输入「番茄钟」后的搜索结果 | 720 × 249 |
| `screens/native-quick-plugin.webp` | Quick 中打开的番茄钟，计时尚未开始 | 720 × 545 |
| `screens/native-markdown.webp` | 原生主窗中编辑现场输入的《工作台使用手记》 | 1200 × 800 |
| `screens/native-json.webp` | 原生主窗中格式化公开示例 JSON | 1200 × 800 |
| `screens/native-calculator.webp`、`screens/native-pomodoro.webp` | 宿主内的原生插件内容区：计算结果与历史、番茄钟与专注统计 | 1200 × 800 |

主窗和 Quick 按指定窗口捕获，不含系统桌面、菜单栏或其他软件；插件内容区按 2 倍像素采集后等比缩小。Quick 保留窗口实际比例，不套用插件市场的 3:2 规格。网页上的可拖动窗口只是排列演示，不是操作系统桌面、自由画布或自由桌面的截图。生成背景与软件截图始终分开保存。

根 README 中的设置、Quick 和数据库也来自本次隔离原生实例；数据库连接表单没有连接或保存。游戏盒子、漫画屋两张来自当前插件在 Electron 中运行的桌面布局，数据与封面均为离线演示，不代表联网或下载成功。替换图片时同步尺寸、替代文本和内容哈希。截图只证明当时显示的界面，不是发布或跨平台功能验收。

## 首屏照片带

`reel/` 中的 14 张竖图均为已有截图的局部（224 × 336），未重绘界面。点击后打开完整的 1200 × 800 截图。已有原图复用 `screens/`，其余保存为 `reel/*-full.webp`，网页不访问插件仓库。封面中的山景和配色来自插件自己的演示内容。

| 缩略图名称 | 完整截图来源 |
| --- | --- |
| `shell-light`、`shell-dark`、`markdown`、`json`、`calculator`、`timer` | `screens/native-*.webp`；`timer` 对应 `native-pomodoro.webp` |
| `comic`、`games` | 宿主 `assets/readme/desktop-comic-house.png`、`desktop-game-box.png` |
| `clipboard`、`sketchbook` | 对应插件的 `public/assets/market/screenshots/02-images.webp`、`01-market.jpg` |
| `desktop` | `free-desktop/public/assets/market/screenshots/01-workspace.png` |
| `swatches`、`drawboard`、`wallpaper` | `color-picker`、`drawboard`、`wallpaper-wall` 的 `public/assets/market/screenshots/01-main.png` |

## 生成的背景素材

两张背景使用内置 `image_gen` 生成，共两次调用、无修订。仅生成场景底图，不生成或修改软件窗口、文字、产品标志和插件图标。PNG 输出经 FFmpeg 编码为本地 WebP，均为 1586 × 992。它们是 AI 生成的装饰素材，不是实拍桌面或软件功能证据。

| 文件 | 作用 |
| --- | --- |
| `scenes/porcelain-light.webp` | 原首屏的瓷白光影底图，现行首页不加载 |
| `scenes/sage-desktop.webp` | 自由面板演示的浅鼠尾草色抽象壁纸；窗口由网页另行叠加 |

### 首屏背景生成提示词

> Use case: ads-marketing. Asset type: wide product-website background, no foreground product. Create an extremely refined, minimalist porcelain-white architectural light study for a plugin desktop app named eNest. Landscape approximately 16:10. Almost-white porcelain (#F5F7F4), extremely subtle pale sage undertones, a large soft elliptical pool of sunlight and one gently curved pale ceramic surface toward the lower right. Soft physically plausible ambient shadows, restrained spatial depth, no dramatic architecture. Leave the left half and central area airy and quiet for HTML typography and real software window compositing. Editorial product photography quality, matte materials, diffuse daylight. This is only a background plate. Absolutely no text, letters, logos, icons, software UI, screens, devices, furniture, people, or gradients in purple/blue. No visual noise or ornamental objects. The edges should blend toward near-white.

### 自由面板壁纸生成提示词

> Use case: ads-marketing. Asset type: calm desktop wallpaper to support real draggable application windows on a software product website. A beautifully restrained abstract landscape in porcelain white, silvery sage green and light cool gray. Wide landscape 16:10 composition. Broad soft ribbon-like rolling hills flowing diagonally across only the bottom third, subtle matte paper/ceramic surfaces and soft diffuse morning daylight, quiet expansive empty upper and central areas. Apple-quality desktop wallpaper restraint, no shiny plastic, high resolution and clean smooth contours, natural atmospheric depth. Palette predominantly pale sage #DDE7DC and near white #F5F7F4 with touches of muted forest green #9CB5A1. Full-bleed wallpaper image, no frame. Absolutely no people, furniture, objects, screens, devices, UI windows, icons, text, logos, watermarks, purple, blue neon, particles, or busy texture. This is a background only; real captured application windows will be layered by HTML later.

## 本地字体

- `fonts/manrope-latin.woff2`：Manrope 拉丁字符可变字体，400–800。
- `fonts/noto-sans-sc-subset.woff2`：Noto Sans SC 中文字符子集，400–800。它只覆盖采集时的字符集，不保证包含之后新增的全部文案。
- `fonts/fonts.css`：本地 `@font-face`，使用 `font-display: swap`；字体栈保留 `system-ui, sans-serif` 回退，新增字符可由系统字体显示。
- 字体来自 Google Fonts，原始下载地址与版本记录见 `fonts/sources.json`；原始中文子集列表保存在 `fonts/noto-sans-sc-characters.txt`。
- 两种字体均使用 SIL Open Font License 1.1，完整许可为 `fonts/manrope-OFL.txt` 与 `fonts/notosanssc-OFL.txt`。

文案维护不要求重新下载字体。确需更新子集时保留来源记录、字符集与完整许可，并保持无远程字体时的可读回退；不要为了官网文案安装新的字体处理工具。
