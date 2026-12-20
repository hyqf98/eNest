# 工作台驱动扩展与市场

数据库和中间件各自是一个可启动的 `.enestplugin`。工作台提供连接列表、编辑器、公共视图和设置；驱动由工作台管理，不单独出现在 eNest 首页。数据库工作台随包提供 MySQL，其他数据库驱动与所有中间件驱动按需添加。打开工作台、恢复连接、打开关联文件或执行 MCP 工具，不会自动下载、信任驱动或连接数据库。

| 工作台 | 官方源码目录 | 首批驱动 ID |
| --- | --- | --- |
| 数据库 | `extensions/database/` | `mysql`、`postgres`、`redis`、`mongodb`、`tdengine`、`sqlite` |
| 中间件 | `extensions/middleware/` | `kafka`、`rabbitmq`、`mqtt`、`rocketmq`、`activemq`、`pulsar` |

## 使用与迁移

- 在数据库的「设置 → 数据库驱动 → 驱动市场」或中间件的「设置 → 驱动 → 驱动市场」中管理驱动。在线目录在后台刷新；下载某个驱动时，仍可以导入其他驱动的 ZIP 或打开其他已安装驱动的设置。安装前核对**来源、版本和 SHA-256**，在原生窗口确认。安装后无需联网即可复用；连接远程数据库或消息服务仍需网络。
- 浏览驱动列表只读清单，不加载协议代码。后台保留有会话、视图或补全请求正在使用的模块，另缓存最近使用的两个空闲模块；被移出缓存的驱动下次使用前会重新校验安装文件，不需要重新下载。
- 「驱动目录」按驱动 ID 合并本机清单、有效在线来源的已发布版本和已读取的本地 ZIP，不用预置名称补行。「已安装」只显示本机清单；同一驱动的其他版本按需展开。单个在线来源更新失败，不显示该来源的旧版本；本机驱动和其他可用来源不受影响。
- 无法读取本机清单时，市场不显示驱动名、数量或安装操作，只显示当前状态、可展开的错误详情和「重试」。这不等于未安装驱动，也不会删除已有连接或工作草稿。
- 「来源」可添加 GitHub `owner/repo`，也可用「本地包目录 → 选择目录」选择一个只读目录（开发时可选 `dist/extensions/`）。本地目录只列顶层符合 `<target>-<id>-<version>.zip` 命名的文件；浏览不解压、不执行或自动安装。重开市场时只复用当前实例的目录句柄，重新读取成功才显示目录名和包；重载插件后需重选。「刷新目录」重新读取当前来源。点击安装时，工作台核对 ZIP 内清单与所选驱动、版本及平台，并显示原生信任确认；单个 ZIP 仍可手动导入。内置驱动显示随包大小，在线包或本地 ZIP 显示压缩大小，已安装扩展显示磁盘占用，均不代表内存。
- 标有「内置」的 MySQL 与单独 ZIP 同源，随数据库插件提供，不向宿主添加驱动或默认连接。内置版不可单独卸载；显式信任的 ZIP 或在线版本可覆盖它。停用覆盖版不会自动切换到内置版；「恢复内置版」移除覆盖版，不删除连接或驱动设置。停用、替换、卸载或回退前，先关闭占用驱动的会话和独立视图。
- 卸载驱动不会删除工作台保存的连接，也不会删除外部数据库文件。旧 DuckDB 连接保留，但不再提供驱动；eNest 自己保存设置的数据库不受影响。SQLite 文件关联仍由数据库工作台接收，若缺少驱动须手动安装 SQLite。
- SQLite 在打开连接时才启动由宿主管理的查询进程。取消正在执行的 SQL 会关闭**该连接**并回滚未提交事务，其他连接不受影响。继续查询需重新连接；内存库不会在重连后保留。
- Redis 只在数据库市场，Streams、消费组和 Pub/Sub 在连接的驱动视图中。旧中间件 Redis 记录可显式导出脱敏 JSON，再从数据库工作台导入；不会跨插件搬移密码或密钥引用，需重新输入凭据。不是单节点的拓扑请手工核对和重建。

## 编写驱动

SQLite 查询进程的入口按 CommonJS 源码维护在 `extensions/database/sqlite/backend/sqlite.worker.cjs`。扩展只分发一个后端 bundle，所以构建时将入口作为文本嵌入，由宿主指定的可执行文件在独立进程运行；不在 TypeScript 模板串中维护另一份脚本，也不在用户数据目录生成可执行脚本。SQLite 补全只分批读取表/视图的列、主键标记和外键，不读取业务行或无关索引；完整索引仍由表详情按需读取。

