/** 扫描 Windows 开始菜单与桌面，按目录优先级收集可启动的快捷方式和程序。 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readdir, stat } from 'node:fs/promises'
import type { ApplicationScanResult, LocalApp } from '@shared/types/quick'

const SKIP_NAME = /^(uninstall|卸载)|卸载$|website|网站|帮助|help|readme|文档|manual|license|documentation/i
const SKIP_DIRECTORY = /^(sdk|docs?|samples?|examples?|demos?)$/i
const APP_SUFFIX = /\.(lnk|exe)$/i
const STAT_BATCH_SIZE = 4

function startMenuRoots(): string[] {
  const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
  const programData = process.env.PROGRAMDATA || 'C:\\ProgramData'
  return [
    join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    join(programData, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
  ]
}

function desktopRoots(): string[] {
  const publicDesktop = process.env.PUBLIC || join('C:\\Users', 'Public')
  return [join(homedir(), 'Desktop'), join(publicDesktop, 'Desktop')]
}

async function scanLnkDir(dir: string, recursive: boolean, depth: number, out: LocalApp[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const descend = recursive && depth < 3
  const candidates = entries.filter(entry => APP_SUFFIX.test(entry.name)
    || (descend && (entry.isDirectory() || entry.isSymbolicLink()) && !SKIP_DIRECTORY.test(entry.name)))
  for (let start = 0; start < candidates.length; start += STAT_BATCH_SIZE) {
    const batch = candidates.slice(start, start + STAT_BATCH_SIZE)
    // 链接仍跟随目标。目录和候选文件都须可访问，失效或无权限的路径单独跳过。
    const metadata = await Promise.all(batch.map(entry => stat(join(dir, entry.name)).catch(() => null)))
    for (const [index, info] of metadata.entries()) {
      if (!info) continue
      const entry = batch[index].name
      if (info.isDirectory()) {
        if (descend) await scanLnkDir(join(dir, entry), true, depth + 1, out)
        continue
      }
      if (!APP_SUFFIX.test(entry)) continue
      const name = entry.replace(APP_SUFFIX, '')
      if (SKIP_NAME.test(name)) continue
      // 保留 .lnk 本身，交给 Windows 使用快捷方式的参数和工作目录启动。
      out.push({ name, path: join(dir, entry) })
    }
  }
}

export async function scanApplications(): Promise<ApplicationScanResult> {
  const roots = [
    ...startMenuRoots().map(root => ({ root, recursive: true })),
    ...desktopRoots().map(root => ({ root, recursive: false }))
  ]
  // 每个根目录各自收集，按请求顺序合并，同名应用的顺序不受磁盘响应先后影响。
  const results = await Promise.all(roots.map(async ({ root, recursive }) => {
    const apps: LocalApp[] = []
    try {
      await scanLnkDir(root, recursive, 0, apps)
    } catch (err) {
      return { apps, error: `${root}: ${(err as Error).message}` }
    }
    return { apps }
  }))
  const errors = results.flatMap(result => result.error ? [result.error] : [])

  const seen = new Set<string>()
  const unique = results.flatMap(result => result.apps).filter((a) => {
    const key = `${a.name}|${a.path}`.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  unique.sort((a, b) => a.name.localeCompare(b.name))
  return { apps: unique, complete: errors.length === 0, errors }
}
