// 检查默认设置组件及样式只留一份实现，迁移后草稿、错误状态与延迟适配仍可达。
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import test from 'node:test'
import ts from 'typescript'

const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const read = path => readFileSync(join(root, path), 'utf8')
const theme = file => read(`src/renderer/themes/default/settings/${file}`)
const components = ['SettingsTabs', 'ProfileSection', 'AppearanceSettingsSection', 'ThemeSettingsFields',
  'ThemeSettingChoices', 'ThemeSelectionCards', 'QuickSettingsSection', 'PluginShortcutSettings',
  'HotkeyPresetCards', 'ShortcutRecorder', 'ShortcutProbeFeedback', 'DevConsoleSection',
  'LanguageSelect',
  'GeneralSettingsSection', 'PluginSettingsSection']

test('settings components have one physical owner and no retired compatibility entries', () => {
  for (const name of components) {
    assert.equal(existsSync(join(root, `src/renderer/components/${name}.tsx`)), false, name)
    assert.ok(theme(`${name}.tsx`).includes(`export function ${name}`), name)
  }
  for (const name of ['shortcutCapture', 'useShortcutProbe']) {
    assert.equal(existsSync(join(root, `src/renderer/components/${name}.ts`)), false, name)
    assert.ok(theme(`${name}.ts`).includes(`export ${name === 'shortcutCapture' ? 'class ShortcutCapture' : 'function useShortcutProbe'}`), name)
  }
  for (const name of ['useGeneralSettings', 'useSettingsUpdates', 'usePluginSettings']) {
    assert.equal(existsSync(join(root, `src/renderer/hooks/${name}.ts`)), false, name)
    assert.ok(theme(`${name}.ts`).includes(`export function ${name}`), name)
  }
  for (const name of ['Field', 'Card']) assert.ok(theme('SettingsFields.tsx').includes(`export function ${name}`), name)
  assert.equal(existsSync(join(root, 'src/renderer/pages/SettingsPage.tsx')), false)
  assert.equal(existsSync(join(root, 'src/renderer/pages/DevConsolePage.tsx')), false)
  const layout = read('src/renderer/features/shell/ShellLayout.tsx')
  const controller = read('src/renderer/features/settings/SettingsSurfaceController.tsx')
  // 设置页由 ShellLayout 里的 SettingsSurfaceController 承载；按需加载在控制器内部对默认设置页做，不在布局层。
  assert.match(layout, /import \{ SettingsSurfaceController \} from '@renderer\/features\/settings\/SettingsSurfaceController'/)
  assert.match(layout, /<SettingsSurfaceController /)
  assert.match(controller, /lazy\(\(\) => import\('@renderer\/themes\/default\/settings\/DefaultSettingsPage'\)/)
})

test('default settings keeps the complete original sections, drafts, failures and lazy adapters', () => {
  const page = theme('DefaultSettingsPage.tsx')
  assert.match(page, /export function DefaultSettingsPage\(/)
  // 插件内存监控、插件占用和性能采集合并成性能页的一张卡，随 PerformanceSection 按需加载。
  for (const section of ['ProfileSection', 'AppearanceSettingsSection', 'DevConsoleSection', 'QuickSettingsSection']) {
    assert.match(page, new RegExp(`lazy\\(\\(\\) => import\\('\\./${section}'\\)`))
  }
  assert.match(page, /lazy\(\(\) => import\('@renderer\/themes\/default\/settings\/performance\/PerformanceSection'\)/)
  // 旧的独立内存卡已合并进性能页的那张卡，不留空壳
  for (const name of ['PluginMemorySection', 'PerformanceCaptureSection']) {
    assert.equal(existsSync(join(root, `src/renderer/themes/default/settings/${name}.tsx`)), false, name)
  }
  for (const [module, behaviors] of [
    ['DefaultSettingsPage.tsx', ['setSettingsTab', 'useGeneralSettings()', 'useSettingsUpdates()', 'usePluginSettings()']],
    ['useGeneralSettings.ts', ['setProxy', 'testProxy', 'setSettings', 'loadingGeneral']],
    // 标签栏外观原在 TopTabBarSection，随外观页拆分并入 TabBarFields：提交、失败回滚与过期请求保护都要跟着走。
    ['TabBarFields.tsx', ['updateThemeProfile', 'saveFailed']],
    ['useSettingsUpdates.ts', ['openUpdateDialog']],
    ['usePluginSettings.ts', ['pluginSections', 'pluginSettings']],
  ]) for (const behavior of behaviors) assert.ok(theme(module).includes(behavior), `${module}: ${behavior}`)
  assert.match(page, /settingsTab\.startsWith\('p:'\)/)
  assert.match(theme('TabBarFields.tsx'), /request === requestVersion\.current/)
  assert.match(theme('SettingsTabs.tsx'), /ResizeObserver/)
  assert.match(theme('SettingsTabs.tsx'), /is-expanded/)
  assert.match(theme('SettingsTabs.tsx'), /collapsedForActive/)
  assert.match(theme('AppearanceSettingsSection.tsx'), /updateThemeProfile/)
  assert.match(theme('QuickSettingsSection.tsx'), /overrideToken/)
  assert.match(theme('ProfileSection.tsx'), /shellApi/)
})

test('all setting surface CSS is theme-owned without retired compatibility imports', () => {
  const styles = [['styles/settings.css', 'settings.css'], ['styles/settingsBase.css', 'settingsBase.css'],
    ['styles/account.css', 'account.css'], ['styles/appearanceSettings.css', 'appearanceSettings.css'],
    ['styles/pluginMemory.css', 'pluginMemory.css'], ['components/pluginSettings.css', 'pluginSettings.css'],
    ['components/shortcutSettings.css', 'shortcutSettings.css']]
  for (const [source, target] of styles) {
    assert.equal(existsSync(join(root, `src/renderer/${source}`)), false, source)
    assert.ok(theme(target).length > 500, target)
  }
  const css = theme('settings.css')
  // 玻璃模糊由「卡片不透明度」驱动（全透明时不磨砂，否则背景动效会被糊成色带），不再是写死的 20px。
  for (const preserved of ['--settings-glass-blur: calc(var(--settings-card-opacity) * 20px)', '.page-settings', '::before', 'backdrop-filter', 'data-anim', 'prefers-reduced-transparency']) assert.ok(css.includes(preserved), preserved)
})

test('settings tab bar shares the card glass material instead of drawing its own strip', () => {
  const css = theme('settings.css')
  const base = theme('settingsBase.css')
  // 玻璃层（填充、模糊、投影）画在 ::before 上；标签栏必须和卡片落在同一组选择器里，
  // 否则它退回「容器自己涂一层嵌套表面色」的窄色带，与下方卡片不像一套。
  const glassSelector = '.page-settings :is(.s-card, .account-card, .settings-tabs)'
  for (const rule of [`${glassSelector} {`, `${glassSelector}::before {`]) assert.ok(css.includes(rule), rule)
  // 把底色压到嵌套表面变量的收口规则带 !important，标签栏一旦落进去玻璃层就被盖掉。
  // 选择器列表中间夹着行内注释，所以要按整条规则块界定（上一个 } 到 { 之间），不能只看声明前的那几行。
  const declaration = css.indexOf('background: var(--settings-inset-surface) !important;')
  assert.ok(declaration > 0, 'collapse rule should exist')
  const open = css.lastIndexOf('{', declaration)
  const collapseSelectors = css.slice(css.lastIndexOf('}', open) + 1, open)
  assert.ok(/\.page-settings \.segmented,/.test(collapseSelectors), 'collapse rule should still cover the other controls')
  assert.ok(!/^\.page-settings \.settings-tabs,/m.test(collapseSelectors), 'tab bar must not be collapsed to the inset surface')
  // 标签栏不再自己画底色或描边：材质全部来自玻璃层
  const tabRule = css.match(/\.page-settings \.settings-tabs \{([^}]*)\}/)
  assert.ok(tabRule, 'tab bar rule should exist')
  for (const own of [/background/, /border-color/]) assert.doesNotMatch(tabRule[1], own, `tab bar must not set ${own}`)
  assert.match(tabRule[1], /border-radius: var\(--radius-lg\)/, 'tab bar uses the card radius')
  // 圆角与卡片同源：卡片用 --radius-lg
  assert.match(base, /\.s-card \{[^}]*border-radius: var\(--radius-lg\)/, 'card uses --radius-lg')
  // 单独给标签栏涂底的规则已删除，不再回来
  assert.equal(existsSync(join(root, 'src/renderer/themes/default/settings/tabsAtmosphere.css')), false, 'tabsAtmosphere.css removed')
  assert.ok(!read('src/renderer/styles/app.css').includes('tabsAtmosphere.css'), 'no import of the removed stylesheet')
})

test('settings tab active state stays visible on the same-coloured glass board', () => {
  const css = theme('settings.css')
  // 底板和选中 tab 原先都是「白色 × 卡片透明度」，叠在一起对比度为 1.00，白底下看不出选中。
  // 选中态改为由文字色派生的晕染，两种主题自动成立，且不随卡片透明度变淡。
  const light = css.match(/\.page-settings \.settings-tabs button\.active \{([^}]*)\}/)
  assert.ok(light, 'active tab rule should exist')
  assert.match(light[1], /background: color-mix\(in srgb, var\(--text\) \d+%, transparent\)/, 'active tab uses a text-derived tint')
  assert.doesNotMatch(light[1], /--settings-inset-raised|--settings-glass-fill/, 'active tab must not rely on "more white than the board"')
  assert.match(light[1], /border-color: color-mix\(in srgb, var\(--text\) \d+%, transparent\)/, 'active tab has a visible border')
  // 晕染里不能引用卡片透明度：卡片调到全透明时选中标识必须还在
  const tint = Number(light[1].match(/background: color-mix\(in srgb, var\(--text\) (\d+)%/)?.[1])
  assert.ok(tint >= 12, `active tint too faint (${tint}%), it disappears on a light board`)
  // 深色主题单独加深一档
  const dark = css.match(/:root\[data-theme="dark"\] \.page-settings \.settings-tabs button\.active \{([^}]*)\}/)
  assert.ok(dark, 'dark theme active tab rule should exist')
  assert.match(dark[1], /background: color-mix\(in srgb, var\(--text\) (\d+)%/, 'dark theme uses the same text-derived tint')
  // 带 !important 的收口规则会把晕染盖成嵌套表面色，选中态不能落在那两组里
  for (const declaration of ['background: var(--settings-inset-surface) !important;', 'background: var(--settings-inset-raised) !important;']) {
    const at = css.indexOf(declaration)
    assert.ok(at > 0, declaration)
    const open = css.lastIndexOf('{', at)
    const selectors = css.slice(css.lastIndexOf('}', open) + 1, open)
    assert.ok(!/\.settings-tabs button\.active/.test(selectors), `active tab must not be collapsed by: ${declaration}`)
  }
})

test('moving keyboard presentation does not bypass suspension restoration or commit late captures', async () => {
  const module = { exports: {} }
  vm.runInNewContext(ts.transpileModule(theme('shortcutCapture.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module, exports: module.exports, setTimeout, clearTimeout })
  const { eventToAccelerator, ShortcutCapture } = module.exports
  const event = { code: 'KeyK', key: 'k', ctrlKey: false, altKey: false, shiftKey: false, metaKey: true }
  assert.equal(eventToAccelerator(event, 'darwin'), 'Command+K')
  assert.equal(eventToAccelerator({ ...event, repeat: true }, 'darwin'), null)
  assert.equal(eventToAccelerator({ ...event, metaKey: false }, 'darwin'), null)
  const listeners = new Map(), calls = []
  let ready
  const capture = new ShortcutCapture({ begin: () => new Promise(resolve => { ready = resolve }),
    end: async token => { calls.push(['restore', token]) }, onValue: value => calls.push(['value', value]),
    onPhase: phase => calls.push(['phase', phase]), onError: error => { throw error }, platform: 'darwin',
    target: { addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) } })
  const starting = capture.start()
  await capture.stop()
  ready({ token: 'fixture-token' })
  await starting
  assert.equal(listeners.size, 0)
  assert.deepEqual(calls.filter(([type]) => type === 'restore'), [['restore', 'fixture-token']])
  assert.deepEqual(calls.filter(([type]) => type === 'value'), [])
  capture.dispose()
})
