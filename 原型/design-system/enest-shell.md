---
name: enest-shell
sources:
  - src/renderer/styles/tokens.css
  - src/shared/theme/defaultTheme/package.ts
  - eNest_plugin/packages/plugin-kit/glass.css
---

# enest-shell

eNest 宿主默认主题的变量。颜色和字体取自 `src/renderer/styles/tokens.css` 与默认主题包，圆角和控件尺寸取自插件共享层 `glass.css`。深色模式的值写在括号里。

## Colors

| Token | Value | Use |
| --- | --- | --- |
| `--bg` | `#f5f5f7`（深 `#1c1c1e`） | 插件最底层背景 |
| `--surface` | `#ffffff`（深 `#2c2c2e`） | 卡片、弹层、侧栏底色 |
| `--surface-2` | `#eef0f5`（深 `#363638`） | 次一级底色、悬停行、输入框 |
| `--surface-3` | `#e5e7ed`（深 `#444446`） | 更深一级、分割块 |
| `--text` | `#1d1d1f`（深 `#f5f5f7`） | 主文字 |
| `--text-2` | `#5f6066`（深 `#b8b8bd`） | 次要文字、说明 |
| `--text-3` | `#86868b`（深 `#8e8e93`） | 弱提示、占位 |
| `--accent` | `#007aff`（深 `#0a84ff`） | 唯一强调色：主按钮、选中态、链接 |
| `--accent-contrast` | `#ffffff`（深 `#292c2e`） | 强调色上的文字 |
| `--ok` | `#34c759`（深 `#30d158`） | 成功、已安装标记 |
| `--warning` | `#ff9f0a` | 有更新、需要注意 |
| `--danger` | `#ff3b30`（深 `#ff453a`） | 卸载、失败 |
| `--border` | `rgba(30,30,34,.10)`（深 `rgba(255,255,255,.12)`） | 卡片和分割线 |
| `--border-strong` | `rgba(30,30,34,.18)`（深 `rgba(255,255,255,.20)`） | 输入框、悬停边框 |

## Fonts

| Token | Value | Use |
| --- | --- | --- |
| `--font` | `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif` | 全部界面文字，基准 14 像素 |
| `--font-mono` | `ui-monospace, SFMono-Regular, Menlo, monospace` | 路径、代码块、信息头 |

## Spacing

| Token | Value | Use |
| --- | --- | --- |
| `--sp-1` | `4px` | 图标和文字之间 |
| `--sp-2` | `8px` | 同组元素之间 |
| `--sp-3` | `12px` | 卡片内边距 |
| `--sp-4` | `16px` | 分组之间 |
| `--sp-5` | `20px` | 区块内边距 |
| `--sp-6` | `24px` | 页面左右留白 |

## Radii

| Token | Value | Use |
| --- | --- | --- |
| `--r-control` | `10px` | 按钮、输入框、开关 |
| `--r-card` | `14px` | 卡片、设置分组 |
| `--r-panel` | `20px` | 弹层 |

## Usage

1. 强调色只有 `--accent` 一个。选中态、主按钮、链接都用它，不另引入第二种品牌色。
2. `--ok` `--warning` `--danger` 只用于状态标记和危险操作，不做装饰。
3. 卡片不画重边框，用 `--surface` 和 `--bg` 的色差区分。分割线用 `--border`。
4. 等宽字体只用在路径、代码、信息头三处。
