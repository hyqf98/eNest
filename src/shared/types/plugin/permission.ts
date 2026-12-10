/**
 * 系统权限的跨端类型：主进程、preload 与插件页面共用同一套名称。
 * 系统授权由 macOS/Windows 直接管，宿主只解释缺什么、去哪开，不能代替用户点「允许」。
 */

/** 系统权限类型；新增类型时同步主进程的说明文案表、设置页地址表和本文件。 */
export type SystemPermissionKind = 'screen' | 'accessibility' | 'microphone' | 'camera' | 'notification'

/**
 * 系统权限状态：
 *  - granted 已授权
 *  - not-determined 尚未询问过（首次实际使用时系统会弹授权窗）
 *  - denied 已被用户在系统设置里拒绝
 *  - restricted 被管理策略锁定，用户自己改不了
 *  - unknown 本平台查不到状态（不拦截）
 *  - not-applicable 本平台或本场景不需要该授权
 */
export type SystemPermissionStatus = 'granted' | 'not-determined' | 'denied' | 'restricted' | 'unknown' | 'not-applicable'

export interface SystemPermissionSnapshot {
  kind: SystemPermissionKind
  status: SystemPermissionStatus
  /** 面向用户的一句说明：缺什么、去哪开、为什么现在不能用。放行状态为空。 */
  reason?: string
}
