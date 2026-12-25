// 一张指标卡：标题、大数字、对比行、一行小字和一条海浪。四张卡结构相同，差别在数字怎么取。
// 鼠标移到浪上时大数字变成那一点的值，小字变成「多久以前」，浪上有一条竖线指着位置。
import { useState, type ReactNode } from 'react'
import { WaveChart, type WaveHover } from './WaveChart'
import type { WaveFpsMode } from './waveRenderer'

export function MetricCard({ title, badge, value, compare, detail, series, values, formatValue, hoverLabel, tone = 'normal', colorName, fallbackColor, hueShift = 0, lightness = 0, saturation = 0, fpsMode = 'auto', live, textValue, onClick }: {
  title: string
  /** 标题旁的小标签，用来说这张卡不是 eNest 自己的数，如「整机」 */
  badge?: ReactNode
  /** 大数字，已经格式化好 */
  value: string
  /** 大数字位置放的是名字而不是数字（最重插件卡）：字号小一档，长名字才放得下，悬停时仍用大数字字号 */
  textValue?: boolean
  /** 大数字下面的对比行，如「占整机 19%」。这是让人有大小概念的那一句，比小字醒目 */
  compare: ReactNode
  /** 对比行下面的一行小字，如「共 8 个逻辑核」 */
  detail: ReactNode
  /** 浪高序列，0 到 1 */
  series: ReadonlyArray<number | null>
  /** 和 series 对齐的原始数值，悬停时显示用 */
  values: ReadonlyArray<number | null>
  /** 把一个原始值格式化成文字，悬停时用；和大数字用同一种单位 */
  formatValue: (value: number) => string
  /** 把「往前几个点」说成一句话，如「12 秒前」 */
  hoverLabel: (pointsAgo: number) => string
  /** 用哪种主题色画浪：正常用本卡的色，偏高用警告色，吃满用危险色 */
  tone?: 'normal' | 'warning' | 'danger'
  colorName: string
  fallbackColor: string
  hueShift?: number
  lightness?: number
  saturation?: number
  /** 帧率偏好，原样传给画布 */
  fpsMode?: WaveFpsMode
  /** 是否正在采样，决定右上角状态点的样式 */
  live: boolean
  /** 传了就整张卡可点，如「最重插件」卡点一下跳到列表里那一行 */
  onClick?: () => void
}) {
  const [hover, setHover] = useState<WaveHover | null>(null)
  // 名字比数字长：8 个字以内用 20px，更长的（如「Anything 文件搜索」）再降一档到 18px，最小窗口宽度下也放得下
  const valueClass = textValue && !hover ? `perf-value perf-value-text${value.length > 8 ? ' is-long' : ''}` : 'perf-value'
  const waveColor = tone === 'danger' ? '--danger' : tone === 'warning' ? '--warning' : colorName
  const waveFallback = tone === 'danger' ? '#ff3b30' : tone === 'warning' ? '#ff9f0a' : fallbackColor
  const shift = tone === 'normal' ? hueShift : 0
  const lift = tone === 'normal' ? lightness : 0
  const desaturate = tone === 'normal' ? saturation : 0
  // 悬停处的读数：往前几个点、值是多少。那一点没数据时只显示时间。
  const hoverValue = hover ? values[hover.index] ?? null : null
  const hoverAgo = hover ? (values.length - 1 - hover.index) : 0
  const body = (
    <>
      <header className="perf-card-head">
        <h3>{title}{badge && <span className="perf-card-badge">{badge}</span>}</h3>
        <span className="perf-live perf-card-live" data-live={live} aria-hidden="true" />
      </header>
      <div className="perf-card-body">
        <strong className={valueClass} title={textValue ? value : undefined}>{hover ? (hoverValue === null ? '—' : formatValue(hoverValue)) : value}</strong>
        <div className="perf-compare">{hover ? hoverLabel(hoverAgo) : compare}</div>
        <div className="perf-detail">{detail}</div>
      </div>
      <WaveChart series={series} colorName={waveColor} fallbackColor={waveFallback} hueShift={shift} lightness={lift} saturation={desaturate} fpsMode={fpsMode} onHover={setHover} />
      {hover && <span className="perf-cursor" style={{ left: `${hover.x * 100}%` }} aria-hidden="true" />}
    </>
  )
  const toneAttr = { 'data-tone': tone }
  return onClick
    ? <button type="button" className="perf-card perf-card-button" {...toneAttr} aria-label={title} onClick={onClick}>{body}</button>
    : <section className="perf-card" {...toneAttr} aria-label={title}>{body}</section>
}
