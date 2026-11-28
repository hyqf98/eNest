/** 插件未保存数据快照（shell:get-plugins-dirty 响应） */
export interface PluginDirtyState {
  items: Array<{
    pluginId: string
    /** 展示名（Tab 标题兜底 manifest 名） */
    name: string
    /** 插件经 enest.setDirty 上报的脏标记 */
    dirty: boolean
  }>
}

/** 一键保存结果（shell:save-all-plugins 响应） */
export interface PluginSaveSummary {
  /** 参与保存的运行中插件数 */
  total: number
  /** ack 成功（含无监听器直通）的插件数 */
  acked: number
  /** 超时 / 失败未确认的插件数 */
  timedOut: number
  /** 请求前上报为脏的插件数 */
  dirtyBefore: number
}
