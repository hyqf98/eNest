/** Workspace 搜索复用公共输入，挂载时才注册快捷键；结果筛选、合成状态与启动行为由调用方提供。 */
import { useEffect, useRef, type InputHTMLAttributes, type ReactNode, type RefObject } from 'react'
import { IS_MAC } from '@shared/platform'
import { useI18n } from '@renderer/hooks/useI18n'
import { SearchField } from '@renderer/components/SearchField'

interface Props {
  value: string
  onChange: (v: string) => void
  onShortcut?: () => void
  inputRef?: RefObject<HTMLInputElement>
  inputProps?: InputHTMLAttributes<HTMLInputElement>
  placeholder?: string
  leading?: ReactNode
  accessory?: ReactNode
}

export function SearchBox({ value, onChange, onShortcut, inputRef: suppliedRef, inputProps, placeholder, leading, accessory }: Props) {
  const localRef = useRef<HTMLInputElement>(null)
  const inputRef = suppliedRef ?? localRef
  const { t, locale } = useI18n()
  const shortcut = IS_MAC ? '⌘ K' : 'Ctrl K'

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        // 详情和安装弹窗打开时，焦点留在弹窗里。
        if (event.defaultPrevented || event.isComposing || document.querySelector('[role="dialog"], dialog[open]')) return
        event.preventDefault()
        if (onShortcut) { onShortcut(); return }
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [inputRef, onShortcut])

  return (
    <div className="search-wrap" role="search">
      <SearchField value={value} onChange={onChange} inputRef={inputRef} placeholder={placeholder ?? t('market.searchPlaceholder')}
        leading={leading} accessory={accessory}
        clearLabel={locale === 'en-US' ? 'Clear search' : '清空搜索'}
        trailing={<kbd className="search-shortcut" aria-hidden="true">{shortcut}</kbd>}
        inputProps={{ ...inputProps, onKeyDown: (event) => {
          inputProps?.onKeyDown?.(event)
          if (!inputProps?.onKeyDown && !event.defaultPrevented && !event.nativeEvent.isComposing && event.key === 'Escape') { onChange(''); inputRef.current?.blur() }
        } }} />
    </div>
  )
}
