/** 壳窗口和主题共享动画档位；尚未读取偏好时按低档呈现。 */
import type { AnimationLevel } from '@shared/types/appearanceRegistration'

export const DEFAULT_ANIMATION_LEVEL = 'low'

export function isAnimationLevel(value: unknown): value is AnimationLevel {
  return value === 'low' || value === 'medium' || value === 'high'
}

export function resolveAnimationLevel(value: unknown): AnimationLevel {
  return isAnimationLevel(value) ? value : DEFAULT_ANIMATION_LEVEL
}
