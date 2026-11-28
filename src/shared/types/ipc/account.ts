import type { AccountLoginSession } from '@shared/types/account'
import type { UserProfile } from '@shared/types/accountProfile'

/** shell:github-login 响应：mode=web（回环授权码流，免输码）或 mode=device（设备流） */
export type GithubLoginSessionPayload = AccountLoginSession

/** shell:get-profile 响应 */
export interface GithubProfileState {
  user: UserProfile | null
  /** 已保存加密 token（启动刷新用） */
  hasToken: boolean
  /** 授权回调 / 设备流轮询等待中 */
  polling: boolean
}
