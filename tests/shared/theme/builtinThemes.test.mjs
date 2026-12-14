import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const model = await build({
  entryPoints: [join(root, 'src/shared/theme/appearance.ts')],
  tsconfig: join(root, 'tsconfig.node.json'),
  absWorkingDir: root,
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
})
const builtins = await build({
  stdin: { contents: `export * from '@shared/theme/builtinThemes'; export { backgroundPalette } from '@shared/theme/defaultTheme/backgroundPalettes'`, resolveDir: root },
  tsconfig: join(root, 'tsconfig.node.json'),
  absWorkingDir: root,
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
})

const modelUrl = `data:text/javascript;base64,${Buffer.from(model.outputFiles[0].text).toString('base64')}`
const builtinUrl = `data:text/javascript;base64,${Buffer.from(builtins.outputFiles[0].text).toString('base64')}`
const { migrateAppearanceSettings, resolveAppearance, patchThemeProfile, themeProfileKey, appearanceStyleProperties, declaredPalettePaints } = await import(modelUrl)
const { BUILTIN_THEME_PACKS, DEFAULT_THEME_IDENTITY, DEFAULT_THEME_PACKAGE, DEFAULT_BODY_FONT, DEFAULT_MONO_FONT, backgroundPalette } = await import(builtinUrl)

const legacy = {
  theme: { mode: 'system', overrides: {} },
  general: {},
}

function assertFrozenTree(value) {
  if (!value || typeof value !== 'object') return
  assert.ok(Object.isFrozen(value))
  for (const child of Object.values(value)) assertFrozenTree(child)
}

test('one immutable installed default package contributes both appearance and the original Home', () => {
  assert.deepEqual(BUILTIN_THEME_PACKS.map(pack => pack.id), ['default'])
  assert.equal(BUILTIN_THEME_PACKS.length, 1)
  assert.equal(DEFAULT_THEME_IDENTITY.source, 'enest.builtin')
  assert.equal(DEFAULT_THEME_IDENTITY.id, 'default')
  assert.equal(DEFAULT_THEME_PACKAGE.id, 'enest.builtin')
  assert.equal(DEFAULT_THEME_PACKAGE.name, 'eNest 默认主题')
  assert.equal(DEFAULT_THEME_PACKAGE.version, '3.2.0')
  assert.equal(DEFAULT_THEME_PACKAGE.contributes.themePacks, BUILTIN_THEME_PACKS)
  assert.deepEqual(Object.keys(DEFAULT_THEME_PACKAGE.contributes), ['themePacks', 'homePages'])
  assert.deepEqual(DEFAULT_THEME_PACKAGE.contributes.homePages, [{ source: 'enest.builtin', id: 'home', version: 1, entry: 'home.html', variants: ['default'] }])
  assertFrozenTree(DEFAULT_THEME_PACKAGE)
  assertFrozenTree(DEFAULT_THEME_IDENTITY)
  for (const pack of BUILTIN_THEME_PACKS) {
    assert.equal(pack.source, 'enest.builtin')
    assert.equal(pack.mode, 'system')
    assert.equal(pack.home.source, 'enest.builtin')
    assert.equal(pack.home.id, 'home')
    assert.equal(pack.home.variant, pack.id)
    assert.equal(pack.settings.version, 8)
  }
})

