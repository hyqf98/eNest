/** 各窗口共享语言状态及读写约定，仅读语言的独立窗口无需加载主窗词典。 */
import { create } from 'zustand'

export type Locale = 'zh-CN' | 'en-US'
export const DEFAULT_LOCALE: Locale = 'zh-CN'

interface LocalePersistence {
  read: () => Promise<unknown>
  write?: (locale: Locale) => Promise<void>
}

let persistence: LocalePersistence | undefined

/** 只有可信主窗提供写入能力，独立窗口可以只配置读取。 */
export function configureLocalePersistence(adapter: LocalePersistence): void {
  persistence = adapter
}

export function isLocale(value: unknown): value is Locale {
  return value === 'zh-CN' || value === 'en-US'
}

interface LocaleState {
  locale: Locale
  hydrated: boolean
  hydrate: (initial?: { locale?: unknown }) => Promise<void>
  setLocale: (locale: Locale) => Promise<void>
}

export const useI18nStore = create<LocaleState>((set, get) => ({
  locale: DEFAULT_LOCALE,
  hydrated: false,

  hydrate: async initial => {
    if (get().hydrated) return
    let locale: Locale = DEFAULT_LOCALE
    try {
      const candidate = initial ? initial.locale : await persistence?.read()
      if (isLocale(candidate)) locale = candidate
      else if (typeof candidate === 'string' && candidate.startsWith('en')) locale = 'en-US'
    } catch {
      /* 无主进程时保持默认 */
    }
    document.documentElement.lang = locale
    set({ locale, hydrated: true })
  },

  setLocale: async locale => {
    document.documentElement.lang = locale
    set({ locale })
    try {
      await persistence?.write?.(locale)
    } catch {
      /* 持久化失败时仅本地生效 */
    }
  },
}))
