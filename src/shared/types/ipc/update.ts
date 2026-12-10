/** 更新状态推送到渲染层的负载 */
export interface UpdateStatePayload {
  status: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error'
  currentVersion: string
  latestVersion?: string
  releaseName?: string
  releaseNotes?: string
  progress?: number
  downloaded?: boolean
  error?: string
  packaged?: boolean
  /**
   * 这个平台不能自动安装，只能由用户手动下载。
   * macOS 未用 Apple 开发者证书签名时属于这种情况：系统更新器装新版本前会校验签名，
   * ad-hoc 签名过不了，自动安装必然失败。界面据此只提供「打开发布页」。
   */
  manualInstall?: boolean
  /** 打开发布页用的地址；manualInstall 为真时由界面使用。 */
  releasePageUrl?: string
}
