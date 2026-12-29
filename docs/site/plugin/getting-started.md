# 快速开始

插件是运行在 eNest 内的网页，通过 `window.enest` 调用宿主。npm 可以帮 Vue、React 等工程管理依赖和运行脚本。直接写网页、使用其他构建工具或连接已有服务都可以开发插件。

## 直接运行便笺模板

1. 从插件仓复制 `templates/notes/` 到自己的开发目录，保留目录名 `notes`。模板包含 `plugin.json`、`index.html` 和 `assets/`，可以直接加载。[便笺模板](https://github.com/hyqf98/eNest_plugin/tree/main/templates/notes)
2. 打开「设置 → 开发者」，点「＋」选择 `notes/`，点「启动调试」后点「查看」。这一条路径免装依赖，免启动服务。
3. 修改 `assets/app/main.js` 或 `assets/app/style.css` 并保存，运行中的页面会自动重载。按 F12 打开开发者工具。
4. 改成自己的插件时，一起改目录名和 `plugin.json` 中 `id` 的末段，重新选择目录。完整标识决定数据归属。

便笺用宿主私有存储保存文本，支持自动保存和手动重试。模板的 `market.screenshots` 在开发期可以留空。正式打包前要补齐实际截图。

## 选择工具链

| 项目 | 开发入口 |
| --- | --- |
| 浏览器可以直接运行的页面 | 用上面的模板，脚本、样式、图片都可以放在 `assets/` 下 |
| Vue、React 或其他框架 | 通过 npm、pnpm、Yarn 或 Bun 运行工程脚本，见[框架接入](examples.md) |
| 自己启动的开发服务 | 在 `plugin.json` 声明 `development.main`，服务要能返回本插件的 `plugin.json` |
| Make、Deno 等独立工具 | 通过 `enest.dev.json` 指定服务命令或构建命令，见[自定义工具](debug.md#独立工具) |

## 从 Vite 工程开始

以下示例演示如何让 Vite 在保存时只更新改动的模块。使用独立的 `notes/` 工程，图标和说明放在 `public/assets/market/`。在 `plugin.json` 中声明开发服务地址。

```json
{
  "id": "com.example.notes",
  "name": "便笺",
  "version": "0.1.0",
  "description": "保存一段个人便笺",
  "category": "效率",
  "main": "index.html",
  "icon": "assets/market/icon.svg",
  "market": { "readme": "assets/market/README.md", "screenshots": [] },
  "development": { "main": "http://127.0.0.1:5173/" }
}
```

`development.main` 的地址和启动脚本使用同一端口。也可以只配 `package.json` 中的 `enest.dev.url`。需要系统窗口的操作由用户亲手触发，系统权限由宿主统一提示。[系统能力与系统权限](permissions.md)

Vite 工程的 `package.json` 示例

```json
{
  "name": "notes", "private": true, "version": "0.1.0", "type": "module",
  "scripts": { "dev": "vite --host 127.0.0.1 --port 5173 --strictPort", "build": "vite build --base ./" },
  "devDependencies": { "vite": "^8.3.4" }
}
```

在「设置 → 开发者」加载目录后点「启动调试」，eNest 按需启动开发服务。也可以在该目录自行运行脚本。官方插件仓的工程要求见各自的 `package.json`。

创建实际 SVG 图标和 README 后，根 index.html 引用外部脚本：

```html
<!doctype html>
<html lang="zh-CN">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><main><label>便笺<textarea id="note"></textarea></label><button id="save">保存</button><output id="status"></output></main><script type="module" src="/src/main.js"></script></body>
</html>
```

`src/main.js`：

```js
const note = document.querySelector('#note')
const status = document.querySelector('#status')
note.value = await window.enest.storage.get('note') ?? ''
document.querySelector('#save').addEventListener('click', async () => {
  try {
    if (typeof window.enest.storage.commit !== 'function') {
      throw new Error('当前 eNest 不支持持久提交回执，请升级宿主后保存')
    }
    await window.enest.storage.commit([{ op: 'set', key: 'note', value: note.value }])
    status.textContent = '已保存'
  } catch (error) { status.textContent = error.message }
})
```

保存时等待 `commit` 返回持久提交回执。`storage.set` 只表示写入已排队，失败或回执不确定时按[存储标准](storage.md)处理。页面使用外部脚本。

## 打包与安装

1. 补 1–8 张 1200×800 的真实运行截图，写入 `market.screenshots`。静态模板存放在 `assets/market/screenshots/`，Vite 源码工程存放在 `public/assets/market/screenshots/`。[图标与截图规格](manifest.md#图标与截图规格)
2. 静态模板可直接取 `plugin.json`、`index.html`、`assets/`。编译型工程用自己的工具生成同样的目录，引用相对路径，并写入去掉 `development` 的 `plugin.json`。官方仓的构建器会自动写入。
3. 在插件市场的「安装插件」选择发布文件夹，或把上述内容压缩成根目录含 `plugin.json` 的压缩包再拖入 eNest。也可用插件仓的打包工具校验并生成 `.enestplugin`。[工程与发布格式](structure.md#构建与打包)

TypeScript 工程通过插件仓库的 `@enest/plugin-sdk` 获取声明；SDK 与实际 preload 同源生成，未发布到 npm 前使用 workspace 或本地 file 依赖。见[API 类型](api-types.md)。
