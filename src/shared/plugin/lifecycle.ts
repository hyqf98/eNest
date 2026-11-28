// —— beforeClose 关闭确认：主进程超时与插件本地兜底为跨进程配对约定，改动需两端同步 ——

/** 主进程等待插件 beforeClose ack 的超时（ms） */
export const BEFORE_CLOSE_ACK_TIMEOUT_MS = 1500
/** 插件 preload 侧本地兜底上限（ms）：本地超时也按已 ack 上报，避免与主进程超时赛跑 */
export const BEFORE_CLOSE_ACK_LOCAL_CAP_MS = 2000

// —— save.requested 一键保存：窗口比 beforeClose 宽（数据持久化可能大于 1.5s） ——

/** 主进程等待插件 save.requested ack 的超时（ms） */
export const SAVE_REQUEST_ACK_TIMEOUT_MS = 5000
/** 插件 preload 侧 save.requested 本地防悬挂上限（ms）；主进程超时是真正兜底（配对约定） */
export const SAVE_REQUEST_ACK_LOCAL_CAP_MS = 5000

// —— 插件宿主资源策略（休眠 / LRU / crash 自愈）——

/**
 * 后台插件空闲休眠延迟（ms）：进入 background 后多久无激活即休眠
 * （销毁渲染进程、保留逻辑 Tab 与 session 快照）。默认 3 分钟。
 */
export const PLUGIN_HIBERNATE_DELAY_MS = 3 * 60 * 1000

/** 同时存活的插件渲染进程上限（LRU）：超限后把最久未激活的 background 插件立即休眠 */
export const PLUGIN_ALIVE_LIMIT = 6
