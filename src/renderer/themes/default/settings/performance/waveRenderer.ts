/**
 * 海浪曲线的绘制与补间，不依赖 React。WaveChart 只负责把画布、数据和暂停条件接上。
 * 形状 = 数据包络 × 三层正弦扰动：
 * 1. 数据包络是最近 60 帧的浪高，从旧到新铺满卡宽，右侧是最新一帧。它不横移，新点进来时整条向左推一格。
 * 2. 三层正弦扰动的相位随时间推进，速度各不相同，这是「浪一直在流」的来源；后层更淡、更慢，形成纵深。
 * 3. 新帧到来时每格浪高用 220 毫秒缓动补间到新值，数字和浪高都不跳变。
 * animate 为 false（动画档位低、系统减少动态效果）时只在数据或尺寸变化时画一帧，相位停在当下。
 */
import { parseThemeColor } from '@shared/theme/colors'

export interface WaveLayer {
  /** 相对卡宽的波长，越小波越多 */
  wavelength: number
  /** 波幅，相对浪高可用空间 */
  amplitude: number
  /** 每秒推进的相位，弧度 */
  speed: number
  /** 相位偏移，让三层错开 */
  phase: number
  /** 基线离卡底的距离，相对画布高度；后层高、前层低，浪才分得出前后 */
  baseline: number
  /** 数据满值时浪高，相对画布高度；后层矮、前层高 */
  dataScale: number
  /** 填充不透明度 */
  opacity: number
}

export const WAVE_LAYERS: readonly WaveLayer[] = [
  { wavelength: 0.3, amplitude: 0.05, speed: 1.3, phase: 0, baseline: 0.3, dataScale: 0.48, opacity: 0.12 },
  { wavelength: 0.24, amplitude: 0.065, speed: 2.0, phase: 2.1, baseline: 0.16, dataScale: 0.62, opacity: 0.24 },
  { wavelength: 0.18, amplitude: 0.07, speed: 2.8, phase: 4.2, baseline: 0.04, dataScale: 0.78, opacity: 0.5 },
]

/** 归一后浪高的上限，给波峰插值和正弦扰动留一点余量，不顶到画布上沿 */
const PEAK_FILL = 0.95
/** 归一基准的下限：占比低于 3% 时不再继续放大，免得把零点几的噪声也拉成满屏大浪 */
const MIN_PEAK = 0.03

/** 跟随显示器时，每帧至少要留出这么多毫秒给别的事，避免把刷新间隔吃满 */
const MIN_FRAME_INTERVAL_MS = 4
/** 刷新率探测：取这么多帧间隔的中位数，避免开头几帧的抖动把结果带偏 */
const REFRESH_SAMPLE_FRAMES = 9
/** 连续这么多个帧间隔超过 STALL_FRAME_MS 就认定系统在节流（窗口被挡、失焦、最小化），停掉循环 */
const STALL_FRAME_MS = 120
const STALL_FRAMES = 3
/** 停掉循环后每隔这么久探一次帧率，恢复了就重新流动 */
const PROBE_INTERVAL_MS = 1500
/** 帧率偏好的三档：跟随显示器 / 固定 30 帧 / 静止 */
export type WaveFpsMode = 'auto' | '30' | 'static'
/**
 * 画布比卡片右侧多出的宽度，和 performance.css 里 .perf-wave 的 right: -58px / width: calc(100% + 58px) 必须一致。
 * 多出的部分只画浪的延续，被卡片裁掉，用来藏住右边缘「曲线直落到底」的拐角。
 */
export const WAVE_OVERSHOOT_PX = 58
const OVERSHOOT = WAVE_OVERSHOOT_PX
const MAX_COLUMNS = 160
/** 新浪高到位的时长 */
export const WAVE_TWEEN_MS = 220
const EASE_OUT = cubicBezier(0.23, 1, 0.32, 1)

function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  // 三次贝塞尔缓动：按 x 反解参数 u，再代入 y。输入是 0 到 1 的进度，输出是缓动后的进度。
  const sample = (a: number, b: number, t: number): number => ((1 - 3 * b + 3 * a) * t + 3 * (b - 2 * a)) * t * t + a
  return t => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    let lo = 0
    let hi = 1
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2
      const x = sample(x1, x2, mid)
      if (x < t) lo = mid
      else hi = mid
    }
    return sample(y1, y2, (lo + hi) / 2)
  }
}

