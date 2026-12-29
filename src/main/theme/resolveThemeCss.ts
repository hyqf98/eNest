/**
 * resolveThemeCss — 主进程侧主题 Token 解析与 CSS 生成
 * 消费 appearanceService 的权威快照，生成插件页的 CSS 与注入脚本。
 * 旧调用方仅提供 tokens 时，保留原有字体和动画兼容视图。
 */
import type { PluginPreferredColorScheme } from '@shared/types/plugin/presentation'
import type { ResolvedAppearance } from '@shared/types/appearance'
import { appearanceStyleProperties } from '@shared/theme/appearance'
import { resolveLoadingRunner } from '@shared/theme/animationLevel'
import scrollbarCss from '@shared/theme/scrollbar.css?raw'
import applyPluginTheme from '@renderer/features/plugin-window/applyPluginTheme.js?raw'
import { settingsStore } from '@main/settings/SettingsStore'
import { appearanceService } from '@main/theme/appearanceService'

export interface ResolvedThemeCss {
  mode: 'light' | 'dark'
  tokens: Record<string, string>
  appearance?: ResolvedAppearance
}

type PluginTheme = ResolvedThemeCss & { appearance: ResolvedAppearance }
const themeCache = new Map<string, PluginTheme>()
// 与正式外观快照绑定，字体、配色或动画变化会产生新快照，旧脚本可随快照回收。
const injectionScripts = new WeakMap<ResolvedThemeCss, { opaque?: string; transparent?: string }>()
let themeCacheHits = 0
let themeCacheMisses = 0
let themeCacheBuilds = 0
let themeCacheEvictions = 0

/** Keys encode authoritative appearance revisions; expose counts only, never keys or token values. */
export function getThemeCacheMetrics() {
  return {
    hits: themeCacheHits, misses: themeCacheMisses, builds: themeCacheBuilds,
    evictions: themeCacheEvictions, entries: themeCache.size, capacity: 2
  }
}

/**
 * 解析最终注入插件页的 Token。
 * preferred=light/dark 时强制该配色；auto 时跟随壳子（含 system/nativeTheme）。
 * 解析规则只由 appearanceService 管理；这里按 revision 缓存注入 DTO。
 */
export function resolveThemeTokens(
  preferred: PluginPreferredColorScheme = 'auto'
): PluginTheme {
  const appearance = appearanceService.getAppearance(preferred)
  const key = JSON.stringify([appearance.revision, appearance.mode, appearance.requestedMode])
  const cached = themeCache.get(key)
  if (cached) { themeCacheHits++; return cached }
  themeCacheMisses++
  const resolved = Object.freeze({ mode: appearance.mode, tokens: appearance.tokens, appearance })
  injectionScripts.set(resolved, {})
  themeCache.set(key, resolved)
  themeCacheBuilds++
  while (themeCache.size > 2) { themeCache.delete(themeCache.keys().next().value!); themeCacheEvictions++ }
  return resolved
}

/** 将 tokens 渲染为可直接写入页面的 CSS 文本 */
export function themeTokensToCss(
  resolved: ResolvedThemeCss,
  opts?: { transparent?: boolean }
): string {
  const lines = Object.entries(resolved.appearance ? appearanceStyleProperties(resolved.appearance, { baseFontSize: 13 }) : resolved.tokens).map(([k, v]) => `  ${k}: ${v};`)
  lines.push(`  color-scheme: ${resolved.mode};`)
  // 仅首帧样式表使用本地角色变量，主题切换由 data-runner 覆盖。主题数据不能指定图片地址。
  lines.push(`  --enest-runner-image: var(--enest-${resolveLoadingRunner(resolved.appearance?.animation.runner)});`)
  if (opts?.transparent) {
    lines.push('  background: transparent !important;')
  }
  return `:root, html {\n${lines.join('\n')}\n}\n${scrollbarCss}`
}

/**
 * 为构建时内嵌的插件页脚本序列化可信数据，仍由 executeJavaScript 交付，可反复执行。
 */
export function themeTokensToInjectScript(
  resolved: ResolvedThemeCss,
  opts?: { transparent?: boolean }
): string {
  const cached = injectionScripts.get(resolved)
  const surface = opts?.transparent ? 'transparent' : 'opaque'
  if (cached?.[surface]) return cached[surface]
  const general = settingsStore.getPluginAppearance()
  const appearance = resolved.appearance
  const fontStack = appearance ? [appearance.fonts.body, appearance.fonts.heading, appearance.fonts.mono].join(',') : [general.fontFamilyEn, general.fontFamily].filter(Boolean).join(', ')
  const selected = new Set(fontStack.split(',').map(value => value.trim().replace(/^(["'])(.*)\1$/, '$2')))
  const fonts = (general.customFonts ?? []).filter(font => selected.has(font.family)).slice(0, 8).map(font => ({ family: font.family, fileName: font.fileName }))
  const payload = JSON.stringify({ mode: resolved.mode, tokens: appearance ? appearanceStyleProperties(appearance, { baseFontSize: 13 }) : resolved.tokens,
    themeId: appearance?.theme.id, layout: appearance?.layout.variant,
    runner: resolveLoadingRunner(appearance?.animation.runner),
    transparent: Boolean(opts?.transparent), animationLevel: appearance?.animation.effective ?? general.animationLevel,
    font: appearance?.fonts.body ?? [general.fontFamilyEn, general.fontFamily].filter(Boolean).join(', '), fontScale: appearance?.fonts.scale ?? Math.max(.9, Math.min(1.3, Number(general.fontSizeScale) || 1)), fonts })
  const script = `(${applyPluginTheme})(${payload}, ${JSON.stringify(scrollbarCss)})`
  if (cached) cached[surface] = script
  return script
}
