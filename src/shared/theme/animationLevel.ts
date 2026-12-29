/** 壳窗口和主题共享动画档位与加载角色，旧配置沿用默认档位和角色。 */
import type { LoadingRunner } from '@shared/types/appearance'
import type { AnimationLevel } from '@shared/types/appearanceRegistration'

export const DEFAULT_ANIMATION_LEVEL = 'low'
// 沿用已保存的角色标识，更新图像和名称时无需迁移主题配置。
export const DEFAULT_LOADING_RUNNER = 'sprout'

export function isAnimationLevel(value: unknown): value is AnimationLevel {
  return value === 'low' || value === 'medium' || value === 'high'
}

export function resolveAnimationLevel(value: unknown): AnimationLevel {
  return isAnimationLevel(value) ? value : DEFAULT_ANIMATION_LEVEL
}

export function isLoadingRunner(value: unknown): value is LoadingRunner {
  return value === 'sprout' || value === 'courier'
}

export function resolveLoadingRunner(value: unknown): LoadingRunner {
  return isLoadingRunner(value) ? value : DEFAULT_LOADING_RUNNER
}
