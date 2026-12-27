import type { ThemeSettingPresentation as FieldPresentation, ThemeSettingsField } from '@shared/types/appearance'

// 主题指定的控件优先。透明度和普通微调项共用紧凑滑杆，换算只发生在显示和输入时。
export type ThemeSettingPresentation = Exclude<FieldPresentation, 'transparency'>

export function themeSettingsPresentation(field: ThemeSettingsField): ThemeSettingPresentation | undefined {
  if (field.presentation === 'transparency') return 'slider-cluster'
  if (field.presentation) return field.presentation
  if (field.type === 'slider' && (field.binding.target === 'component' || field.binding.target === 'notification' || field.binding.target === 'layout')) return 'slider-cluster'
  if (field.type !== 'select') return undefined
  // 选项自带缩略图时按卡片呈现，主题只需提供素材，不必重复声明。
  if ((field.options ?? []).some(option => option.preview)) return 'cards'
  // 兼容推断：内置背景效果与氛围配色沿用宿主自带缩略图库。
  if (field.binding.target === 'background' && field.binding.key === 'effect') return 'cards'
  if (field.binding.target === 'background' && field.binding.key === 'palette') return 'cards'
  return (field.options?.length ?? 0) <= 5 ? 'segmented' : 'dropdown'
}
