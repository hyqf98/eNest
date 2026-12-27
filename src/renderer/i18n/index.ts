/** 首次翻译时只展开当前语言，缺词回退到中文，再回退到键名。 */
import zhCN from './zh-CN'
import enUS from './en-US'
import { DEFAULT_LOCALE, useI18nStore, type Locale } from './locale'
export { configureLocalePersistence, DEFAULT_LOCALE, isLocale, useI18nStore, type Locale } from './locale'

export type FlatDict = Record<string, string>
type NestedDict = { [key: string]: string | NestedDict }

// 直接写进同一个查找表，避免为每层分组创建临时对象、重复复制已展开的词条。
function flattenDict(obj: NestedDict, out: FlatDict, prefix = ''): void {
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string') out[path] = value
    else flattenDict(value, out, path)
  }
}

const dictionaries: Partial<Record<Locale, FlatDict>> = {}

function dictionary(locale: Locale): FlatDict {
  const cached = dictionaries[locale]
  if (cached) return cached
  const out: FlatDict = Object.create(null)
  flattenDict(locale === 'en-US' ? enUS : zhCN, out)
  dictionaries[locale] = out
  return out
}

/** 统一模块和组件的翻译调用，始终使用当前语言。 */
export function t(key: string, params?: Record<string, string | number>): string {
  const { locale } = useI18nStore.getState()
  const raw = dictionary(locale)[key] ?? dictionary(DEFAULT_LOCALE)[key]
  if (raw === undefined) return key
  if (!params) return raw
  return raw.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}
