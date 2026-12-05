/** 剪贴板桥：Windows 分发脚本，macOS 编译双架构可执行文件，Linux 连同共享库一起打包。 */
import { execFileSync } from 'node:child_process'
import { cp, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildLinuxHelper } from './linux-build.mjs'

export async function buildClipboardHelper({ outputDir }) {
  await cp(new URL('./windows.ps1', import.meta.url), join(outputDir, 'clipboard-helper.ps1'))
  if (process.platform === 'linux') {
    await buildLinuxHelper({ source: fileURLToPath(new URL('./linux.c', import.meta.url)), outputDir })
  } else if (process.platform === 'darwin') {
    const source = fileURLToPath(new URL('./mac.m', import.meta.url))
    const output = join(outputDir, 'clipboard-helper')
    const [sourceStat, outputStat] = await Promise.all([stat(source), stat(output).catch(() => null)])
    if (!outputStat || sourceStat.mtimeMs > outputStat.mtimeMs) {
      execFileSync('xcrun', ['clang', '-arch', 'arm64', '-arch', 'x86_64', '-O2', '-fobjc-arc', '-framework', 'Cocoa', '-framework', 'ApplicationServices', source, '-o', output], { stdio: 'inherit' })
    }
  }
}
