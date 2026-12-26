// 性能页统一按整机容量显示处理器占用。保留小占用的有效数字，避免把尚未采到的值当成零。
const KB = 1024
const MB = KB * 1024
const GB = MB * 1024
const TB = GB * 1024

export const format = {
  /** 字节数：按量级选单位。进位阈值取 0.95，避免 1000 KB 这种差一点才进位的读数，直接显示 0.98 MB */
  bytes(bytes: number | null | undefined, locale: string): string {
    if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '—'
    if (bytes >= TB * 0.95) return `${(bytes / TB).toLocaleString(locale, { maximumFractionDigits: 2 })} TB`
    if (bytes >= GB * 0.95) return `${(bytes / GB).toLocaleString(locale, { maximumFractionDigits: 2 })} GB`
    if (bytes >= MB * 0.95) return `${(bytes / MB).toLocaleString(locale, { maximumFractionDigits: bytes >= 100 * MB ? 0 : 2 })} MB`
    if (bytes >= KB * 0.95) return `${(bytes / KB).toLocaleString(locale, { maximumFractionDigits: bytes >= 100 * KB ? 0 : 1 })} KB`
    return `${Math.round(bytes).toLocaleString(locale)} B`
  },
  /** 每秒速率：字节格式后面加 /s */
  rate(bytesPerSecond: number | null | undefined, locale: string): string {
    if (bytesPerSecond === null || bytesPerSecond === undefined || !Number.isFinite(bytesPerSecond) || bytesPerSecond < 0) return '—'
    return `${format.bytes(bytesPerSecond, locale)}/s`
  },
  /** 0 到 1 的比例，最多保留一位小数。 */
  percent(ratio: number | null | undefined): string {
    if (ratio == null || !Number.isFinite(ratio) || ratio < 0) return '—'
    if (ratio > 0 && ratio < 0.001) return '<0.1%'
    return `${Math.round(Math.min(1, ratio) * 1000) / 10}%`
  },
  /** 单核满载为 100%，换成等效占用的逻辑核心数。 */
  cores(percent: number | null | undefined, locale: string): string {
    if (percent == null || !Number.isFinite(percent) || percent < 0) return '—'
    if (percent > 0 && percent < 1) return '<0.01'
    return (percent / 100).toLocaleString(locale, { maximumFractionDigits: 2 })
  },
  byteChange(current: number | null, previous: number | null, locale: string): string {
    if (current === null || previous === null) return '—'
    const delta = current - previous
    const sign = delta > 0 ? '+' : delta < 0 ? '−' : ''
    return sign + format.bytes(Math.abs(delta), locale)
  },
  /** 时刻，只到秒 */
  time(at: number | null | undefined, locale: string): string {
    return at === null || at === undefined ? '—' : new Date(at).toLocaleTimeString(locale, { hour12: false })
  },
}
