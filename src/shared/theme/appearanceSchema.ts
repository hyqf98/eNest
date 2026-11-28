/** Validate and normalize untrusted theme packs and settings schemas without applying user profiles. */
import type { ThemeBackgroundPaletteDeclaration, ThemePackV2 } from '@shared/types/appearance'
import { DEFAULT_BACKGROUND_PALETTES, isSafePalettePaint } from '@shared/theme/defaultTheme/backgroundPalettes'
import { validateBackgroundEffects } from '@shared/theme/backgroundEffects'
import { COLOR_MODES, exactObject, fail, optionalBackground, optionalText, plainClone, SAFE_ID, safeVariantId, SOURCE_ID, text } from './appearanceValues'
import { validateThemeSettingsSchema } from './appearanceSettingsSchema'
import { validateThemeVariant, validateTokens } from './appearanceVariantSchema'

/**
 * Pack-declared atmosphere presets. Both paints pass the renderer allowlist, and an id may
 * never shadow a host preset — that keeps `background.palette` resolution unambiguous.
 */
function paletteDeclarations(value: unknown, path: string): ThemeBackgroundPaletteDeclaration[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 12) fail(`${path} must contain 1 to 12 presets`)
  const seen = new Set<string>(DEFAULT_BACKGROUND_PALETTES.map(palette => palette.id))
  return value.map((raw, index) => {
    const entryPath = `${path}.${index}`
    const bag = exactObject(raw, entryPath, new Set(['id', 'name', 'nameEn', 'css', 'swatch']))
    const id = safeVariantId(bag.id, `${entryPath}.id`)
    if (seen.has(id)) fail(`${entryPath}.id is duplicate or shadows a host preset`)
    seen.add(id)
    const css = text(bag.css, `${entryPath}.css`, 1024)
    if (!isSafePalettePaint(css)) fail(`${entryPath}.css is not a safe paint`)
    const swatch = bag.swatch === undefined ? undefined : text(bag.swatch, `${entryPath}.swatch`, 1024)
    if (swatch !== undefined && !isSafePalettePaint(swatch)) fail(`${entryPath}.swatch is not a safe paint`)
    const nameEn = optionalText(bag.nameEn, `${entryPath}.nameEn`, 96)
    return {
      id, name: text(bag.name, `${entryPath}.name`, 96), css,
      ...(nameEn === undefined ? {} : { nameEn }),
      ...(swatch === undefined ? {} : { swatch }),
    }
  })
}

/**
 * Validate and normalize untrusted V2 input. `source` is host identity and
 * always replaces any caller-supplied source, including built-in requests.
 */
