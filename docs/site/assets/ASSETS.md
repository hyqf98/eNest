# 官网素材来源

## 产品与插件

产品标志来自宿主仓库的 `assets/icons/enest-icon-256.png`。插件目录按插件仓库 `registry.json` 中的 52 个条目制作，含效率 17、开发 18、设计 6、媒体 7、其它 4。目录包括可选主题「素描本」，默认内置主题随 eNest 提供。

| 目录 | 来源与用途 |
| --- | --- |
| `plugins/` | 插件工程 `public/assets/market/icon.svg` 的站点副本，按插件目录名命名 |
| `previews/` | 取各插件市场清单里的首张截图，剪贴板选用图片示例。统一编码为 1200 × 800 的 WebP 文件 |
| `scenes/` | 默认主题 `src/renderer/themes/default/scenery/` 中的烟江行舟、晴空海岸原画，以及行舟、落篙、岸亭、海浪和流星素材 |
| `videos/` | 仓库首页的[插件化宣传片](videos/enest-plugins.mp4)与[播放封面](videos/enest-plugins.webp)。视频使用项目界面素材和操作动画，封面取自晴空海岸插件市场和片中的待办小窗口。 |

网站使用自己的样式表呈现暖色玻璃、石墨玻璃，以及素描本的纸张纹理。网站里的主题拼图、桌面排列、局部视差和小工具均属于网页演示。

## 窗口实拍

`screens/` 中的图片来自 macOS 上本机 eNest 开发构建。拍摄时分别指定 `ENEST_TEST_USER_DATA` 和 `ENEST_TEST_DATA_ROOT` 两个隔离目录，使用已构建的官方插件和市场目录。涉及多层窗口的图片根据窗口内各内容区的实际位置合成。图中已装数量取决于演示环境。

| 文件 | 内容 | 像素尺寸 |
| --- | --- | --- |
| `river.webp`、`coast.webp`、`glass.webp`、`sketchbook.webp` | 同一插件市场的四种外观 | 1200 × 800 |
| `quick-*.webp` | 五个画境下的 Quick 常用入口 | 720 × 236 |
| `timer-screen.webp` | 番茄钟的小窗口布局 | 720 × 545 |
| `classic.webp`、`orbit.webp` | 番茄钟的桌面布局，分别使用经典顶栏和展开的悬浮圆轨 | 1200 × 800 |
| `performance.webp`、`performance-detail.webp` | 性能页和展开的进程明细。图中数值只反映采集瞬间 | 1200 × 800 |
| `droplet.webp` | 通用设置中水滴屏的活动与消息预览 | 400 × 288 |

性能监控使用 macOS 上的开发构建在隔离目录打开计算器、番茄钟、待办清单和配色卡。首页内嵌 22 帧回放数据，时长约 21 秒。处理器与整机负载按整机容量计，插件行按单核计。内存按 1,048,576 字节折算。记录仅含相对时间和界面读数。

## 字体与许可

1. 英文标题使用 Instrument Serif，随附 [字体许可证](fonts/instrument-OFL.txt)。[字体来源](https://fonts.gstatic.com/s/instrumentserif/v5/jizBRFtNs2ka5fXjeivQ4LroWlx-2zI.ttf)
2. 西文界面使用 Manrope，中文优先使用设备上的字体。原站字型文件的来源及授权见[字体清单](fonts/sources.json)。
3. 宿主代码许可见仓库根目录 `LICENSE`。产品标志、插件图标和第三方素材的权利归各自权利人。
