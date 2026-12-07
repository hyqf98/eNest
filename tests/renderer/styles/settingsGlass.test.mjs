// 磨砂材质与文字、浮层各有层次；深色、减少透明度和动画降档不能遮盖选中态。
import assert from 'node:assert/strict'
import test from 'node:test'
import { transform } from 'esbuild'
import { readCss } from '../../fixtures/read-css.mjs'

const settings = readCss(new URL('../../../src/renderer/themes/default/settings/settings.css', import.meta.url))
const app = readCss(new URL('../../../src/renderer/styles/app.css', import.meta.url))
const rule = (source, selector) => source.split(`${selector} {`)[1]?.split('}')[0] ?? ''

test('settings cards keep text and popups outside their independent glass material layer', () => {
  const card = rule(settings, '.page-settings :is(.s-card, .account-card)')
  assert.match(card, /background: transparent/)
  assert.match(card, /backdrop-filter: none/)
  assert.match(card, /isolation: isolate/)
  const paint = rule(settings, '.page-settings :is(.s-card, .account-card)::before')
  for (const value of ['position: absolute', 'z-index: -1', 'border-radius: inherit', 'pointer-events: none']) assert.ok(paint.includes(value), value)
  assert.match(settings, /backdrop-filter: blur\(var\(--settings-glass-blur\)\) saturate\(var\(--settings-glass-saturation\)\)/)
  assert.match(settings, /-webkit-backdrop-filter: blur\(var\(--settings-glass-blur\)\)/)
  // 浓度与模糊由「卡片不透明度」驱动（0 = 完全透出背景动效），不再是写死的 20px / 54%。
  assert.match(settings, /--settings-glass-blur: calc\(var\(--settings-card-opacity\) \* 20px\)/)
  assert.match(settings, /--settings-glass-fill: color-mix\(in srgb, var\(--surface\) calc\(var\(--settings-card-opacity\) \* 100%\), transparent\)/)
  assert.doesNotMatch(app, /\.page-settings\s*\{[^}]*backdrop-filter:/)
  // 玻璃材质只属于设置页卡片：每条给 .s-card 上材质的规则都带 .page-settings 前缀，
  // 别处的同名卡片不会被套上磨砂层。
  for (const [, selector, body] of settings.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selector.includes('.s-card') || !/--settings-glass|backdrop-filter|isolation/.test(body)) continue
    assert.match(selector, /\.page-settings/, selector.trim())
  }
})

test('glass adapts to dark mode, lower animation levels and reduced transparency without changing selected controls', () => {
  assert.match(settings, /:root\[data-theme='dark'\] \.page-settings/)
  // 低动画档把模糊收到 4px 档，但同样跟随透明度——不覆盖填充，否则用户设的卡片透明度会被吃掉。
  assert.match(rule(settings, ":root[data-anim='low'] .page-settings"), /--settings-glass-blur: calc\(var\(--settings-card-opacity\) \* 4px\)/)
  assert.match(settings, /prefers-reduced-transparency: reduce/)
  assert.match(settings, /prefers-contrast: more/)
  assert.match(settings, /--settings-glass-fill: var\(--surface\)/)
  assert.match(settings, /\.page-settings \.s-card:hover \{ transform: none; \}/)
  // 枚举所有改填充的规则：选中态控件不能被套上材质；
  // 覆盖填充只允许出现在可达性回落里（减少透明/高对比必须强制实色可读）。
  // 低动画档只收敛模糊与饱和，不能动填充——否则用户设的卡片透明度会被吃掉。
  const paints = [...settings.matchAll(/([^{}]+)\{[^{}]*--settings-glass-fill:/g)]
  for (const [, selector] of paints) {
    assert.doesNotMatch(selector, /\.active|\.chip/)
    if (!/prefers-reduced-transparency|prefers-contrast/.test(selector)) assert.doesNotMatch(selector, /data-anim/, selector.trim())
  }
})

test('settings glass styles compile without CSS diagnostics', async () => {
  const result = await transform(settings, { loader: 'css' })
  assert.deepEqual(result.warnings, [])
})
