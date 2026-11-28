/** 开发插件失效原因：目录不存在 / plugin.json 读不出或没有 id / 其中的 id 与登记的不一致 */
export type MissingDevPluginReason = 'directory-missing' | 'manifest-unreadable' | 'id-changed'

/** 开发者控制台里置灰展示的失效开发插件；记录仍在 dev.json，用户可移除或把目录放回原处后重启恢复 */
export interface MissingDevPlugin {
  /** 登记时的插件 id */
  id: string
  /** 登记时的源码目录（绝对路径） */
  path: string
  reason: MissingDevPluginReason
  /** 目录里现在实际声明的 id（仅 reason 为 id-changed 时有值） */
  actualId?: string
}
