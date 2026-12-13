// 原生文件能力可用时才打开专用界面，关闭后恢复之前 Quick 高度；旧能力探测结果随订阅失效。
import { useCallback, useEffect, useRef, useState } from 'react'
import { shellApi } from '@renderer/services/shellApi'

export function useQuickFiles(shown: number, visible: boolean) {
  const [filesEnabled, setFilesEnabled] = useState(false)
  const [fileInput, setFileInput] = useState<string | null>(null)
  const [fileSurface, setFileSurface] = useState<string | null>(null)
  const fileSurfaceRef = useRef<string | null>(null)
  const previousFileHeight = useRef(0)
  const setFileMode = useCallback((initial: string | null, restoreHeight = true) => {
    if (initial !== null && fileSurfaceRef.current === null) previousFileHeight.current = innerHeight
    if (restoreHeight && initial === null && fileSurfaceRef.current !== null && previousFileHeight.current && !document.hidden) shellApi.quickResize?.(previousFileHeight.current)
    fileSurfaceRef.current = initial; setFileSurface(initial)
  }, [])

  useEffect(() => {
    if (!visible) return
    let version = 0
    const read = () => {
      const token = ++version
      void shellApi.searchFiles?.({ operation: 'status' }).then(result => {
        if (token !== version) return
        const enabled = result.status === 'ready'; setFilesEnabled(enabled)
        if (!enabled) { setFileInput(null); setFileMode(null) }
      }).catch(() => { if (token === version) { setFilesEnabled(false); setFileMode(null) } })
    }
    read()
    const off = shellApi.onEvent?.(event => { if (event.type === 'settings-changed' && event.generalKeys.some(key => key === 'fileSearch' || key === 'dataRoot')) { setFileInput(null); read() } })
    return () => { version++; off?.() }
  }, [setFileMode, shown, visible])

  return { filesEnabled, fileInput, setFileInput, fileSurface, fileSurfaceRef, setFileMode }
}
