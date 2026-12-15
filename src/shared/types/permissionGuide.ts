/** 底部系统权限授权浮条的受限桥接类型；只描述宿主下发的应用信息和少量导航动作。 */
export interface PermissionGuideState {
  /** 应用显示名，如 eNest */
  appName: string
  /** 可拖入系统设置的应用包名，如 eNest.app */
  bundleName: string
  /** 宿主生成的应用图标 data URL；为空时页面使用字母占位 */
  iconDataUrl: string
  /** 完整的系统设置路径，用于可访问性文案 */
  settingsLabel: string
  /** 系统设置里的权限面板名称，如「录屏与系统录音」 */
  settingsName: string
  locale: 'zh-CN' | 'en-US'
  /** 只有拿到真实 .app 包路径时才能启动原生拖放 */
  canDrag: boolean
}

export interface PermissionGuideApi {
  getState(): Promise<PermissionGuideState | null>
  onState(listener: (state: PermissionGuideState) => void): () => void
  drag(): void
  openSettings(): void
  close(): void
}
