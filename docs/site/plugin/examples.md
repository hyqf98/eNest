# 可运行示例与框架接入

所有插件都用 `plugin.json` 声明页面入口 `index.html`，通过 `window.enest` 访问宿主。静态网页和编译后的页面都应使用外部脚本。[快速开始](getting-started.md)

## 原生 JavaScript

复制插件仓的 `templates/notes/`，从「设置 → 开发者」选择该目录。`index.html` 使用 `./assets/app/main.js` 和 `./assets/app/style.css`，保存后宿主自动重载。可以跳过包管理器和编译步骤。[便笺模板](https://github.com/hyqf98/eNest_plugin/tree/main/templates/notes)

## 从框架模板创建工程

在空的工作目录中按需选择一条命令。以下两条都创建名为 `notes` 的目录。[Vite 官方模板](https://vite.dev/guide/)

```bash
npm create vite@latest notes -- --template react
npm create vite@latest notes -- --template vue
```

1. 把便笺模板的 `plugin.json` 复制到工程根，将 `assets/market/` 复制到 `public/assets/market/`。在清单中添加 `"development": { "main": "http://127.0.0.1:5173/" }`。
2. 在 `package.json` 中设置 `"name": "notes"`、`"type": "module"` 和与清单相同的 `version`。启动脚本设为 `"dev": "vite --host 127.0.0.1 --port 5173 --strictPort"`，构建脚本设为 `"build": "vite build"`。
3. 用下面的入口替换演示页，移除框架示例中用不到的 `public/` 根文件及其引用。Vite 会把该目录原样复制进发布包。`base: './'` 让生成的资源地址相对于入口。[Vite 静态资源](https://vite.dev/guide/assets) · [Vite 构建配置](https://vite.dev/guide/build)
4. 从开发者页加载 `notes/` 并启动调试。也可以用 pnpm、Yarn、Bun 或自己的工具准备项目。[启动命令](debug.md#入口与命令)

## Vite + React

React 模板使用 React、ReactDOM、Vite 和 `@vitejs/plugin-react`。配置如下。

```js
// vite.config.js
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({ plugins: [react()], base: './', build: { outDir: 'dist' } })
```

index.html 提供 `<div id="root"></div>` 和外部 `<script type="module" src="/src/main.jsx"></script>`。

```jsx
// src/main.jsx
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
function App() {
  const [mode, setMode] = useState(window.enest.getLaunchMode())
  useEffect(() => window.enest.onModeChange(mode => setMode(mode)), [])
  return <main data-mode={mode}>当前启动模式：{mode}</main>
}
createRoot(document.querySelector('#root')).render(<App />)
```

## Vite + Vue

Vue 模板的 `index.html` 提供 `<div id="app"></div>`，并引用外部模块 `/src/main.js`。

```js
// vite.config.js
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
export default defineConfig({ plugins: [vue()], base: './', build: { outDir: 'dist' } })
```

```js
import { createApp } from 'vue'
import App from './App.vue'
createApp(App).mount('#app')
```

```vue
<!-- src/App.vue -->
<script setup>
import { ref, onMounted, onUnmounted } from 'vue'
const mode = ref(window.enest.getLaunchMode())
let off
onMounted(() => { off = window.enest.onModeChange(next => { mode.value = next }) })
onUnmounted(() => off?.())
</script>
<template><main :data-mode="mode">当前启动模式：{{ mode }}</main></template>
```

Vue/React 的卸载清理还不能替代插件生命周期：后台暂停动画和轮询，在 `onBeforeClose` 保存业务状态。全部网络和系统能力通过 SDK。

独立工程发布前，将去掉 `development` 并补齐截图的清单写到 `dist/plugin.json`。官方仓的构建器会自动写入清单。[工程与发布格式](structure.md#构建与打包)

## 其他工具

自己的编译器能输出网页和相对路径资源，就可以复用同一套发布格式。查看 [Make 构建与 Deno 服务示例](debug.md#独立工具)。

## 官方参考

[官方插件仓库](https://github.com/hyqf98/eNest_plugin/tree/main/plugins)的 `plugins/` 是实际示例；按对应功能读取 `src` 与 README，而不是复制打包后 JS。表中为完整插件 ID，源码目录使用最后一段短名：

| 示例 | 学习内容 |
| --- | --- |
| `com.github.eNest.todos` | 持久化、编辑与列表布局 |
| `com.github.eNest.sketchbook` | 声明式主题、Workspace、Quick 与设置页面 |
| `com.github.eNest.database` | 数据库句柄、局部表格滚动与会话清理 |
| `com.github.eNest.ssh` | 私钥能力、终端与文件传输 |
| `com.github.eNest.net-kit` | HTTP、宿主 WebSocket、订阅清理 |

系统集成示例按最小功能阅读；新插件不用默认携带它们的全部能力。
