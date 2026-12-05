/** 中文和英文使用共享分段控件，以当前 locale 为受控值，把变更交给调用方而不直接持久化。 */
import { Segmented } from '@renderer/components/ui/Segmented'
import type { Locale } from '@renderer/i18n'

interface Props {
  value: Locale
  onChange: (locale: Locale) => void
}

const OPTIONS: { value: Locale; label: string }[] = [
  { value: 'zh-CN', label: '中文' },
  { value: 'en-US', label: 'English' },
]

export function LanguageSelect({ value, onChange }: Props) {
  return <Segmented value={value} options={OPTIONS} onChange={onChange} ariaLabel="Language" />
}