官方驱动与工作台共仓便于同步契约，驱动依赖只写在自己的 `package.json`，不要写回工作台。确实要随父插件提供的可移植官方驱动，显式列入父插件 `package.json` 的 `enestBackend.bundledExtensions`（例如 `{"target":"database","ids":["mysql"]}`）。构建从同一份扩展源码生成私有 `backend/bundled-extensions/` 资源和摘要；列出清单或打开市场不会执行驱动。第三方可独立建仓，不需要改宿主、注册 IPC 或加入一级插件列表。数据库示例见 `extensions/database/sqlite/`，中间件示例见 `extensions/middleware/rocketmq/`，自绘页面可参考 Redis 的 `views/messages/` 或 Kafka 的 `views/brokers/`。

ZIP **根目录直接**包含 `extension.json`、`backend/index.cjs`；可选项为 `views/<页面 ID>/` 下的静态资源及后端的许可证/NOTICE。不能再套源码目录、携带 `node_modules`、`.node`、软链接或安装脚本。v1 是可移植 JavaScript 后端：一个自包含 CJS，Node 内建依赖可外置，不能依靠开发机的 npm 解析路径。平台有限制时声明 `platforms`（如 `darwin-arm64`）。压缩包最多 32 MiB，解包最多 64 MiB，单文件最多 24 MiB、总数最多 1024。

下面是一个数据库清单片段；`descriptor` 的可用能力必须与真实后端一致，不要声明未实现的方法。

```json
{
  "schemaVersion": 1, "apiVersion": 1, "target": "database",
  "id": "sample-sql", "name": "Sample SQL", "version": "1.0.0",
  "entry": "backend/index.cjs",
  "descriptor": {
    "label": "Sample SQL", "family": "sql", "language": "sql", "transport": "native",
    "capabilities": { "connect": { "state": "available" }, "query": { "state": "available" } },
    "settings": [{ "key": "poolSize", "label": "连接池大小", "type": "number", "default": 4, "min": 1, "max": 16 }],
    "editor": { "mode": "sql", "quote": "\"", "keywords": ["EXPLAIN"], "functions": [{ "name": "ABS", "parameters": ["value"] }] }
  }
}
```

`backend/index.cjs` **默认导出**对应目标的 provider。数据库契约见 `plugins/database/backend/drivers.ts`，中间件见 `packages/middleware-driver/types.ts`。在 provider 中实现连接、关闭及已声明的操作。提交设置后，在新连接的配置中消费它；普通设置仅保存非敏感值，密码走工作台密钥引用。不要在初始化阶段创建连接池、订阅或启动线程。协议实际使用时才加载，并在取消、断开或退出时回收。

数据库编辑器按 `descriptor.editor.mode` 选择 `sql`、`json` 或 `text`；协议语义 `language` 与通用编辑模式分开，SQL 方言由 `descriptor.editor` 声明。中间件以 `descriptor.completionRules` 声明目标名、Header 等建议。需要可执行的自定义提示时在清单**顶层**声明 `"completion": true`：数据库提供 `driver.complete(input, catalog)`，SQL 可补充通用 Worker 候选；中间件导出 `completion(input)`，按用户显式请求补充名称和 Header。候选呈现与快捷键在工作台，协议词表、模板与对象查询在驱动。不要为收集候选向用户索取凭据或执行写入。

数据库查询结果可用 `format` 与可选的纯数据 `formatMeta` 描述形状。`key-value` 和 `document` 分别对应键值、文档视图；驱动声明 `timeSeries` 且结果包含时间列时可进入时序视图。`formatMeta` 只放 `version`、`defaultView`、`keyType`、`timeColumn`、`metricColumns`、`documentIdColumn` 等描述字段，不传组件名、样式或可执行内容。未知格式、缺少适用列以及 Quick 小窗回退到通用结果网格。专用视图与关系表格共用结果标签、来源说明、导出、错误和助手上下文，不接管查询或事务规则。

`descriptor.settings` 可声明 `text`、`number`、`boolean`、`select` 字段。特殊交互可在清单顶层的 `views` 声明 `{ "id":"brokers", "title":"Broker 拓扑", "type":"view", "entry":"views/brokers/index.html", "actions":["overview"] }`；专属设置页使用 `type: "settings"`。页面用外部脚本和样式文件。工作台通过受限 iframe 传入 `enest.extension.view.v1` 和一个 `MessagePort`；页面发送 `{id,action,input}`，接收 `{id,value}` 或 `{id,error}`，并可接收 `theme` 消息。页面不能直接获取 eNest preload、连接凭据、任意文件或网络地址。业务操作仍由父工作台验证清单、会话和写入确认，页面退出即撤销委托。

初次握手及后续的 `theme` 消息均携带 `theme.dark` 和 `theme.tokens`。自绘页面使用 `--surface`、`--surface-2`、`--text`、`--text-2`、`--border` 与所在工作台对齐。输入框可使用 `--border-strong`（旧工作台回退到 `--border`），危险操作可使用 `--danger`。主按钮背景与文字用配对的 `--accent`、`--accent-contrast`；不要写死深色模式的文字颜色。

