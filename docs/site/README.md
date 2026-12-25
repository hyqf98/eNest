# eNest 产品官网与插件文档

GitHub Pages 从 `docs/site/` 发布。产品页使用静态网页与本地素材，直接通过静态服务器预览。`plugin/` 是独立的插件开发文档，使用 Docsify。

## 入口与内容

| 页面 | 内容 |
| --- | --- |
| [首页](index.html) | 主题拼图、样式调节、Quick 小窗口、桌面布局、水滴屏、独立窗口、性能监控、Agent 与 MCP、插件画廊和目录 |
| [下载](download.html) | 已发行的安装包、签名情况、使用与更新说明 |
| [开发文档](plugin/) | 插件与主题开发指南 |

首页一屏一个场景，按浏览器原生滚动停靠。缩放文字、小屏和展开目录时允许场景按内容增长。减少动态效果时保留手动切换、放大和拖动。没有脚本时可以直接阅读静态目录、查看截图和下载安装包。

小窗口工具、水滴屏、窗口拖动和 Agent 调用使用网页内的演示状态。便签、待办、画板和计时只在当前页面内保留。网站的明暗偏好沿用开发文档使用的 `enest-site-theme`，网站背景与插件收藏分别保存到 `enest-site-scene` 和 `enest-site-favorites`。

## 维护

1. 在 `assets/appearance.js` 恢复外观偏好。在 `assets/scenery.css` 维护全站背景，在 `assets/landscape.*` 维护首屏。开发版水滴屏和性能监控的发布状态以正式发行记录为准。
2. 插件目录按插件仓的 `registry.json` 选取条目。对照各插件的 `plugin.json` 同步名称、分类、图标和展示素材。同步更新 `assets/catalog.json` 和首页静态目录，保留 `#plugin-{slug}` 及完整插件标识两种链接。搜索和小窗口直接读静态目录。
3. 资源来源见[素材清单](assets/ASSETS.md)。替换脚本和样式表时，更新两页资源地址中 `v` 参数为对应文件 SHA-256 摘要的前 10 个字符，供浏览器区分缓存。
4. 下载页依据 [0.1.0 发行附件](https://github.com/hyqf98/eNest/releases/tag/v0.1.0) 提供 macOS、Windows 和 Linux 共 6 个安装包。后续发版时按实际附件名称、系统架构和签名状态更新。

## 预览与发布

在仓库根目录运行以下命令。

```bash
python3.13 -m http.server 8080 --bind 127.0.0.1 --directory docs/site
```

打开 [首页](http://127.0.0.1:8080/)、[下载页](http://127.0.0.1:8080/download.html) 或 [开发文档](http://127.0.0.1:8080/plugin/)。使用相对路径，兼容仓库子路径部署。

`.github/workflows/deploy-pages.yml` 在 `main` 上的站点文件更新时上传 `docs/site/`。桌面应用通过独立流程发行。
