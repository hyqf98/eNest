/** 声明式内容处理指令；字符串指令继续保持兼容。img/files 对应 Quick 粘贴的图片/文件上下文。 */
export type PluginFeatureCommand = string
  | { type: 'regex'; label: string; match?: string; regex?: string; minLength?: number }
  | { type: 'over'; label: string; exclude?: string; minLength?: number; maxLength?: number }
  | { type: 'img'; label: string; extensions?: string[] }
  | { type: 'files'; label: string; extensions?: string[]; minCount?: number; maxCount?: number; allowDirectory?: boolean }

/** Text input semantics are independent of feature activation and window placement. */
export interface PluginFeatureInput {
  type: 'text'
  /** prefix consumes an exact declared alias followed by whitespace and nonempty text. */
  trigger: 'prefix' | 'none'
}

export interface PluginFeature {
  code: string
  title?: string
  explain?: string
  cmds: PluginFeatureCommand[]
  /** Omitted: an unrestricted over declaration enables compatible prefix input; other names stay unchanged. */
  input?: PluginFeatureInput
  activation?: import('@shared/types/pluginLaunch').PluginFeatureActivation
  /** 只从原生小组件选择器执行；须声明 command activation，cmds 留空。 */
  widget?: true
}