interface Target { value: number | null; from: number | null }

export interface WaveRendererOptions {
  /** 主题色变化时重新取色 */
  color: () => [number, number, number, number]
  /** 整条曲线没有任何有效点时是否画一条贴底的细线，表示「在采但还没数据」 */
  empty?: boolean
}

export class WaveRenderer {
  private readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D | null
  private readonly options: WaveRendererOptions
  private targets: Target[] = []
  private transitionStart = 0
  /** 三层浪共用一条数据曲线。补间结束后只推进波纹和缩放，直到数据或画布宽度改变。 */
  private envelopeReady = false
  private hasData = false
  private readonly heights = new Float64Array(MAX_COLUMNS + 1)
  private readonly fades = new Float64Array(MAX_COLUMNS + 1)
  private readonly crest = new Float64Array(MAX_COLUMNS + 1)
  private cachedColor: [number, number, number, number] = [0, 122, 255, 1]
  /** 浪高放大倍数：按当前窗口里的最大值归一，让浪占满画布。占比通常只有百分之几到几十，按原值画只占底部一条 */
  private gain = 1
  private targetGain = 1
  private gainReady = false
  private phase = 0
  private disposed = false
  private width = 0
  private height = 0
  private dirty = true
  private running = false

  constructor(canvas: HTMLCanvasElement, options: WaveRendererOptions) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.options = options
  }

  /** 换一帧数据：长度可以和上一帧不同（刚订阅时历史不足），按位置对齐后逐格补间 */
  setSeries(series: ReadonlyArray<number | null>): void {
    const now = performance.now()
    const current = this.currentValues(this.progress(now))
    this.targets = series.map((value, index) => ({ value, from: current[index] ?? null }))
    this.transitionStart = now
    this.envelopeReady = false
    // 浪高按当前窗口的最大值归一：曲线占满画布，上方不再空一大块。
    // 大数字和悬停读数仍是原始占比，只有浪的纵向比例被放大。
    let peak = 0
    for (const target of this.targets) if (target.value !== null && target.value > peak) peak = target.value
    this.targetGain = peak > 0 ? PEAK_FILL / Math.max(MIN_PEAK, peak) : 1
    // 第一次拿到数据直接到位，不从 1 倍慢慢放大
    if (!this.gainReady) { this.gain = this.targetGain; this.gainReady = true }
    this.dirty = true
    this.requestDraw()
  }

  /** 只有主题变化需要读样式，替换数据时不用让浏览器重新计算样式。 */
  refreshColor(): void {
    this.cachedColor = this.options.color()
    this.dirty = true
    this.requestDraw()
  }

  /** 画布尺寸变化 */
  resize(width: number, height: number, ratio: number): void {
    if (width <= 0 || height <= 0) return
    if (this.width !== width) this.envelopeReady = false
    this.width = width
    this.height = height
    const pixels = Math.max(1, Math.floor(width * ratio))
    const pixelsHigh = Math.max(1, Math.floor(height * ratio))
    if (this.canvas.width !== pixels || this.canvas.height !== pixelsHigh) {
      this.canvas.width = pixels
      this.canvas.height = pixelsHigh
    }
    this.dirty = true
    this.requestDraw()
  }

  /** 是否持续流动。false 时只在数据或尺寸变化时重绘一帧。 */
  setAnimate(animate: boolean): void {
    this.running = animate
    this.dirty = true
    if (animate) waveScheduler.add(this)
    else waveScheduler.remove(this)
    this.requestDraw()
  }

  dispose(): void {
    this.disposed = true
    this.running = false
    waveScheduler.remove(this)
  }

  private progress(now: number): number {
    return this.envelopeReady ? 1 : EASE_OUT((now - this.transitionStart) / WAVE_TWEEN_MS)
  }

  private currentValues(t: number): Array<number | null> {
    // 补间进行中返回中间值；没有起点（新出现的一格）直接跳到目标，不从 0 画起
    return this.targets.map(target => {
      if (target.from === null || target.value === null) return target.value
      return t === 1 ? target.value : target.from + (target.value - target.from) * t
    })
  }

  private requestDraw(): void {
    if (this.disposed || !this.width) return
    // 想流动且调度器在跑：交给调度器，下一帧一起画。
    // 想流动但调度器因系统节流停了：自己画一帧静止画面，不然数字变了浪不动。
    if (this.running && waveScheduler.isRunning()) { waveScheduler.wake(); return }
    // 静止模式只有这一次绘制机会，直接使用最新值。
    if (this.dirty) { this.dirty = false; this.draw(1) }
  }

  /** 由共享调度器每帧调用：推进相位并重绘 */
  advance(dt: number, now: number): void {
    if (this.disposed || !this.running) return
    this.phase += dt
    // 窗口最大值是慢慢变的（旧点滑出、新点进来），放大倍数跟着缓一下，浪不会突然跳高跳低
    this.gain += (this.targetGain - this.gain) * (1 - Math.exp(-dt / 0.25))
    this.draw(this.progress(now))
  }

  private updateEnvelope(progress: number, columns: number, visibleWidth: number): void {
    const values = this.currentValues(progress)
    // 历史不足时数据只占右侧已有的宽度，左边留白；序列填满后自然铺满卡宽。
    // 不把 null 当 0 画，否则「有数据」和「没数据」的交界处会出现一道竖直台阶。
    const firstIndex = values.findIndex(value => value !== null)
    const hasData = firstIndex >= 0
    const points = values.length
    // 数据序列只铺满卡片的可见宽度；画布右侧多出来的 OVERSHOOT 是浪的自然延续，被卡片裁掉，用来藏住右边缘的拐角。
    const step = points > 1 ? visibleWidth / (points - 1) : visibleWidth
    const dataLeft = hasData ? firstIndex * step : 0
    const sample = (index: number): number => {
      const value = values[index]
      return value === null || value === undefined ? 0 : value
    }
    // Catmull-Rom 插值成平滑曲线，避免折线感
    const envelope = (x: number): number => {
      const position = x / step
      const index = Math.min(points - 1, Math.max(0, Math.floor(position)))
      const t = Math.min(1, Math.max(0, position - index))
      const p0 = sample(index - 1), p1 = sample(index), p2 = sample(index + 1), p3 = sample(index + 2)
      const m1 = (p2 - p0) / 2
      const m2 = (p3 - p1) / 2
      const t2 = t * t
      const t3 = t2 * t
      return (2 * t3 - 3 * t2 + 1) * p1 + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2 + (t3 - t2) * m2
    }
    for (let column = 0; column <= columns; column++) {
      const x = (column / columns) * this.width
      this.heights[column] = hasData ? envelope(Math.min(x, visibleWidth)) : 0
      this.fades[column] = hasData ? Math.min(1, Math.max(0, (x - dataLeft) / (step * 2))) : 0
    }
    this.hasData = hasData
    this.envelopeReady = progress === 1
  }

  private draw(progress: number): void {
    const ctx = this.ctx
    if (!ctx || !this.width || !this.height) return
    const ratio = this.canvas.width / this.width
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, this.width, this.height)
    const visibleWidth = Math.max(1, this.width - OVERSHOOT)
    const columns = Math.min(MAX_COLUMNS, Math.max(48, Math.floor(this.width / 3)))
    if (!this.envelopeReady) this.updateEnvelope(progress, columns, visibleWidth)
    const [r, g, b] = this.cachedColor
    // 静止模式不进调度循环，增益没有缓动的机会，直接用目标值
    const gain = this.running ? this.gain : this.targetGain
    // 前层浪的波峰纵坐标，画完填充后用来描亮边
    let crestLength = 0
    for (let layerIndex = WAVE_LAYERS.length - 1; layerIndex >= 0; layerIndex--) {
      const layer = WAVE_LAYERS[layerIndex]
      const travel = layer.baseline * this.height
      // 每层数据的缩放不同：后层矮、前层高，加上基线偏移才有纵深
      const room = layer.dataScale * this.height
      const amplitude = layer.amplitude * this.height
      const k = (Math.PI * 2) / (layer.wavelength * this.width)
      ctx.beginPath()
      ctx.moveTo(0, this.height)
      for (let column = 0; column <= columns; column++) {
        const x = (column / columns) * this.width
        // 过了可见宽度之后数据保持最后一个点的值，只让正弦扰动继续，浪在卡片边缘之外自然起伏
        const data = Math.min(1, this.heights[column] * gain)
        // 数据左边界处在两个点宽度内淡入，不出现竖直切面
        const fade = this.fades[column]
        const ripple = Math.sin(x * k + this.phase * layer.speed + layer.phase) * amplitude
        const y = this.height - travel - data * room * fade + ripple * (0.35 + data * 0.65)
        ctx.lineTo(x, y)
        if (layerIndex === 0 && x <= visibleWidth) this.crest[crestLength++] = y
      }
      ctx.lineTo(this.width, this.height)
      ctx.closePath()
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${layer.opacity})`
      ctx.fill()
    }
    // 前层浪的波峰描一道亮边：海浪有「水面」的感觉主要靠这条线。
    // x 坐标和上面曲线用同一个映射，不按 crest 的点数反推，否则亮边会被横向拉伸。
    if (this.hasData && crestLength) {
      ctx.beginPath()
      ctx.moveTo(0, this.crest[0])
      for (let column = 1; column < crestLength; column++) ctx.lineTo((column / columns) * this.width, this.crest[column])
      ctx.strokeStyle = `rgba(${Math.min(255, r + 90)}, ${Math.min(255, g + 90)}, ${Math.min(255, b + 90)}, 0.75)`
      ctx.lineWidth = 1.2
      ctx.stroke()
    }
  }
}

/** 从根元素读一组主题色，返回 rgba。主题切换后重新调用即可拿到新值。 */
export function readThemeColor(name: string, fallback: string): () => [number, number, number, number] {
  return () => parseThemeColor(getComputedStyle(document.documentElement).getPropertyValue(name).trim()) ?? parseThemeColor(fallback) ?? [0, 122, 255, 1]
}

/**
 * 从主题色派生出另一个色相：把 rgb 转成 hsl，旋转色相，再转回去。
 * 偏移为 0 时原样返回，不动主题色本身。
 * 四张卡都用同一个强调色太单调，但也不能写死四组色值，否则换主题就不搭了。
 * 所以需要区分的卡从 --accent 派生一个色相偏移，换主题时一起跟着变。
 * 不把四个色相均匀撒开：从蓝强行转出黄绿和紫是彩虹，不是配色。偏移控制在邻近区间，让它读起来仍是「一家人」。
 */
export function shiftHue([r, g, b, a]: [number, number, number, number], degrees: number): [number, number, number, number] {
  if (degrees === 0) return [r, g, b, a]
  const rn = r / 255, gn = g / 255, bn = b / 255
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return [r, g, b, a]
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = max === rn ? ((gn - bn) / d + (gn < bn ? 6 : 0)) : max === gn ? ((bn - rn) / d + 2) : ((rn - gn) / d + 4)
  h = ((h * 60 + degrees) % 360 + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [rr, gg, bb] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [Math.round((rr + m) * 255), Math.round((gg + m) * 255), Math.round((bb + m) * 255), a]
}

/**
 * 在保持色相的前提下调亮度和饱和度，用来从同一个主题色做出深、中、浅三档。
 * lightness 和 saturation 是要加到原值上的增量，结果钳在 0 到 1。
 */
export function tint([r, g, b, a]: [number, number, number, number], lightness: number, saturation: number): [number, number, number, number] {
  if (lightness === 0 && saturation === 0) return [r, g, b, a]
  const rn = r / 255, gn = g / 255, bn = b / 255
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn)
  let l = (max + min) / 2
  const d = max - min
  if (d === 0) return [r, g, b, a]
  let s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = max === rn ? ((gn - bn) / d + (gn < bn ? 6 : 0)) : max === gn ? ((bn - rn) / d + 2) : ((rn - gn) / d + 4)
  h = (h * 60 + 360) % 360
  s = Math.max(0, Math.min(1, s + saturation))
  l = Math.max(0, Math.min(1, l + lightness))
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [rr, gg, bb] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [Math.round((rr + m) * 255), Math.round((gg + m) * 255), Math.round((bb + m) * 255), a]
}


/**
 * 全页共享的海浪调度器：所有流动中的渲染器挂在同一个 requestAnimationFrame 循环上，
 * 不再每张卡各跑一个。三个关键行为：
 * 1. 帧率可配。auto 跟随显示器刷新率：rAF 本身就按刷新率回调，所以只要不主动限帧，每秒就是刷新率的帧数。
 *    固定 30 帧时按间隔跳帧，省电。静止时不进这个循环。
 * 2. 相位按真实经过的时间推进。偶尔掉一帧也按实际时间补上，浪的速度不会忽快忽慢。
 * 3. 窗口被挡、失焦或最小化时，系统会把 rAF 节流到每秒几次甚至完全挂起。这时浪不是静止，而是一顿一顿地爬，
 *    比不动还难看。所以连续几帧间隔过长就停掉循环，让渲染器退回「只在数据更新时画一帧」的静止态；
 *    之后低频探一次，帧率恢复就重新流动。
 */
class WaveScheduler {
  private renderers = new Set<WaveRenderer>()
  private raf = 0
  private last = 0
  private stalls = 0
  private probe: ReturnType<typeof setTimeout> | undefined
  private mode: WaveFpsMode = 'auto'

  /** 切换帧率模式。离开 static 时把各渲染器重新唤醒，进入 static 时停掉循环 */
  setMode(mode: WaveFpsMode): void {
    if (this.mode === mode) return
    this.mode = mode
    if (mode === 'static') { this.stop(); return }
    for (const renderer of this.renderers) renderer.setAnimate(true)
    this.wake()
  }

  /** 当前模式下的最小帧间隔。auto 时只留一点点余量，不主动限帧；固定 30 时按 33 毫秒跳帧 */
  private frameInterval(): number {
    return this.mode === '30' ? 1000 / 30 : MIN_FRAME_INTERVAL_MS
  }

  add(renderer: WaveRenderer): void { this.renderers.add(renderer); this.wake() }
  remove(renderer: WaveRenderer): void { this.renderers.delete(renderer); if (this.renderers.size === 0) this.stop() }
  /**
   * 调度器此刻是否真的在出帧。不能只看 raf 句柄：系统把 rAF 挂起时，回调永远不来，句柄也永远不会归零，
   * 只看句柄会一直以为「在跑」，数据更新就全被交给一个不会再动的循环，数字变了浪不动。
   * 所以再加一条：上一次出帧距今超过 STALL_FRAME_MS 就不算在跑。
   */
  isRunning(): boolean { return this.raf !== 0 && performance.now() - this.last < STALL_FRAME_MS }

  wake(): void {
    if (this.raf || this.renderers.size === 0 || this.probe || this.mode === 'static') return
    this.stalls = 0
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.tick)
  }

  private stop(): void {
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    if (this.probe) clearTimeout(this.probe)
    this.probe = undefined
  }

  private tick = (now: number): void => {
    this.raf = 0
    if (this.renderers.size === 0 || this.mode === 'static') return
    const gap = now - this.last
    // 固定 30 帧时没到间隔就等下一帧，不计入卡顿统计；跟随显示器时不走这条
    if (gap < this.frameInterval()) { this.raf = requestAnimationFrame(this.tick); return }
    this.last = now
    this.stalls = gap > STALL_FRAME_MS ? this.stalls + 1 : 0
    if (this.stalls >= STALL_FRAMES) { this.suspend(); return }
    // 相位按真实经过的时间推进；偶尔掉一帧也按实际时间补上，浪的速度不会忽快忽慢
    const dt = Math.min(0.5, gap / 1000)
    for (const renderer of this.renderers) renderer.advance(dt, now)
    this.raf = requestAnimationFrame(this.tick)
  }

  /** 停掉循环并进入探测：每个渲染器立刻画一帧静止画面，然后低频探帧率 */
  private suspend(): void {
    this.stop()
    const now = performance.now()
    for (const renderer of this.renderers) renderer.advance(0, now)
    this.probe = setTimeout(() => {
      this.probe = undefined
      this.wake()
    }, PROBE_INTERVAL_MS)
  }
}
export const waveScheduler = new WaveScheduler()

/**
 * 跟随窗口所在那块屏的实际刷新率。
 * 网页里没有「列举所有显示器刷新率」的接口，Electron 的显示器对象上也没有这个字段；window.screen 只描述
 * 窗口当前所在的那块屏，换屏时它的值会变并触发 change 事件。所以多屏时的规则是：
 * 窗口在哪块屏上就按哪块屏跑，窗口拖过去时自动重测。见过的每块屏各记一个刷新率，窗口回到它上面时直接复用。
 * 这比读标称值准：标称 120Hz 的屏可能被系统设成了 60Hz。
 */
export interface RefreshRateReading {
  /** 窗口当前所在屏的刷新率；测不出来（窗口被挡、后台）时为 null */
  current: number | null
  /** 这次运行里见过的所有屏里最高的刷新率；只见过一块屏时就等于 current */
  highest: number | null
  /** 见过几块屏 */
  displayCount: number
}

/**
 * Screen 的 availLeft / availTop / isExtended / addEventListener 在运行时存在（Chromium 实现），
 * 但项目的 lib.dom.d.ts 里没有声明，所以用这个局部形状访问；每一处都先判断再读，换到别的环境也不会抛错。
 */
interface ScreenWithPosition {
  availLeft?: number
  availTop?: number
  width: number
  height: number
  isExtended?: boolean
  addEventListener?: (type: 'change', listener: () => void) => void
  removeEventListener?: (type: 'change', listener: () => void) => void
}

export function followRefreshRate(onChange: (reading: RefreshRateReading) => void): () => void {
  let disposed = false
  let raf = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let measuring = false
  let lastDisplayKey = ''
  /** 两次换屏事件之间至少隔这么久再重测，避免拖动窗口时连续触发 */
  const REMEASURE_DEBOUNCE_MS = 400
  /** 见过的每块屏各自的刷新率，键是屏的标识 */
  const seen = new Map<string, number | null>()
  let currentKey = ''

  const screenOf = (): ScreenWithPosition => window.screen as unknown as ScreenWithPosition
  /** 窗口当前所在屏的标识：屏的可用区左上角加尺寸。两块同型号同分辨率的屏并排时此键相同，但刷新率也一样，不影响结果 */
  const displayKey = (): string => {
    const s = screenOf()
    return `${s.availLeft ?? 0},${s.availTop ?? 0},${s.width}x${s.height}`
  }
  const highest = (): number | null => {
    let value: number | null = null
    for (const hz of seen.values()) if (hz !== null && (value === null || hz > value)) value = hz
    return value
  }
  const report = (): void => onChange({ current: seen.get(currentKey) ?? null, highest: highest(), displayCount: seen.size })

  const measure = (): void => {
    if (disposed || measuring || document.hidden) return
    measuring = true
    const key = currentKey
    const gaps: number[] = []
    let last = 0
    const tick = (now: number): void => {
      if (disposed) return
      if (last) gaps.push(now - last)
      last = now
      if (gaps.length < REFRESH_SAMPLE_FRAMES) { raf = requestAnimationFrame(tick); return }
      raf = 0
      measuring = false
      const sorted = [...gaps].sort((a, b) => a - b)
      const median = sorted[Math.floor(sorted.length / 2)]
      // 长时间不回调（窗口被挡、后台）时间隔很大，那不是刷新率，这一块先记成「没测到」，回到前台再测
      seen.set(key, median > 250 ? null : Math.round(1000 / Math.max(1, median)))
      report()
    }
    raf = requestAnimationFrame(tick)
  }

  const schedule = (): void => {
    const key = displayKey()
    if (key === lastDisplayKey) return
    lastDisplayKey = key
    currentKey = key
    if (raf) cancelAnimationFrame(raf)
    raf = 0
    measuring = false
    // 这块屏之前测过就直接用，不用再等十几帧
    if (seen.has(key)) { report(); return }
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(measure, REMEASURE_DEBOUNCE_MS)
  }
  const onVisible = (): void => {
    if (!document.hidden) { lastDisplayKey = ''; schedule(); if (!measuring && !seen.has(currentKey)) measure() }
    else if (raf) { cancelAnimationFrame(raf); raf = 0; measuring = false }
  }

  const screen = screenOf()
  currentKey = lastDisplayKey = displayKey()
  measure()
  // 窗口移动、换屏、全屏切换、从睡眠唤醒都可能让窗口落到另一块屏上；screen 的 change 事件是跨屏时最准的信号
  window.addEventListener('resize', schedule)
  window.addEventListener('move', schedule)
  window.addEventListener('orientationchange', schedule)
  screen.addEventListener?.('change', schedule)
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    disposed = true
    if (raf) cancelAnimationFrame(raf)
    if (timer !== undefined) clearTimeout(timer)
    window.removeEventListener('resize', schedule)
    window.removeEventListener('move', schedule)
    window.removeEventListener('orientationchange', schedule)
    screen.removeEventListener?.('change', schedule)
    document.removeEventListener('visibilitychange', onVisible)
  }
}
