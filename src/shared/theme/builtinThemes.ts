import { DEFAULT_THEME_PACKAGE } from '@shared/theme/defaultTheme/package'

export { DEFAULT_BODY_FONT, DEFAULT_MONO_FONT, DEFAULT_THEME_IDENTITY, DEFAULT_THEME_PACKAGE } from '@shared/theme/defaultTheme/package'

/** 注册表从默认主题包取来源和贡献，不在此处维护另一份内置主题名单。 */
export const BUILTIN_THEME_SOURCE = DEFAULT_THEME_PACKAGE.id
export const BUILTIN_THEME_PACKS = DEFAULT_THEME_PACKAGE.contributes.themePacks
