import type { UserProfile } from '@shared/types/accountProfile'

/** 区分浏览器回调和设备码会话；设备码仅用于宿主启用该流程的提供者。 */
export type AccountLoginSession =
  | { mode: 'web'; verificationUri: string; expiresInSeconds: number }
  | { mode: 'device'; userCode: string; verificationUri: string; expiresInSeconds: number; copied?: boolean }

/** 登录提供者由宿主登记，不开放给插件注册账号处理器。 */
export interface AccountLoginProvider {
  id: string
  name: string
  available: boolean
  deviceFlow?: boolean
}

export interface AccountState {
  user: UserProfile | null
  providerId: string | null
  providers: AccountLoginProvider[]
  pendingProviderId: string | null
  session: AccountLoginSession | null
  credentialNotice?: 'session-only' | 'reauth-required'
}

export type AccountLoginResult =
  | { ok: true; data: AccountLoginSession }
  | { ok: false; error: string }
