/** GitHub 账号个人资料（设置 profile 段 user 字段；access token 单独加密存储，不落设置） */
export interface UserProfile {
  githubId?: number
  /** GitHub 用户名（@login） */
  login: string
  /** 显示名（可为空） */
  name: string | null
  /** GitHub 上的原始头像 URL（仅记录来源） */
  avatarUrl: string | null
  /** 主进程预取并缓存的头像 data URL（≤256KB），轨道/设置页离线直渲染 */
  avatarDataUrl: string | null
  /** 主页 https://github.com/{login} */
  htmlUrl: string | null
  /** 本次授权完成时间（ms） */
  connectedAt: number
}

/** 设置 → 个人资料段（已连接账号与兼容字段） */
export interface ProfileSettings {
  /** @deprecated 历史配置字段，仅保留数据兼容。登录使用发布方构建配置。 */
  githubClientId?: string
  /** 已连接的账号信息；未登录为空 */
  user?: UserProfile
}
