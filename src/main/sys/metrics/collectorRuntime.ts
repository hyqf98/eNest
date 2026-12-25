/**
 * 三个平台专用采集器共用的子进程执行：不抛错，失败、超时、非零退出都体现在返回值里。
 * 采集命令一律带超时，单条命令卡住时在几百毫秒内放弃，不会拖住整帧。
 * macOS 与 Windows 的系统命令走绝对路径或受限参数，不依赖 PATH 上的同名程序。
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'

export interface RunResult {
  ok: boolean
  stdout: string
  /** 进程退出码；被超时杀掉时为 null */
  code: number | null
  timedOut: boolean
  elapsedMs: number
}

export function run(file: string, args: readonly string[], timeoutMs = 2_000): Promise<RunResult> {
  const started = Date.now()
  return new Promise(resolve => {
    execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', windowsHide: true }, (error, stdout) => {
      const timedOut = Boolean(error && 'killed' in error && error.killed)
      resolve({
        ok: !error,
        stdout: String(stdout ?? ''),
        code: error ? (typeof error.code === 'number' ? error.code : null) : 0,
        timedOut,
        elapsedMs: Date.now() - started,
      })
    })
  })
}

/** 从文本里取第一个数字；取不到或不是有限数时返回 null */
export function matchNumber(pattern: RegExp, text: string): number | null {
  const matched = pattern.exec(text)?.[1]
  if (matched === undefined) return null
  const value = Number(matched)
  return Number.isFinite(value) ? value : null
}

/** 读取系统文件（/proc 这类），失败或超过上限时返回 null */
export async function readTextFile(path: string, maxBytes = 1024 * 1024): Promise<string | null> {
  try {
    const text = await readFile(path, 'utf8')
    return text.length > maxBytes ? null : text
  } catch { return null }
}
