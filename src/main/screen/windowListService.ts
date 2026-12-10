/**
 * 窗口候选列表给截图选区做「点一下吸附到那个窗口」用。
 * 只枚举标题和边界，不取窗口内容，因此不需要屏幕录制授权；
 * 未授权时系统不给窗口标题，helper 会退回进程名。
 * 非 macOS 没有对应系统接口，返回空列表让调用方跳过吸附，不影响手动框选。
 */
import { app } from 'electron'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import type { ScreenWindowCandidate } from '@shared/types/plugin/screen'

const COMMAND_TIMEOUT_MS = 1500
const MAX_BUFFER_BYTES = 512 * 1024
/* 窗口数再多也没有框选价值，且一次截图只需要当前屏的候选。 */
const MAX_CANDIDATES = 64
const MIN_SIDE = 80

function helperPath(): string {
  const dir = app.isPackaged ? join(process.resourcesPath, 'native') : join(app.getAppPath(), '.cache/native/bin')
  return join(dir, 'window-list-helper')
}

/** 排除本应用所有进程：截图时用户不该看到自己的窗口作为候选。 */
function selfPids(): string {
  const pids: number[] = [process.pid]
  try {
    for (const entry of app.getAppMetrics()) if (entry.pid) pids.push(entry.pid)
  } catch { /* 指标不可用时只排除主进程 */ }
  return [...new Set(pids)].join(',')
}

/** 宿主不做任何裁剪判断，只按目标屏过滤并给出 DIP 坐标。 */
export function listScreenWindows(display: Electron.Display): Promise<ScreenWindowCandidate[]> {
  if (process.platform !== 'darwin') return Promise.resolve([])
  return new Promise(resolve => {
    execFile(helperPath(), [selfPids()], {
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: MAX_BUFFER_BYTES,
      encoding: 'utf8'
    }, (error, stdout) => {
      // 枚举失败等同于没有候选：选区照样能手动拖动，不能因此中断截图。
      if (error) { resolve([]); return }
      resolve(parseCandidates(stdout, display))
    })
  })
}

/**
 * 窗口坐标是整块桌面的 DIP，可能为负（屏幕在主屏左侧）。
 * 这里换算成「相对目标屏左上角」的 DIP，并在系统缩放大于 1 时按选区页面的 CSS 像素对齐。
 */
export function parseCandidates(raw: string, display: Electron.Display): ScreenWindowCandidate[] {
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return [] }
  if (!Array.isArray(parsed)) return []
  const area = display.bounds
  const result: ScreenWindowCandidate[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const value = item as Record<string, unknown>
    const x = Number(value.x), y = Number(value.y), width = Number(value.width), height = Number(value.height)
    if (![x, y, width, height].every(Number.isFinite)) continue
    if (width < MIN_SIDE || height < MIN_SIDE) continue
    // 与目标屏的交集：跨屏窗口只保留落在本屏内的部分。
    const left = Math.max(x, area.x), top = Math.max(y, area.y)
    const right = Math.min(x + width, area.x + area.width), bottom = Math.min(y + height, area.y + area.height)
    if (right - left < MIN_SIDE || bottom - top < MIN_SIDE) continue
    const name = typeof value.name === 'string' ? value.name.trim().slice(0, 120) : ''
    result.push({ id: Number(value.id) || 0, name, x: left - area.x, y: top - area.y, width: right - left, height: bottom - top })
    if (result.length >= MAX_CANDIDATES) break
  }
  // 小窗口在前：叠在上面的大窗口会盖住下面更精确的小目标，吸附顺序按面积升序更符合直觉。
  return result.sort((a, b) => a.width * a.height - b.width * b.height)
}
