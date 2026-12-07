// 统一工具提示的触发方式和弹层样式；提示内容不抢占触发控件的交互职责。
import { createContext, useContext, type ReactNode } from 'react'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import './ui.css'

/**
 * 祖先里是否已经有 TooltipProvider。
 * Radix 的 Tooltip 缺 Provider 时直接抛错，而渲染期未捕获的错误会卸载整棵 React 树——
 * 设置页曾因新加的图标按钮漏包 Provider，一点设置整个界面就白掉。所以这里自己兜底。
 */
const ProvidedContext = createContext(false)

interface TooltipProps {
  /** 提示内容；为空时直接渲染 children（不包 Trigger） */
  content: ReactNode
  children: ReactNode
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  /** 悬停延迟（ms），默认 350 */
  delayDuration?: number
}

/** 一组提示共用的 Provider：补上时相邻提示之间才会跳过首次延迟。可嵌套，内层不再重复包。 */
export function TooltipProvider({ children, delayDuration }: { children: ReactNode; delayDuration?: number }) {
  return (
    <ProvidedContext.Provider value={true}>
      <TooltipPrimitive.Provider delayDuration={delayDuration}>{children}</TooltipPrimitive.Provider>
    </ProvidedContext.Provider>
  )
}

/**
 * 统一轻提示。children 需要能接收 ref（原生元素或 forwardRef 组件）；
 * 悬停/聚焦均可触发，Esc 关闭，行为来自 Radix Tooltip。
 * 未提供 TooltipProvider 时自动补一个，调用方不必记得包。
 */
export function Tooltip({ content, children, side = 'top', align = 'center', delayDuration = 350 }: TooltipProps) {
  const provided = useContext(ProvidedContext)
  if (!content) return <>{children}</>
  const node = (
    <TooltipPrimitive.Root delayDuration={delayDuration}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content side={side} align={align} sideOffset={6} className="ui-tooltip">
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
  return provided ? node : <TooltipProvider>{node}</TooltipProvider>
}
