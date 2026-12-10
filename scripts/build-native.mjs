/** 汇总各能力包的原生产物；安装包再按目标平台从同一输出目录选择文件。 */
import { mkdir, cp } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { buildClipboardHelper } from '../src/native/clipboard/build.mjs'
import { buildProcessMemoryHelper } from '../src/native/process-memory/build.mjs'
import { buildOpenWithHelper } from '../src/native/open-with/build.mjs'
import { buildAccountStorage } from '../src/native/account-storage/build.mjs'
import { buildWindowListHelper } from '../src/native/window-list/build.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const sourceDir = join(root, 'src/native')
const outputDir = join(root, '.cache/native/bin')
await mkdir(outputDir, { recursive: true })
await buildAccountStorage({ outputDir })
await buildProcessMemoryHelper({ outputDir })
await buildOpenWithHelper({ outputDir })
// 两种 Windows 系统工具均直接交付脚本，跨平台组包时不需要先在 Windows 编译。
await cp(join(sourceDir, 'hotkey-hook/hotkey-hook.ps1'), join(outputDir, 'hotkey-hook.ps1'))
await cp(join(sourceDir, 'icon-extract/icon-extract.ps1'), join(outputDir, 'icon-extract.ps1'))
await buildClipboardHelper({ outputDir })
await buildWindowListHelper({ outputDir })
