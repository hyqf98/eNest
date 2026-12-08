/**
 * 设置页的原生文件选择器共享上一次选择成功的目录，避免每次从系统默认目录重新定位。
 * 记忆位置只作为默认入口；路径仍由调用方验证，不代表文件访问授权。
 */
import { statSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { dialog, type BaseWindow, type BrowserWindow, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { trackNativeInteraction } from '@main/plugin/pluginInteractionPolicy'
import { settingsStore } from '@main/settings/SettingsStore'

/** The folder to open at, or undefined to leave the choice to the OS. */
function rememberedDirectory(): string | undefined {
  const value = settingsStore.getPickerDirectory()
  if (!value) return undefined
  // A folder that was moved or deleted since must not become an unusable start path.
  try { return statSync(value).isDirectory() ? value : undefined } catch { return undefined }
}

function rememberDirectory(directory: string): void {
  try {
    if (settingsStore.getPickerDirectory() !== directory) settingsStore.commitPickerDirectory(directory)
  } catch { /* Remembering is a convenience; never fail a completed pick over it. */ }
}

/** The folder a chosen path lives in. A directory choice is the directory itself. */
function folderOf(picked: string, directoryChoice: boolean): string {
  if (directoryChoice) return picked
  try { if (statSync(picked).isDirectory()) return picked } catch { /* fall through to the parent */ }
  return dirname(picked)
}

/**
 * `showOpenDialog` that starts at the last folder a pick succeeded in, and records the new one.
 * A caller-supplied `defaultPath` still wins: an entry point with a better guess keeps it.
 */
export async function openDialogWithMemory(options: OpenDialogOptions, parent?: BrowserWindow): Promise<string[]> {
  const directoryChoice = options.properties?.includes('openDirectory') === true
  const start = options.defaultPath || rememberedDirectory()
  const dialogOptions: OpenDialogOptions = start ? { ...options, defaultPath: start } : options
  const result = await trackNativeInteraction(parent
    ? dialog.showOpenDialog(parent, dialogOptions)
    : dialog.showOpenDialog(dialogOptions))
  // A cancelled dialog says nothing about where the user wants to be next time.
  if (result.canceled || !result.filePaths.length) return []
  rememberDirectory(folderOf(result.filePaths[0], directoryChoice))
  return result.filePaths
}

/**
 * `showSaveDialog` with the same start-folder memory as the open dialog.
 * A bare file name is placed in the remembered folder; a full path from the caller wins;
 * the folder of a successful save becomes the remembered one.
 */
export async function saveDialogWithMemory(options: SaveDialogOptions, parent?: BaseWindow): Promise<string | null> {
  const remembered = rememberedDirectory()
  const name = options.defaultPath
  // 调用方给完整路径就尊重它；只给文件名时拼到上次的位置；没给就用上次的位置当起点。
  const start = !name ? remembered : isAbsolute(name) ? name : remembered ? join(remembered, name) : name
  const dialogOptions: SaveDialogOptions = start ? { ...options, defaultPath: start } : options
  const result = await trackNativeInteraction(parent
    ? dialog.showSaveDialog(parent, dialogOptions)
    : dialog.showSaveDialog(dialogOptions))
  if (result.canceled || !result.filePath) return null
  rememberDirectory(dirname(result.filePath))
  return result.filePath
}
