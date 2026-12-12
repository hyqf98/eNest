import { contextBridge, ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { InstallSurfaceState } from '@shared/types/install'
import { bindNativeInstallDrop } from './drop'

/** 安装浮层只回报就绪、内容高度和任务操作；提交文件通过隔离环境中的原生拖放。 */
export function exposeInstallSurfaceBridge(): void {
  bindNativeInstallDrop()
  contextBridge.exposeInMainWorld('enestInstall', {
    ready: (presentationId?: number) => ipcRenderer.send(IpcChannels.InstallSurfaceReady, presentationId),
    measure: (presentationId: number, height: number) => ipcRenderer.send(IpcChannels.InstallSurfaceReady, presentationId, height),
    dismiss: (jobId: string) => ipcRenderer.send(IpcChannels.InstallSurfaceDismiss, jobId),
    cancel: (jobId: string) => ipcRenderer.send(IpcChannels.InstallSurfaceCancel, jobId),
    hide: () => ipcRenderer.send(IpcChannels.InstallSurfaceHide),
    clear: () => ipcRenderer.send(IpcChannels.InstallSurfaceClear),
    onState: (listener: (state: InstallSurfaceState) => void) => {
      const handle = (_event: Electron.IpcRendererEvent, state: InstallSurfaceState) => listener(state)
      ipcRenderer.on(IpcChannels.InstallSurfaceState, handle)
      return () => ipcRenderer.removeListener(IpcChannels.InstallSurfaceState, handle)
    }
  })
}
