/** 组件订阅宿主解析后的有效动画档位，不自行缓存主题设置；系统减动偏好由共享 hook 读取。 */
import { getAnimLevel } from '@renderer/gsap/marketMotion'
import { DEFAULT_ANIMATION_LEVEL, resolveAnimationLevel } from '@shared/theme/animationLevel'
import { useSyncExternalStore } from 'react'
export { useReducedMotion } from './useReducedMotion'

export function useAnimationLevel() {
  const level = useSyncExternalStore(subscribe, readLevel, () => DEFAULT_ANIMATION_LEVEL)
  return { level, getLevel: getAnimLevel }
}

function readLevel(): 'low' | 'medium' | 'high' {
  return resolveAnimationLevel(document.documentElement.dataset.anim)
}

function subscribe(listener: () => void): () => void {
  const observer = new MutationObserver(listener)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-anim'] })
  return () => observer.disconnect()
}
