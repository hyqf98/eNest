// 拖柄只承接插件跨窗口拖放及图标展示，不截获 Quick 输入框文字与搜索手势。
import type { CSSProperties, ReactNode } from 'react'
import type { QuickPluginPresentation } from '@shared/types/quick'
import { PluginIcon } from '@renderer/components/PluginIcon'

interface Props {
  plugin: QuickPluginPresentation
  gripIcon?: string
  className: string
  style?: CSSProperties
  onDetach(): void
  children?: ReactNode
}

/**
 * 只留图标：插件名放进 title/aria-label，不再占用输入框左侧的文字位。
 * 名称本身是可见的（标题栏、设置页、搜索结果都会显示），放进输入框反而让
 * 用户以为那是输入框里的内容或一个已输入的词。
 */
export function QuickPluginGrip({ plugin, gripIcon, className, style, onDetach }: Props) {
  return <button type="button" className={`plugin-grip ${className}`} style={style} data-quick-native-drag
    title={`拖出「${plugin.title}」成为独立窗口；点击也可分离`} aria-label={`将${plugin.title}独立显示`} onClick={onDetach}>
    <span className="plugin-grip-icon" aria-hidden="true"><PluginIcon slot="tab" size={20} src={gripIcon} fallbackSrc={plugin.icon} glyph={plugin.glyph || '⌥'} /></span>
  </button>
}
