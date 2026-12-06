/**
 * 壳界面的 React 线性图标，与原生覆盖页共享内联 SVG 路径，不引入 npm 图标依赖。
 * 路径沿用 Lucide（ISC，https://lucide.dev）的 24 网格和 currentColor 规范；
 * 默认描边 1.6，使用圆角线端与转角。
 */
import type { SVGProps } from 'react'
import { ICON_STROKE_WIDTH } from '@renderer/icons.paths'

export { ICON_STROKE_WIDTH, lucideSvgMarkup, LUCIDE_PATHS } from '@renderer/icons.paths'

type IconProps = SVGProps<SVGSVGElement> & {
  size?: number | string
  strokeWidth?: number | string
}

function baseProps({ size = 16, strokeWidth = ICON_STROKE_WIDTH, ...rest }: IconProps) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
    focusable: 'false' as const,
    ...rest,
  }
}

/** Lucide chevron-left */
export function ChevronLeftIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="m15 18-6-6 6-6" />
    </svg>
  )
}

export function ArrowUpFromLineIcon(props: IconProps) {
  return <svg {...baseProps(props)}>
    <path d="M12 16V4m-5 5 5-5 5 5M5 20h14" />
  </svg>
}

/** Lucide chevron-right */
export function ChevronRightIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="m9 18 6-6-6-6" />
    </svg>
  )
}

/** Lucide chevron-up（收起） */
export function ChevronUpIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="m18 15-6-6-6 6" />
    </svg>
  )
}

/** Lucide search */
export function SearchIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="m21 21-4.34-4.34" />
      <circle cx="11" cy="11" r="8" />
    </svg>
  )
}

/** Lucide settings（齿轮） */
export function SettingsIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

/** Lucide user（个人资料 tab） */
export function UserIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  )
}

/** Lucide palette（外观 tab） */
export function PaletteIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
      <circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
      <circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
      <circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
      <path d="M12 2C6.5 2 2 6.5 2 12s4.2 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2" />
    </svg>
  )
}

/** Lucide keyboard（快捷键 tab） */
export function KeyboardIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M10 8h.01" />
      <path d="M12 12h.01" />
      <path d="M14 8h.01" />
      <path d="M16 12h.01" />
      <path d="M18 8h.01" />
      <path d="M6 8h.01" />
      <path d="M7 16h10" />
      <path d="M8 12h.01" />
      <rect width="20" height="16" x="2" y="4" rx="2" />
    </svg>
  )
}

/** Lucide terminal（开发者 tab） */
export function TerminalIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="m4 17 6-6-6-6" />
      <path d="M12 19h8" />
    </svg>
  )
}

/** Lucide database（插件数据 tab） */
export function DatabaseIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <ellipse cx="12" cy="5" rx="9" ry="3" />
      <path d="M3 5v14a9 3 0 0 0 18 0V5" />
      <path d="M3 12a9 3 0 0 0 18 0" />
    </svg>
  )
}

/** Lucide trash-2（卸载） */
export function Trash2Icon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  )
}

/** Lucide house（首页 Tab） */
export function HouseIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
      <path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  )
}

/** Lucide rotate-cw（崩溃重试） */
export function RotateCwIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  )
}

/** Lucide x（关闭 Tab） */
export function XIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  )
}

/** Lucide package-plus（安装插件） */
export function PackagePlusIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M12 22V12" />
      <path d="M16 17h6" />
      <path d="M19 14v6" />
      <path d="M21 10.535V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.729l7 4a2 2 0 0 0 2 .001l1.675-.955" />
      <path d="M3.29 7 12 12l8.71-5" />
      <path d="m7.5 4.27 8.997 5.148" />
    </svg>
  )
}

/** Lucide code（源码仓库） */
export function CodeIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="m16 18 6-6-6-6" />
      <path d="m8 6-6 6 6 6" />
    </svg>
  )
}

/** Lucide folder（本地文件夹） */
export function FolderIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
    </svg>
  )
}

/** Lucide arrow-right（提交） */
export function ArrowRightIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  )
}

/** Lucide arrow-down（下载） */
export function ArrowDownIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M12 5v14" />
      <path d="m19 12-7 7-7-7" />
    </svg>
  )
}

/** Lucide check（完成） */
export function CheckIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

/** Lucide alert（失败提示）：只有竖线与圆点，外圈的圆由按钮自己充当 */
export function AlertIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M12 7v6" />
      <path d="M12 17h.01" />
    </svg>
  )
}

