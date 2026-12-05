// React 窗口控件只呈现状态并发送窗口操作；原生窗口是否允许执行仍由自身桥接裁决。
import { useLayoutEffect, useRef } from 'react'
import { useI18n } from '@renderer/hooks/useI18n'
import type { WindowControl } from '@shared/window/frame'
import { renderWindowControls } from './windowControlButtons'

export function WindowControls({ onControl }: { onControl: (control: WindowControl) => void }) {
  const slot = useRef<HTMLDivElement>(null)
  const { locale } = useI18n()
  useLayoutEffect(() => {
    if (slot.current) renderWindowControls(slot.current, locale, onControl)
  }, [locale, onControl])
  return <div className="window-controls" ref={slot} />
}
