import { expectOk } from '@preload/bridges/result'
import type { NativeShellApi } from '@shared/types/shellApi'
import type { ShellSettingsData } from '@shared/types/shellSettings'
import { ipcRenderer } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { ProxyTestResult } from '@shared/types/ipc/proxy'
import type { ProxyConfig } from '@shared/types/proxy'
import type { HardwareAccelSetResult, HardwareAccelState, LoginItemSetResult, LoginItemState, ProxySetResult, ShellSettingsSection } from '@shared/types/shell'

/** 主壳可维护全局设置与宿主集成；主题的设置页只使用其独立的受限桥。 */
export const settingsBridge = {
  getSettings: scope => ipcRenderer.invoke(IpcChannels.ShellGetSettings, scope),
  fileSearchPreferences: request => ipcRenderer.invoke(IpcChannels.FileSearchPreferences, request),
  setSettings: (settings: Partial<ShellSettingsData>) =>
    ipcRenderer.invoke(IpcChannels.ShellSetSettings, settings),
  getSettingsSections: () =>
    ipcRenderer.invoke(IpcChannels.ShellGetSettingsSections) as Promise<ShellSettingsSection[]>,
  setPluginSetting: async (pluginId: string, key: string, value: unknown) => {
    await expectOk(ipcRenderer.invoke(IpcChannels.ShellSetPluginSetting, pluginId, key, value))
  },
  getHardwareAcceleration: () =>
    ipcRenderer.invoke(IpcChannels.ShellGetHardwareAccel) as Promise<HardwareAccelState>,
  setHardwareAcceleration: (enabled: boolean) =>
    ipcRenderer.invoke(IpcChannels.ShellSetHardwareAccel, enabled) as Promise<HardwareAccelSetResult>,
  getLoginItem: () =>
    ipcRenderer.invoke(IpcChannels.ShellGetLoginItem) as Promise<LoginItemState>,
  setLoginItem: (enabled: boolean) =>
    ipcRenderer.invoke(IpcChannels.ShellSetLoginItem, enabled) as Promise<LoginItemSetResult>,
  getProxy: () => ipcRenderer.invoke(IpcChannels.ShellGetProxy) as Promise<ProxyConfig>,
  setProxy: (config: ProxyConfig) =>
    ipcRenderer.invoke(IpcChannels.ShellSetProxy, config) as Promise<ProxySetResult>,
  testProxy: (config?: ProxyConfig) =>
    ipcRenderer.invoke(IpcChannels.ShellTestProxy, config) as Promise<ProxyTestResult>,
  getOpenWithList: (key?: string) =>
    ipcRenderer.invoke(IpcChannels.ShellOpenWithList, key) as Promise<
      import('@shared/types/openWith').OpenWithListResult
    >,
  setOpenWithDefault: (key: string, pluginId: string) =>
    ipcRenderer.invoke(IpcChannels.ShellOpenWithSetDefault, { key, pluginId }) as Promise<
      import('@shared/types/openWith').OpenWithActionResult
    >,
  clearOpenWithDefault: (key: string) =>
    ipcRenderer.invoke(IpcChannels.ShellOpenWithClearDefault, key) as Promise<
      import('@shared/types/openWith').OpenWithActionResult
    >,
  routeOpenWith: (key: string, pluginId: string) =>
    ipcRenderer.invoke(IpcChannels.ShellOpenWithRoute, { key, pluginId }) as Promise<
      import('@shared/types/openWith').OpenWithActionResult
    >,
  setOpenWithEnabled: (pluginId: string, entryId: string, enabled: boolean) =>
    ipcRenderer.invoke(IpcChannels.ShellOpenWithSetEnabled, { pluginId, entryId, enabled }) as Promise<
      import('@shared/types/openWith').OpenWithActionResult
    >,
  openOpenWithSystemSettings: () =>
    ipcRenderer.invoke(IpcChannels.ShellOpenWithOpenSystemSettings) as Promise<void>
} satisfies Pick<NativeShellApi, 
  | 'getSettings'
  | 'fileSearchPreferences'
  | 'setSettings'
  | 'getSettingsSections'
  | 'setPluginSetting'
  | 'getHardwareAcceleration'
  | 'setHardwareAcceleration'
  | 'getLoginItem'
  | 'setLoginItem'
  | 'getProxy'
  | 'setProxy'
  | 'testProxy'
  | 'getOpenWithList'
  | 'setOpenWithDefault'
  | 'clearOpenWithDefault'
  | 'routeOpenWith'
  | 'setOpenWithEnabled'
  | 'openOpenWithSystemSettings'
>
