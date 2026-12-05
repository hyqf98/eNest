import type { UpdateStatePayload } from '@shared/types/ipc/update'

/** 只有已发现或正在下载、已下载的版本才向 Quick 和设置展示更新入口。 */
export function availableUpdateVersion(state: UpdateStatePayload | null): string | null {
  if (!state || (state.status !== 'available' && state.status !== 'downloading' && state.status !== 'downloaded')) return null
  return state.latestVersion?.trim().slice(0, 256) || null
}
