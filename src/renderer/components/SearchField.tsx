/** 首页与 Quick 共用输入槽位、清空和焦点反馈；键盘导航、合成态与查询策略由调用方管理。 */
import type { InputHTMLAttributes, ReactNode, RefObject } from 'react'
import { SearchIcon, XIcon } from './icons'
import './SearchField.css'

interface Props {
  value: string
  onChange: (value: string) => void
  inputRef: RefObject<HTMLInputElement>
  placeholder: string
  clearLabel?: string
  leading?: ReactNode
  trailing?: ReactNode
  /** 输入有内容、显示清空按钮时仍保留的工具入口。 */
  accessory?: ReactNode
  /** 隐藏输入光标但仍保留焦点：Quick 里用方向键在网格中选项时使用。 */
  caretHidden?: boolean
  inputProps?: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'placeholder'>
}

export function SearchField({ value, onChange, inputRef, placeholder, clearLabel = '清空搜索', leading, trailing, accessory, caretHidden = false, inputProps }: Props) {
  return (
    <div className="search-box">
      {leading ?? <SearchIcon size={19} />}
      <input ref={inputRef} type="search" aria-label={placeholder} autoComplete="off" spellCheck={false}
        {...inputProps} data-caret-hidden={caretHidden ? 'true' : undefined} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} />
      {value ? (
        <button type="button" className="search-clear" aria-label={clearLabel}
          onClick={() => { onChange(''); inputRef.current?.focus() }}><XIcon size={15} /></button>
      ) : trailing}
      {accessory}
    </div>
  )
}