export function validateThemePackV2(input: unknown, source: string): ThemePackV2 {
  if (!SOURCE_ID.test(source)) fail('source is invalid')
  if (source === 'enest.builtin') fail('reserved theme source')
  const bag = exactObject(input, 'pack', new Set([
    'id', 'name', 'nameEn', 'source', 'mode', 'tokens', 'background', 'backgroundEffects', 'schemaVersion',
    'version', 'description', 'descriptionEn', 'variants', 'settings', 'palettes', 'home', 'quick', 'chrome', 'settingsPage',
  ]))
  const id = text(bag.id, 'pack.id', 128, SAFE_ID)
  const name = text(bag.name, 'pack.name', 96)
  if (bag.schemaVersion !== 2) fail('schemaVersion must be 2')
  if (typeof bag.version !== 'number' || !Number.isSafeInteger(bag.version) || bag.version < 1 || bag.version > 1e6) {
    fail('pack.version must be a positive integer')
  }
  const mode = bag.mode === 'light' || bag.mode === 'dark' || bag.mode === 'system' ? bag.mode : fail('pack.mode is invalid')
  const palettes = bag.palettes === undefined ? undefined : paletteDeclarations(bag.palettes, 'pack.palettes')
  const paletteIds = new Set<string>([
    ...DEFAULT_BACKGROUND_PALETTES.map(palette => palette.id),
    ...(palettes ?? []).map(palette => palette.id),
  ])
  const variantsBag = exactObject(bag.variants, 'pack.variants', new Set(COLOR_MODES))
  const variants = {
    light: validateThemeVariant(variantsBag.light, 'pack.variants.light', source, paletteIds),
    dark: validateThemeVariant(variantsBag.dark, 'pack.variants.dark', source, paletteIds),
  }
  const settings = validateThemeSettingsSchema(bag.settings, 'pack.settings', source, paletteIds)
  let home: ThemePackV2['home']
  if (bag.home !== undefined) {
    const homeBag = exactObject(bag.home, 'pack.home', new Set(['source', 'id', 'variant']))
    home = {
      source: text(homeBag.source, 'pack.home.source', 256, SOURCE_ID),
      id: safeVariantId(homeBag.id, 'pack.home.id'),
      variant: safeVariantId(homeBag.variant, 'pack.home.variant'),
    }
    if (home.source !== source) fail('pack.home must reference its owning source')
  }
  let quick: ThemePackV2['quick']
  if (bag.quick !== undefined) {
    const quickBag = exactObject(bag.quick, 'pack.quick', new Set(['version', 'entry']))
    if (quickBag.version !== 1) fail('pack.quick.version must be 1')
    const entry = text(quickBag.entry, 'pack.quick.entry', 240)
    if (!/^(?:(?!(?:backend|runtime|node_modules|src|tests?)\/)[A-Za-z0-9_@-]+\/)*[A-Za-z0-9_-]+\.html$/.test(entry)) fail('pack.quick.entry must be a package-relative HTML asset')
    quick = { version: 1, entry }
  }
  let chrome: ThemePackV2['chrome']
  if (bag.chrome !== undefined) {
    const chromeBag = exactObject(bag.chrome, 'pack.chrome', new Set(['version', 'classic', 'rail', 'dock']))
    if (chromeBag.version !== 1) fail('pack.chrome.version must be 1')
    chrome = { version: 1 }
    for (const part of ['classic', 'rail', 'dock'] as const) {
      if (chromeBag[part] === undefined) continue
      const descriptor = exactObject(chromeBag[part], `pack.chrome.${part}`, new Set(['entry']))
      const entry = text(descriptor.entry, `pack.chrome.${part}.entry`, 240)
      if (!/^(?:(?!(?:backend|runtime|node_modules|src|tests?)\/)[A-Za-z0-9_@-]+\/)*[A-Za-z0-9_-]+\.html$/.test(entry)) fail('pack.chrome entry must be a package-relative HTML asset')
      chrome[part] = { entry }
    }
    if (!chrome.classic && !chrome.rail && !chrome.dock) fail('pack.chrome needs a renderer')
  }
  let settingsPage: ThemePackV2['settingsPage']
  if (bag.settingsPage !== undefined) {
    const page = exactObject(bag.settingsPage, 'pack.settingsPage', new Set(['version', 'entry']))
    if (page.version !== 1) fail('pack.settingsPage.version must be 1')
    const entry = text(page.entry, 'pack.settingsPage.entry', 240)
    if (!/^(?:(?!(?:backend|runtime|node_modules|src|tests?)\/)[A-Za-z0-9_@-]+\/)*[A-Za-z0-9_-]+\.html$/.test(entry)) fail('pack.settingsPage.entry must be a package-relative HTML asset')
    settingsPage = { version: 1, entry }
  }
  const pack: ThemePackV2 = {
    id,
    name,
    source,
    mode,
    tokens: validateTokens(bag.tokens ?? {}, 'pack.tokens'),
    ...(bag.background === undefined ? {} : {
      background: optionalBackground(bag.background, 'pack.background', source) ?? undefined,
    }),
    ...(bag.backgroundEffects === undefined ? {} : {
      backgroundEffects: validateBackgroundEffects(bag.backgroundEffects, source),
    }),
    schemaVersion: 2,
    version: bag.version,
    ...(optionalText(bag.description, 'pack.description', 300) === undefined ? {} : { description: optionalText(bag.description, 'pack.description', 300) }),
    ...(optionalText(bag.nameEn, 'pack.nameEn', 96) === undefined ? {} : { nameEn: optionalText(bag.nameEn, 'pack.nameEn', 96) }),
    ...(optionalText(bag.descriptionEn, 'pack.descriptionEn', 300) === undefined ? {} : { descriptionEn: optionalText(bag.descriptionEn, 'pack.descriptionEn', 300) }),
    variants,
    settings,
    ...(palettes === undefined ? {} : { palettes }),
    ...(home ? { home } : {}),
    ...(quick ? { quick } : {}),
    ...(chrome ? { chrome } : {}),
    ...(settingsPage ? { settingsPage } : {}),
  }
  return plainClone(pack)
}

/**
 * The pack's own validated palette paints. Publication boundaries use this to let a theme's
 * declared gradients cross into the renderer while still rejecting arbitrary CSS.
 */
export function declaredPalettePaints(pack: ThemePackV2 | null | undefined): ReadonlySet<string> | undefined {
  const paints = (pack?.palettes ?? []).map(palette => palette.css)
  return paints.length ? new Set(paints) : undefined
}
