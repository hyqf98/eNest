/**
 * 兼容旧 toastStore.push，转发给 notifyService，不创建独立队列或指定位置。
 * 统一通知服务按用户设置选择位置；新调用可直接使用 notify。
 */
import { create } from 'zustand'
import type { ToastKind } from '@shared/types/ipc/shellEvents'
import { notify } from '@renderer/features/notification/notifyService'

/** Toast 兼容 store：push 转发 notifyService；组件应改用 notify.xxx */
export const toastStore = create<{
  push: (message: string, type?: ToastKind) => void
}>(() => ({
  push: (message, type) => {
    const level = type ?? 'info'
    // 兼容旧调用，统一由通知服务按用户设置选择原生容器位置
    notify.custom({ body: message, level })
  },
}))
