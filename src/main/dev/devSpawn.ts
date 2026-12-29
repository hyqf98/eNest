/**
 * devSpawn — 开发命令的候选命令生成（dev server 拉起与 prod 构建共用）。
 * 命令全部来自 devCommandResolver 的解析结果；本模块只把 DevCommandSpec 翻译成平台相关的候选命令。
 * 进程的启动、输出转发与终止不依赖开发语义，归 process/ownedSpawn；这里重新导出是为了让
 * 现有调用方继续从一处取齐。
 */
import type { DevCommandSpec, DevPackageManager } from '@shared/types/plugin/development'
import type { SpawnCandidate } from '@main/process/ownedSpawn'

export { killTree, pipeOutput, spawnCommand, type SpawnCandidate } from '@main/process/ownedSpawn'

/** script 型端口漂移参数模板渲染；raw 型命令中的 {port} 由调用方替换。 */
export function formatPortArgs(template: string[] | undefined, port: number, manager: DevPackageManager = 'npm'): string[] {
  const defaults = manager === 'npm' ? ['--', '--port={port}'] : ['--port={port}']
  return (template ?? defaults).map(arg => arg.replaceAll('{port}', String(port)))
}

/**
 * 按平台生成候选命令：
 * - script 型 `<manager> run <script>`：Windows 用 `<manager>.cmd`；posix ENOENT 回退 login shell（GUI 启动 PATH 不含 node）
 * - raw 型：整行命令交给系统 shell 执行
 */
export function buildSpawnCandidates(spec: DevCommandSpec, extraArgs: string[]): SpawnCandidate[] {
  const isWin = process.platform === 'win32'
  if (spec.kind === 'raw') {
    return [{ command: [spec.command, ...extraArgs].join(' ').trim(), args: [], useShell: true }]
  }
  const manager = spec.manager ?? 'npm'
  const args = ['run', spec.command, ...extraArgs]
  return isWin
    ? [{ command: `${manager}.cmd`, args, useShell: true }]
    : [
        { command: manager, args },
        { command: process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash', args: ['-lc', `${manager} ${args.join(' ')}`] },
      ]
}
