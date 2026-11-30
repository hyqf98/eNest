export const APP_NAME = 'eNest'
export const PROTOCOL = 'enest'

export const SHELL_PARTITION = 'enest-shell'

/** 数据根目录名（用户主目录下的隐藏目录，如 ~/.eNest） */
export const DATA_DIR_NAME = '.eNest'
export const PROJECT_DATA_DIR_NAME = '.enest'
export const PLUGINS_DIR = 'plugins'
export const DATA_SUBDIR = 'data'
export const THEMES_DIR = 'themes'
export const FONTS_DIR = 'fonts'
export const SETTINGS_FILE = 'settings.json'
export const DATABASE_FILE = 'enest.db'

/**
 * 外部链接（shell.openExternal / 插件页外链引流）允许的协议白名单，
 * externalLinks.ts 与 pluginHandlers.ts 共用单一来源；
 * javascript: 等危险协议一律不在白名单内。
 */
export const EXTERNAL_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:'])
