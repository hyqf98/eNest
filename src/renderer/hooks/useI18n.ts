/**
 * React 组件订阅当前 locale、翻译和切换动作，不自行读写持久化。
 * 模块级文案可用 i18n/index 的 t()，无需订阅 React 状态。
 */
import { useI18nStore, type Locale } from '@renderer/i18n'

export type { Locale }

/** 读取当前语言、翻译函数与切换动作 */
export function useI18n() {
  const locale = useI18nStore((s) => s.locale)
  const t = useI18nStore((s) => s.t)
  const setLocale = useI18nStore((s) => s.setLocale)
  const hydrate = useI18nStore((s) => s.hydrate)
  return { locale, t, setLocale, hydrate }
}
