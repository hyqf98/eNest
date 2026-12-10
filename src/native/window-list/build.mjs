import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

/** 窗口枚举只有 macOS 存在对应系统接口；其它平台不构建，调用方按「无候选」处理。 */
export async function buildWindowListHelper({ outputDir }) {
  if (process.platform !== 'darwin') return
  const source = fileURLToPath(new URL('./mac.c', import.meta.url))
  const output = join(outputDir, 'window-list-helper')
  const [sourceStat, outputStat] = await Promise.all([stat(source), stat(output).catch(() => null)])
  if (!outputStat || sourceStat.mtimeMs > outputStat.mtimeMs) {
    execFileSync('xcrun', [
      'clang', '-arch', 'arm64', '-arch', 'x86_64', '-O2', source,
      '-framework', 'ApplicationServices', '-o', output
    ], { stdio: 'inherit' })
  }
}