test('built-in packs resolve through the shared semantic appearance pipeline', () => {
  for (const pack of BUILTIN_THEME_PACKS) {
    for (const mode of ['light', 'dark']) {
      const settings = migrateAppearanceSettings({
        version: 2,
        revision: 1,
        mode,
        active: { source: pack.source, id: pack.id },
        profiles: {},
        legacy,
      }, legacy)
      const appearance = resolveAppearance({ settings, pack, systemDark: mode === 'dark' })
      assert.equal(appearance.theme.id, pack.id)
      assert.equal(appearance.theme.name, pack.name)
      assert.equal(appearance.mode, mode)
      assert.equal(appearance.layout.variant, pack.id)
      assert.equal(appearance.layout.marketCardOpacity, 0.82)
      assert.equal(appearance.layout.downloadOpacity, 0.92)
      const properties = appearanceStyleProperties(appearance)
      assert.equal(properties['--market-card-opacity'], '0.82')
      assert.equal(properties['--download-opacity'], '0.92')
      assert.equal(appearance.home.variant, pack.id)
      assert.equal(appearance.animation.effective, pack.variants[mode].animation)
      assert.match(appearance.tokens['--accent'], /^#/)
      assert.equal(appearance.diagnostics.length, 0)
    }
  }
})

function resolveDefault(mode, values, colors) {
  const pack = BUILTIN_THEME_PACKS[0]
  const theme = DEFAULT_THEME_IDENTITY
  const settings = migrateAppearanceSettings({ version: 2, active: theme, mode }, legacy)
  const key = themeProfileKey(theme)
  settings.profiles[key] = patchThemeProfile(pack, settings.profiles[key], { theme, values, colors })
  return resolveAppearance({ settings, pack })
}

test('the default theme preserves Daymist without scenery, the other palettes, font stacks, radii and appearance controls', () => {
  const required = ['backgroundType', 'backgroundPalette', 'backgroundColor', 'backgroundOpacity', 'backgroundFit', 'backgroundEffect', 'media', 'fontFamily', 'fontFamilyEn', 'monoFont', 'fontScale', 'splashType', 'splashMedia', 'splashOpacity', 'contentWidth', 'density', 'radius', 'cardRadius', 'panelRadius', 'borderWidth', 'motion', 'tabStyle', 'gap', 'columns', 'notificationLayout', 'notificationAccent', 'notificationRadius', 'notificationBorderWidth', 'notificationDensity', 'notificationShadow']
  const expected = {
    light: { '--bg': '#fbfafc', '--surface': '#ffffff', '--surface-2': '#f2f0f6', '--surface-3': '#e9e6ef', '--border': 'rgba(41,32,58,0.10)', '--border-strong': 'rgba(41,32,58,0.21)', '--text': '#211e2b', '--text-2': '#544e61', '--text-3': '#696273', '--accent': '#122420', '--accent-contrast': '#ffffff', '--ok': '#318469', '--warning': '#a86a12', '--danger': '#c54f46', '--link': '#122420' },
    dark: { '--bg': '#191721', '--surface': '#24212d', '--surface-2': '#2e2a39', '--surface-3': '#393444', '--border': 'rgba(239,232,249,0.11)', '--border-strong': 'rgba(239,232,249,0.22)', '--text': '#f6f3fa', '--text-2': '#ccc4d8', '--text-3': '#b1a7c0', '--accent': '#e8f3ed', '--accent-contrast': '#292c2e', '--ok': '#77bfa4', '--warning': '#e0b25f', '--danger': '#e79589', '--link': '#e8f3ed' },
  }
  for (const pack of BUILTIN_THEME_PACKS) {
    const fields = pack.settings.groups.flatMap(group => group.fields)
    assert.equal(new Set(fields.map(field => field.key)).size, fields.length)
    for (const key of required) {
      assert.ok(fields.some(field => field.key === key), `${pack.id} missing ${key}`)
    }
    assert.equal(fields.filter(field => field.binding.target === 'token').length, 14)
    for (const mode of ['light', 'dark']) {
      const settings = migrateAppearanceSettings({ version: 2, active: { source: pack.source, id: pack.id }, mode }, legacy)
      const appearance = resolveAppearance({ settings, pack, systemDark: mode === 'dark' })
      const plain = resolveDefault(mode, { backgroundEffect: 'none' })
      assert.equal(plain.background.effect, 'none')
      for (const [token, value] of Object.entries(expected[mode])) assert.equal(plain.tokens[token], value, `${mode}/${token}`)
      assert.equal(appearance.fonts.body, DEFAULT_BODY_FONT)
      assert.equal(appearance.fonts.heading, DEFAULT_BODY_FONT)
      assert.equal(appearance.fonts.mono, DEFAULT_MONO_FONT)
      assert.equal(appearanceStyleProperties(appearance)['--font-size-base'], '14px')
      assert.deepEqual(appearance.components, { controlRadius: 10, cardRadius: 18, panelRadius: 24, borderWidth: 1 })
      assert.equal(appearance.background.effect, 'none')
      assert.deepEqual(appearance.animation, { requested: 'low', effective: 'low', continuous: false })
      assert.equal(appearance.layout.settingsTransition, 'none')
      assert.equal(appearance.layout.detailTransition, 'none')
      assert.equal(appearance.layout.contentWidth, 1520)
      assert.equal(appearance.background.kind, 'gradient')
      assert.equal(appearance.background.palette, 'theme')
      assert.equal(appearance.background.color, '#7040ac')
      assert.deepEqual(appearance.background.media, { type: 'color', value: backgroundPalette('theme').css, opacity: 0.85, fit: 'cover' })
      assert.deepEqual(appearance.splash, { type: 'brand', media: null, opacity: 0.55 })
    }
    assert.notEqual(pack.variants.light.tokens['--bg'], pack.variants.dark.tokens['--bg'])
    assert.notEqual(pack.variants.light.tokens['--accent'], pack.variants.dark.tokens['--accent'])
    assert.deepEqual(fields.find(field => field.key === 'backgroundEffect').options.map(option => option.value), ['none', 'ink-ferry', 'summer-coast', 'fold', 'aurora', 'orbit', 'ripple'])
    assert.deepEqual(fields.find(field => field.key === 'backgroundPalette').options.map(option => option.value), ['theme', 'dawn', 'mint', 'linen', 'peach', 'ocean', 'forest', 'ink', 'daymist'])
    assert.deepEqual(fields.find(field => field.key === 'tabStyle').options.map(option => option.value), ['classic', 'orb'])
    assert.deepEqual(pack.settings.groups.map(group => group.id), ['colors', 'background', 'typography', 'layout', 'surfaces'])
    const backgroundGroup = pack.settings.groups.find(group => group.id === 'background')
    assert.deepEqual(backgroundGroup.fields.map(field => field.key), ['backgroundType', 'backgroundPalette', 'backgroundColor', 'media', 'backgroundOpacity', 'backgroundFit', 'backgroundEffect', 'splashType', 'splashMedia', 'splashOpacity'])
    const surfacesGroup = pack.settings.groups.find(group => group.id === 'surfaces')
    assert.deepEqual(surfacesGroup.fields.map(field => field.key), ['radius', 'cardRadius', 'panelRadius', 'borderWidth', 'notificationLayout', 'notificationAccent', 'notificationShadow', 'notificationRadius', 'notificationBorderWidth', 'notificationDensity'])
  }
})

test('explicit motion, scenery and transition choices override the quiet defaults', () => {
  for (const motion of ['medium', 'high']) {
    const appearance = resolveDefault('light', { motion, backgroundEffect: 'ink-ferry', settingsTransition: 'slide', detailTransition: 'pop' })
    assert.deepEqual(appearance.animation, { requested: motion, effective: motion, continuous: true })
    assert.equal(appearance.background.effect, 'ink-ferry')
    assert.equal(appearance.layout.settingsTransition, 'slide')
    assert.equal(appearance.layout.detailTransition, 'pop')
  }
})

test('Ink River and Summer Coast adapt surfaces, text and derived link colors to the current mode', () => {
  for (const [effect, mode, background, surface, text, accent] of [
    ['ink-ferry', 'light', '#f2efe5', '#fffef8', '#172c29', '#122420'],
    ['ink-ferry', 'dark', '#112128', '#1a3036', '#f4f5ed', '#e8f3ed'],
    ['summer-coast', 'light', '#e2f2ff', '#f9fcff', '#0b2748', '#095ca7'],
    ['summer-coast', 'dark', '#0a1934', '#102342', '#f5faff', '#93d2ff'],
  ]) {
    const appearance = resolveDefault(mode, { backgroundEffect: effect })
    assert.equal(appearance.background.effect, effect)
    const tokens = appearance.tokens
    assert.deepEqual([tokens['--bg'], tokens['--surface'], tokens['--text'], tokens['--accent'], tokens['--link']],
      [background, surface, text, accent, accent], `${effect}/${mode}`)
  }
})

test('explicit color fields override scenery and mode-specific adjustments take priority', () => {
  const values = { backgroundEffect: 'summer-coast', colorAccent: '#573264', colorBg: '#f7eec8' }
  const colors = { dark: { '--accent': '#ffc574', '--bg': '#291e26' } }
  const light = resolveDefault('light', values, colors).tokens
  assert.equal(light['--bg'], values.colorBg)
  assert.equal(light['--accent'], values.colorAccent)
  assert.equal(light['--link'], values.colorAccent)
  const dark = resolveDefault('dark', values, colors).tokens
  assert.equal(dark['--bg'], colors.dark['--bg'])
  assert.equal(dark['--accent'], colors.dark['--accent'])
  assert.equal(dark['--link'], colors.dark['--accent'])
  assert.equal(dark['--surface'], '#102342')
})

test('an image background suppresses the stored scenery and its palette together', () => {
  const media = { type: 'image', value: `enest://appearance/media/${'a'.repeat(64)}.png`, opacity: 0.85, fit: 'cover' }
  for (const mode of ['light', 'dark']) {
    const plain = resolveDefault(mode, { backgroundEffect: 'none' })
    for (const backgroundEffect of ['ink-ferry', 'summer-coast']) {
      const image = resolveDefault(mode, { backgroundEffect, backgroundType: 'image', media })
      assert.equal(image.background.effect, 'none')
      assert.deepEqual(image.background.media, media)
      assert.deepEqual(image.tokens, plain.tokens, `${backgroundEffect}/${mode}`)
    }
  }
})

test('fallback publishes only the selected owner’s paints even before the registry is ready', () => {
  const settings = migrateAppearanceSettings(undefined, legacy)
  const unavailable = { source: 'com.example.missing', id: 'default' }
  const fallback = resolveAppearance({ settings: { ...settings, active: unavailable }, reducedMotion: true })
  const paint = BUILTIN_THEME_PACKS[0].palettes.find(palette => palette.id === 'daymist').css
  const foreignPaint = 'linear-gradient(90deg, #000, #fff)'
  const foreign = { ...BUILTIN_THEME_PACKS[0], source: 'com.example.other', palettes: [{ id: 'own', name: 'Own', css: foreignPaint }] }
  assert.equal(fallback.animation.continuous, false)
  assert.equal(fallback.background.effect, 'none')
  assert.deepEqual([...declaredPalettePaints(undefined, fallback.theme)], [paint])
  assert.deepEqual([...declaredPalettePaints(foreign, fallback.theme)], [paint])
  assert.equal(declaredPalettePaints(foreign, unavailable), undefined)
  assert.deepEqual([...declaredPalettePaints(foreign, foreign)], [foreignPaint])
})

function destination(appearance, binding) {
  if (binding.target === 'token') return appearance.tokens[binding.key]
  if (binding.target === 'animation') return appearance.animation.requested
  const section = { component: 'components', font: 'fonts', notification: 'notifications' }[binding.target] ?? binding.target
  return appearance[section][binding.key]
}

test('every declared field changes its semantic rendering destination', () => {
  for (const pack of BUILTIN_THEME_PACKS) {
    const identity = { source: pack.source, id: pack.id }
    for (const mode of ['light', 'dark']) {
      for (const field of pack.settings.groups.flatMap(group => group.fields)) {
        const settings = migrateAppearanceSettings({ version: 2, active: identity, mode }, legacy)
        const key = themeProfileKey(identity)
        const related = field.binding.target === 'background' && ['palette', 'color'].includes(field.binding.key)
          ? { backgroundType: field.binding.key === 'palette' ? 'gradient' : 'color' } : {}
        settings.profiles[key] = patchThemeProfile(pack, settings.profiles[key], { theme: identity, values: related })
        const before = resolveAppearance({ settings, pack, systemDark: mode === 'dark' })
        const beforeValue = destination(before, field.binding)
        const value = field.type === 'slider' ? (beforeValue === field.min ? field.max : field.min)
          : field.type === 'switch' ? !field.default
          : field.type === 'color' || field.type === 'token' ? '#587b91'
          : field.type === 'font' ? '"Courier New", monospace'
          : field.type === 'media' ? { type: 'image', value: `enest://appearance/media/${'a'.repeat(64)}.png`, opacity: 0.5, fit: 'cover' }
          : field.options.find(option => option.value !== beforeValue).value
        const coupledMediaType = field.type !== 'media' ? {} : field.binding.target === 'splash' ? { splashType: 'image' } : { backgroundType: 'image' }
        settings.profiles[key] = patchThemeProfile(pack, settings.profiles[key], { theme: identity, values: { ...coupledMediaType, [field.key]: value } })
        settings.revision++
        const after = resolveAppearance({ settings, pack, systemDark: mode === 'dark' })
        const afterValue = destination(after, field.binding)
        assert.notDeepEqual(afterValue, beforeValue, `${pack.id}/${mode}/${field.key}`)
        const cssBound = field.binding.target === 'token' || field.binding.target === 'font' || field.binding.target === 'component' || (field.binding.target === 'layout' && field.binding.key !== 'tabStyle') || (field.binding.target === 'notification' && field.type === 'slider') || (field.binding.target === 'background' && field.binding.key === 'effect')
        if (cssBound) {
          assert.notDeepEqual(appearanceStyleProperties(after), appearanceStyleProperties(before), `${pack.id}/${mode}/${field.key} CSS properties`)
        }
      }
    }
  }
})