自绘设置页不依赖数据库或中间件会话，且只能声明 `settings.read`、`settings.save`。前者接收空对象，返回本驱动已声明的非敏感设置；后者使用 `{values:{字段名: 值}}`，工作台校验字段归属、类型、范围及当前版本后按驱动分别持久化。不同驱动同时保存不会覆盖彼此；设置页应在收到保存成功响应后再提示用户。沙箱不允许原生表单提交：请使用 `type="button"` 的保存按钮，通过 `reportValidity()` 校验后走消息端口，不要依赖 `submit` 事件。真实示例是 MySQL 的 `views/pool-settings/`。

设置列表只显示已启用且有配置的驱动。每个 `type: "settings"` 页面都有独立入口；从市场打开有多个设置页的驱动时，用户先选择页面。未声明设置页但声明了 `descriptor.settings` 时，工作台按字段生成一张标准表单。`type: "view"` 是会话视图，不出现在设置列表。

工作台已显示清单里的设置页标题，页面从第一个字段开始即可。设置页可通过同一端口发送 `{type:"layout", contentHeight:148}`，高度为包含内边距的正整数 CSS 像素，不需要操作 ID 或回执。建议用 `ResizeObserver` 观察随内容自然撑开的表单容器，而不是 iframe 视口本身。工作台将显示高度限制在 96–640 像素及可用视口内；较长的页面仍可滚动。未上报高度的页面不受影响，仍使用默认高度。

## 分发与信任

从插件仓根目录执行：

```sh
npm run extensions:pack -- --target database --id mysql
npm run extensions:pack -- --all
```

默认输出 `dist/extensions/<target>-<id>-<version>.zip`，可直接线下导入。**在线分发**还需要把 ZIP 上传到对应 GitHub Release，并将标准索引放在仓库 **`main` 根目录**。上传附件与生成索引必须使用同一份 ZIP。索引的 `repository` 必须匹配仓库身份。生成单次发布索引时，`--out` 仅放本次发布的 ZIP，`--previous` 指向上一次索引。例如：

```sh
npm run extensions:registry -- --repository owner/repo --tag extensions-database-mysql-v0.0.2 --out dist/extensions --previous extensions-registry.json
```

工具生成 `dist/extensions/extensions-registry.json`，含每个版本的 `target/id/version/tag/asset/sha256/size` 等字段。相同身份和版本不允许用不同字节覆盖。客户端下载有界 HTTPS 资源并校验索引、ZIP 大小、哈希、清单及目标；不会执行远程 JS 或自动追踪移动的 `latest` 包。没有已发布 ZIP 时发布索引保持为空，不能用虚构的资产地址填充；这不影响浏览工作台自带的名称目录或使用本地包。

官方仓使用 `extensions-<target>-<id>-v<version>` 标签只发布一个驱动；首次批量发布可用 `extensions-all-YYYY.MM.DD`。该工作流不抢占一级插件的 GitHub `latest`，也不回写一级 `registry.json`。驱动只保存在父插件私有扩展目录，与宿主设置数据库及连接记录分开。

**安全边界：页面隔离不等于 Node 沙箱。** 已批准的 provider 以工作台本机后端的完整权限运行；摘要证明内容一致，不证明作者可信。第三方 ZIP、在线更新和手动导入都适用同一信任边界。

## 本地验收

先构建宿主（`npm run build`），再从插件仓根目录用 Node.js 24 生成待测包。以下命令不发布到 GitHub：

```sh
node scripts/pack-plugin.mjs database middleware --out=dist/workbenches
npm run extensions:pack -- --all
ENEST_TEST_EXTENSION_ZIPS_DIR="$PWD/dist/extensions" ENEST_MW_EXTENSION_ZIPS="$PWD/dist/extensions" \
  node --test --test-concurrency=1 scripts/tests/workbench-extension-lifecycle.test.mjs \
    plugins/database/tests/backend/packaged-drivers.test.mjs plugins/middleware/tests/backend/middleware-backend-contract.test.mjs
ENEST_DB_NATIVE=1 ENEST_MW_NATIVE=1 node --test --test-concurrency=1 \
  plugins/database/tests/database-drivers.native.test.mjs plugins/middleware/tests/middleware-drivers.native.test.mjs
```

Electron 用例需要本机图形会话；若宿主不在插件仓的上级目录，设置 `ENEST_HOST_ROOT`。用例使用临时用户目录和独立 SQLite 文件，自动应答文件选择与确认对话框。网络协议使用回环夹具，在线索引使用受控响应；这不能替代目标数据库版本、TLS、集群配置或真实 GitHub Release 的联调。
