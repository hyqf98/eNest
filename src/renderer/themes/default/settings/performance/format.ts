// 性能页的数字格式化：字节自适应单位、速率带「/s」、百分比取整。纯函数，不依赖 React 和宿主。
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
  /** 0 到 1 的比例 → 百分比整数 */
  percent(ratio: number | null | undefined): string {
    if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—'
    return `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`
  },
  /** 单核口径的百分比，可以超过 100；小于 0.05 显示 0.0 而不是一堆零 */
  oneCore(percent: number | null | undefined, locale: string): string {
    if (percent === null || percent === undefined || !Number.isFinite(percent)) return '—'
    return `${percent.toLocaleString(locale, { maximumFractionDigits: 1 })}%`
  },
  /** 时刻，只到秒 */
  time(at: number | null | undefined, locale: string): string {
    return at === null || at === undefined ? '—' : new Date(at).toLocaleTimeString(locale, { hour12: false })
  },
}
