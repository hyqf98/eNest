/** 作为启动首项初始化开发或验证使用的隔离数据目录，防止误用安装版用户数据。 */
import { app } from 'electron'
import { accessSync, constants, lstatSync, mkdirSync, readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import { APP_NAME, DATA_DIR_NAME, DATA_SUBDIR, PLUGINS_DIR, PROJECT_DATA_DIR_NAME, THEMES_DIR } from '@shared/shell/application'
import { fixStartupDataRoot, getFixedDataRoot } from './dataProfile'
import { resolveLocalUserPath } from './userPath'

function writableDirectory(path: string): void {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (info && !info.isDirectory()) throw new Error(`隔离目录不能是文件或符号链接：${path}`)
  if (!info) mkdirSync(path, { recursive: true, mode: 0o700 })
  accessSync(path, constants.R_OK | constants.W_OK | constants.X_OK)
}

function projectDataRoot(): string {
  const project = app.getAppPath()
  if (!isAbsolute(project)) throw new Error('Electron 未提供绝对项目路径')
  const fromHome = relative(homedir(), realpathSync(project))
  if (!fromHome || fromHome.split(sep)[0].toLowerCase() === DATA_DIR_NAME.toLowerCase()) {
    throw new Error('项目位置与安装版默认数据目录冲突，请从独立的项目目录启动')
  }
  return join(project, PROJECT_DATA_DIR_NAME)
}

const chromiumControlLinks = new Set(['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'RunningChromeVersion'])

function checkProjectLinks(root: string, chromium: string): void {
  const boundary = realpathSync(root)
  const directories = [root]
  while (directories.length) {
    const directory = directories.pop()!
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) directories.push(join(directory, entry.name))
      else if (entry.isSymbolicLink() && !(directory === chromium && chromiumControlLinks.has(entry.name))) {
        const path = join(directory, entry.name)
        const target = relative(boundary, realpathSync(path))
        if (target === '..' || target.startsWith(`..${sep}`) || isAbsolute(target)) {
          throw new Error(`隔离数据中的链接指向目录之外：${path}`)
        }
      }
    }
  }
}

function initializeProfile(): void {
  const explicitRoot = getFixedDataRoot()
  const userDataOverride = process.env.ENEST_TEST_USER_DATA
  if (app.isPackaged && !explicitRoot && !userDataOverride) {
    const existingUserData = app.getPath('userData')
    app.setName(APP_NAME)
    app.setPath('userData', existingUserData)
    return
  }

  const explicitUserData = userDataOverride && resolveLocalUserPath(userDataOverride, { baseDir: process.cwd() })
  const root = explicitRoot ?? (explicitUserData ? join(explicitUserData, 'app-data') : projectDataRoot())
  const chromium = explicitUserData || join(root, 'chromium')
  const logs = join(root, 'logs'), crashDumps = join(chromium, 'Crashpad')
  if (explicitUserData) writableDirectory(explicitUserData)
  writableDirectory(root)
  if (!explicitRoot && !explicitUserData) checkProjectLinks(root, chromium)
  for (const directory of [chromium, crashDumps, logs, join(root, DATA_SUBDIR), join(root, PLUGINS_DIR), join(root, THEMES_DIR)]) {
    writableDirectory(directory)
  }

  fixStartupDataRoot(root)
  app.setName(APP_NAME)
  app.setPath('userData', chromium)
  app.setPath('sessionData', chromium)
  app.setPath('crashDumps', crashDumps)
  app.setAppLogsPath(logs)
}

try {
  initializeProfile()
} catch (error) {
  console.error('[eNest] 初始化数据目录失败，已停止启动：', error)
  app.exit(1)
  throw error
}
