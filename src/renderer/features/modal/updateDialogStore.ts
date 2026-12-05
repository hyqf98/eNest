/**
 * 协调弹框开关、待保存插件与重启安装请求；更新进度由 UpdateDialog 订阅，不在此重复缓存。
 * 设置入口与弹框共用保存和安装动作，宿主更新器等待保存后才关闭窗口。
 */
import { create } from 'zustand'
import { isMockShell, shellApi } from '@renderer/services/shellApi'
import { notify } from '@renderer/features/notification/notifyService'
import { t } from '@renderer/i18n'
import type { PluginDirtyState } from '@shared/types/ipc/pluginSave'

interface UpdateDialogState {
  open: boolean
  saving: boolean
  dirtyItems: PluginDirtyState['items'] | null
  openDialog(): void
  closeDialog(): void
  setDirtyItems(items: PluginDirtyState['items']): void
  restartAfterSave(): Promise<void>
}

export const useUpdateDialogStore = create<UpdateDialogState>((set, get) => ({
  open: false,
  saving: false,
  dirtyItems: null,
  openDialog: () => {
    if (!isMockShell && shellApi.openNativeModal) {
      void shellApi.openNativeModal({ kind: 'update' }).catch(() => notify.error('更新窗口未能打开，请重试'))
      return
    }
    set({ open: true })
  },
  closeDialog: () => { if (!get().saving) set({ open: false }) },
  setDirtyItems: (dirtyItems) => set({ dirtyItems }),
  restartAfterSave: async () => {
    const install = shellApi.installUpdate
    if (!install || get().saving) return
    // Zustand 同步写入，两个入口和同一帧双击也只会启动一次保存。
    set({ open: true, saving: true })
    try {
      if (shellApi.getPluginsDirty) {
        try {
          const snapshot = await shellApi.getPluginsDirty()
          set({ dirtyItems: snapshot.items })
        } catch {
          /* 检测失败不阻塞保存 */
        }
      }
      const summary = await shellApi.saveAllPlugins?.()
      if (summary && summary.timedOut > 0) {
        notify.warn(t('update.dialog.saveTimeout', { count: String(summary.timedOut) }))
      }
    } catch {
      // 保持现有产品语义：保存失败或超时会提示，仍允许继续重启安装。
      notify.warn(t('update.dialog.saveFailed'))
    }
    try {
      const state = await install()
      if (state.status === 'error') {
        set({ saving: false })
        notify.error(state.error || t('toasts.updateError'))
      }
      // 成功时维持 saving，直到主进程退出；避免再次提交安装。
    } catch (error) {
      set({ saving: false })
      notify.error(error instanceof Error ? error.message : t('toasts.updateError'))
    }
  },
}))
