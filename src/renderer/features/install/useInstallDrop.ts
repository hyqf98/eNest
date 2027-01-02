/**
 * ShellLayout 的拖放安装后备入口；已有原生处理时不监听，内部拖拽也不发起安装。
 * 在 window 捕获文件拖放，避免跨子节点时遮罩闪烁，同时拦截浏览器默认打开行为。
 * 通过 preload 取得文件路径后，将安装包交给宿主校验和安装。
 */
import { useEffect, useRef, useState } from 'react'
import { pluginErrorMessage } from '@shared/plugin/pluginErrorMessage'
import { notify } from '@renderer/features/notification/notifyService'
import { shellApi } from '@renderer/services/shellApi'

export interface UseInstallDropResult {
  /** 是否正在拖入文件（用于显示全窗遮罩） */
  dragging: boolean
}

function isFileDrag(e: DragEvent): boolean {
  const types = e.dataTransfer?.types
  if (!types) return false
  // DOMStringList / readonly string[] 兼容
  return Array.from(types as ArrayLike<string>).includes('Files')
}

/** File → 绝对路径：优先 preload webUtils，兜底 file.path（旧 Electron） */
function filePathOf(file: File): string {
  const viaApi = shellApi.getPathForFile?.(file)
  if (viaApi) return viaApi
  const legacy = (file as File & { path?: string }).path
  return typeof legacy === 'string' ? legacy : ''
}

export function useInstallDrop(): UseInstallDropResult {
  const [dragging, setDragging] = useState(false)
  // dragenter/leave 在子元素间会成对触发，用计数器避免遮罩闪烁
  const counter = useRef(0)

  useEffect(() => {
    if (window.enestInstallNative) return
    const onDragEnter = (e: DragEvent): void => {
      if (!isFileDrag(e)) return
      e.preventDefault()
      counter.current += 1
      setDragging(true)
    }

    const onDragOver = (e: DragEvent): void => {
      if (!isFileDrag(e)) return
      // 必须 preventDefault，否则 drop 不会触发
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }

    const onDragLeave = (e: DragEvent): void => {
      if (!isFileDrag(e)) return
      e.preventDefault()
      counter.current = Math.max(0, counter.current - 1)
      if (counter.current === 0) setDragging(false)
    }

    const onDrop = (e: DragEvent): void => {
      // 始终阻止默认打开/导航行为
      e.preventDefault()
      counter.current = 0
      setDragging(false)
      const files = e.dataTransfer?.files
      if (!files || files.length === 0) return
      for (let i = 0; i < files.length; i++) {
        const path = filePathOf(files[i])
        if (!path) { notify.error('当前环境无法读取拖入的文件，请在 eNest 桌面应用中安装'); continue }
        if (!/\.(zip|enestplugin)$/i.test(path)) { notify.warn('请选择 .zip 或 .enestplugin 插件包'); continue }
        // 安装结果由主进程事件统一展示在安装面板中。
        void shellApi.installPlugin(path).catch(error => { notify.error(pluginErrorMessage(error, '安装请求失败，请重新选择安装包。')) })
      }
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [])

  return { dragging }
}
