// 原生与 React 窗口控件共用动作标签；保持无障碍名称与界面语言一致。
export const windowControlLabels = {
  'zh-CN': { group: '窗口控制', close: '关闭', minimize: '最小化', maximize: '最大化或还原' },
  'en-US': { group: 'Window controls', close: 'Close', minimize: 'Minimize', maximize: 'Maximize or restore' },
} as const
