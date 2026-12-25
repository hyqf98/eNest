// 托盘是独立窗口，避免为一次弹出加载并展开整套设置词典。
export const trayCardLabels = {
  'zh-CN': {
    loading: '正在加载…', unavailable: '暂时无法显示', retry: '重试',
    move: '按住卡片拖动排序，也可以按上下方向键移动', failed: '顺序保存失败，请重新拖动',
    preview: '预览与排序', openFailed: '托盘打开失败，请检查卡片是否可用后重试',
    cardCount: '{count} 张卡片',
  },
  'en-US': {
    loading: 'Loading…', unavailable: 'Temporarily unavailable', retry: 'Retry',
    move: 'Hold and drag to reorder or use the up and down arrow keys', failed: 'Could not save order. Drag again to retry.',
    preview: 'Preview & reorder', openFailed: 'Check that a card is available, then open the tray again.',
    cardCount: 'Cards: {count}',
  },
} as const
