# eNest 官方文档

`docs/` 放两样东西：给外部用户看的官网和官方插件开发文档，以及只给维护者看的内部技术文档。不放开发过程、阶段汇报、审计结论或运行产物。

| 入口 | 给谁看 | 内容 |
| --- | --- | --- |
| [产品首页](site/index.html) | 外部用户 | 软件定位、窗口形态、插件目录与使用场景 |
| [下载说明](site/download.html) | 外部用户 | 真实发行入口、平台包与安装注意事项 |
| [官方 API 与开发指南](site/plugin/README.md) | 外部用户 | 清单、公共 API、亲手操作限制、系统权限、存储、生命周期、主题、设置与 MCP |
| [内部技术文档](internal/README.md) | 维护者 | 内部技术方案的设计、取舍和约束，按分支和日期归档 |
| [网站维护](site/README.md) | 维护者 | 本地预览、内容来源与 GitHub Pages 发布方式 |

GitHub Pages 发布根保持为 `docs/site/`，由 `.github/workflows/deploy-pages.yml` 发布；API 文档与产品页共用同一站点，不需要重新部署另一套文档服务。`docs/internal/` 是单独的内部文档目录，不在发布范围内，不会被发布到网站。

宿主的性质与开发约束统一在根 [AGENTS.md](../AGENTS.md)，项目命令在根 [README.md](../README.md)。官方 API 的可同步 Markdown 是 `docs/site/plugin/`；插件仓的 `docs/developer/` 是生成副本，不单独维护。

更新能力时直接修改对应指南和产品说明，不另建工程报告目录。内部技术文档的存放和命名规则见根 [AGENTS.md](../AGENTS.md#内部技术文档的存放与命名)，新增后登记到 [内部技术文档清单](internal/README.md)。验证输出放在被忽略的 `.cache/verification/`，临时文件完成后清理；当次验证结果在任务回复中说明。
