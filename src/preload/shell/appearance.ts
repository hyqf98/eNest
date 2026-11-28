import type { NativeShellApi } from '@shared/types/shellApi'
import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { ShellThemeResult } from '@shared/types/shell'
import type { AppearanceSnapshot } from '@shared/types/appearance'

export const appearanceBridge = {
  getThemeSettingsConfig: () => ipcRenderer.invoke(IpcChannels.ThemeSettingsConfig),
  getThemeSettingsSnapshot: key => ipcRenderer.invoke(IpcChannels.ThemeSettingsSnapshot, key),
  setThemeSettingsActive: input => ipcRenderer.invoke(IpcChannels.ThemeSettingsActive, input),
  dispatchThemeSettingsAction: (key, action) => ipcRenderer.invoke(IpcChannels.ThemeSettingsAction, key, action),
  getTheme: () => ipcRenderer.invoke(IpcChannels.ShellGetTheme) as Promise<ShellThemeResult>,
  updateThemeProfile: patch =>
    ipcRenderer.invoke(IpcChannels.ShellUpdateThemeProfile, patch) as Promise<AppearanceSnapshot>,
  activateTheme: identity =>
    ipcRenderer.invoke(IpcChannels.ShellActivateTheme, identity) as Promise<AppearanceSnapshot>,
  setAppearanceMode: mode =>
    ipcRenderer.invoke(IpcChannels.ShellSetAppearanceMode, mode) as Promise<AppearanceSnapshot>,
  pickAppearanceMedia: options => ipcRenderer.invoke(IpcChannels.ShellPickAppearanceMedia, options),
  importAppearanceFont: () => ipcRenderer.invoke(IpcChannels.ShellImportAppearanceFont),
  removeAppearanceFont: id => ipcRenderer.invoke(IpcChannels.ShellRemoveAppearanceFont, id),
  setAppearancePerformanceLimited: limited => ipcRenderer.invoke(IpcChannels.ShellSetAppearancePerformanceLimited, limited),
  setTheme: async (mode, overrides, extra) => {
    const current = (await ipcRenderer.invoke(IpcChannels.ShellGetTheme)) as ShellThemeResult
    // renderer 已按 resolved(light|dark) 传入 overrides。
    // system 模式写入 system 键，由主进程 SettingsStore + nativeTheme 落到 light/dark
    //（preload 环境 matchMedia 不可靠，不能在渲染桥内解析）。
    const overrideKey = mode === 'system' ? ('system' as const) : mode
    await ipcRenderer.invoke(IpcChannels.ShellSetTheme, {
      mode,
      overrides: {
        ...(current?.overrides ?? {}),
        [overrideKey]: overrides ?? {}
      },
      // 始终带上 packId/background 键：显式 undefined 可清除（取消主题包/背景）
      ...(extra && 'packId' in extra ? { packId: extra.packId } : {}),
      ...(extra && 'background' in extra ? { background: extra.background } : {}),
      ...(extra && 'backgroundSource' in extra ? { backgroundSource: extra.backgroundSource } : {}),
      ...(extra && 'backgroundEffect' in extra ? { backgroundEffect: extra.backgroundEffect } : {})
    })
  },
  saveCustomFont: (payload) =>
    ipcRenderer.invoke(IpcChannels.ShellSaveCustomFont, payload) as Promise<{
      ok: boolean
      path?: string
      fileName?: string
      error?: string
    }>,
  deleteCustomFont: (fileName: string) =>
    ipcRenderer.invoke(IpcChannels.ShellDeleteCustomFont, fileName) as Promise<{
      ok: boolean
      error?: string
    }>
} satisfies Pick<NativeShellApi, 
  | 'getThemeSettingsConfig'
  | 'getThemeSettingsSnapshot'
  | 'setThemeSettingsActive'
  | 'dispatchThemeSettingsAction'
  | 'getTheme'
  | 'setTheme'
  | 'updateThemeProfile'
  | 'activateTheme'
  | 'setAppearanceMode'
  | 'pickAppearanceMedia'
  | 'importAppearanceFont'
  | 'removeAppearanceFont'
  | 'setAppearancePerformanceLimited'
  | 'saveCustomFont'
  | 'deleteCustomFont'
>
