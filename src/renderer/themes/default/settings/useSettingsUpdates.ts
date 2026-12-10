// 更新订阅跟随整页生命周期而不是当前标签；原生新事件优先于迟回的初始化读数。
import { useCallback, useEffect, useRef, useState } from 'react'
import { useUpdateDialogStore } from '@renderer/features/modal/updateDialogStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { toastStore } from '@renderer/features/notification/useToast'
import { shellApi } from '@renderer/services/shellApi'
import type { UpdateStatePayload } from '@shared/types/ipc/update'

/** Update events stay subscribed while any settings tab is open. */
export function useSettingsUpdates() {
  const { t } = useI18n()
  const [updateState, setUpdateState] = useState<UpdateStatePayload | null>(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const checkingRef = useRef(false)
  const stateRevision = useRef(0)
  const restartAfterSave = useUpdateDialogStore((s) => s.restartAfterSave)

  /** 订阅主进程 update-status 推送，并拉取一次当前状态 */
  useEffect(() => {
    const initialRevision = stateRevision.current
    const off = shellApi.onEvent((payload) => {
      if (payload.type === 'update-status' && payload.state) {
        stateRevision.current++
        setUpdateState(payload.state)
        const st = payload.state.status
        // 通知只在事件侧提示一次，避免与 handleCheckUpdate 结果回调重复
        if (st === 'not-available' && checkingRef.current) {
          toastStore.getState().push(t('toasts.updateNone'))
        } else if (st === 'downloaded') {
          toastStore.getState().push(t('toasts.updateReady'))
        } else if (st === 'error' && payload.state.error) {
          toastStore.getState().push(t('toasts.updateError'))
        }
      }
    })
    void shellApi.getUpdateState?.().then(state => {
      if (stateRevision.current === initialRevision) setUpdateState(state)
    }).catch(() => undefined)
    return () => {
      stateRevision.current++
      off()
    }
  }, [t])

  const handleCheckUpdate = useCallback(() => {
    const check = shellApi.checkForUpdates
    if (!check || checkingRef.current) return
    const revision = ++stateRevision.current
    checkingRef.current = true
    setCheckingUpdate(true)
    void (async () => {
      try {
        const result = await check()
        if (result && revision === stateRevision.current) setUpdateState(result)
      } catch {
        toastStore.getState().push(t('toasts.updateError'))
      } finally {
        checkingRef.current = false
        setCheckingUpdate(false)
      }
    })()
  }, [t])

  /** 点下载：交给主进程下载并安装，进度经 update-status 推回，完成后界面换成重启按钮。 */
  const handleDownloadUpdate = useCallback(() => {
    const download = shellApi.downloadUpdate
    if (!download) return
    void download().catch(() => toastStore.getState().push(t('toasts.updateError')))
  }, [t])

  const handleInstallUpdate = useCallback(() => {
    void restartAfterSave()
  }, [restartAfterSave])

  return { updateState, checkingUpdate, handleCheckUpdate, handleDownloadUpdate, handleInstallUpdate }
}
