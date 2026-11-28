/** 市场安装结果：remote 已入队下载 / already 已安装幂等 */
export type MarketInstallMode = 'remote' | 'already'

export interface MarketInstallResult {
  ok: boolean
  mode?: MarketInstallMode
  /** remote 模式的队列任务 id（进度经 install-progress 推送） */
  jobId?: string
  name?: string
  error?: string
}
