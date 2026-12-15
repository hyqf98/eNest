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

export interface ProcessWindowFrame {
  id: number
  name: string
  x: number
  y: number
  width: number
  height: number
}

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

/** 调用原生窗口枚举 helper；失败按没有窗口数据降级。 */
function runWindowList(args: string[]): Promise<string | null> {
  if (process.platform !== 'darwin') return Promise.resolve(null)
  return new Promise(resolve => {
    execFile(helperPath(), args, {
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: MAX_BUFFER_BYTES,
      encoding: 'utf8'
    }, (error, stdout) => {
      // 枚举失败等同于没有候选：调用方按缺少窗口信息降级，不中断用户操作。
      if (error) { resolve(null); return }
      resolve(stdout)
    })
  })
}

/** 按可执行文件名列出可见窗口的桌面坐标；用于让宿主浮层跟随指定应用窗口。 */
export async function listProcessWindows(processName: string): Promise<ProcessWindowFrame[]> {
  const name = processName.trim().slice(0, 120)
  if (!name) return []
  const stdout = await runWindowList([selfPids(), name])
  if (!stdout) return []
  let parsed: unknown
  try { parsed = JSON.parse(stdout) } catch { return [] }
  if (!Array.isArray(parsed)) return []
  const result: ProcessWindowFrame[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const value = item as Record<string, unknown>
    const x = Number(value.x), y = Number(value.y), width = Number(value.width), height = Number(value.height)
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue
    const name = typeof value.name === 'string' ? value.name.trim().slice(0, 120) : ''
    result.push({ id: Number(value.id) || 0, name, x, y, width, height })
  }
  return result
}

export function listScreenWindows(display: Electron.Display): Promise<ScreenWindowCandidate[]> {
  return runWindowList([selfPids()]).then(stdout => stdout ? parseCandidates(stdout, display) : [])
}

/**
 * 窗口坐标是整块桌面的 DIP，可能为负（屏幕在主屏左侧）。
 * 这里换算成「相对目标屏左上角」的 DIP，并在系统缩放大于 1 时按选区页面的 CSS 像素对齐。
 * 保持系统枚举顺序（从前到后，最上层窗口在前），只裁掉不满足尺寸或不在目标屏的窗口；
 * 选区按此顺序取鼠标位置第一个命中的窗口。截断只丢弃后面的低层窗口，不重排。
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
  return result
}
