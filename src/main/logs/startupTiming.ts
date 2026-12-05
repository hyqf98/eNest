/** 仅记录首次启动的关键阶段，以 Electron 实际就绪为零点；原生可见不代表首帧已绘制。 */
import { performance } from 'node:perf_hooks'
import { logInfo } from './logService'

type StartupPhase =
  | 'app-ready'
  | 'registry-metadata-ready'
  | 'dev-registrations-ready'
  | 'shell-window-created'
  | 'shell-did-finish-load'
  | 'shell-window-shown'
  | 'home-load-start'
  | 'home-did-finish-load'
  | 'home-ready'
  | 'home-route-ack'
  | 'home-visible'

let startedAt: number | undefined
let completed = false
const recorded = new Set<StartupPhase>()

export function markStartupPhase(phase: StartupPhase, detail?: string, now = performance.now()): void {
  if (completed || recorded.has(phase)) return
  if (phase === 'app-ready') startedAt = now
  if (startedAt === undefined) return
  recorded.add(phase)
  logInfo('startup', `${phase} app-ready+${(now - startedAt).toFixed(1)}ms${detail ? ` ${detail}` : ''}`)
  if (phase === 'home-visible') completed = true
}
