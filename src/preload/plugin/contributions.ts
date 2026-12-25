import { ipcRenderer } from 'electron'
import type { QuickEnterInput } from '@shared/types/quick'
import * as IpcChannels from '@shared/types/ipc'
import type { ResolvedAppearance } from '@shared/types/appearance'
import type { AppLocale } from '@shared/types/locale'
import type { Listener, PluginThemeTokens, PluginHotkeyEvent, PluginLocaleChangeEvent, PluginQuickQueryEvent, PluginQuickQueryItem, PluginQuickProviderMeta, PluginHotkeyRegisterResult, PluginTrayActionEvent, PluginTrayCardQueryEvent } from '@shared/types/pluginApi/events'
import type { EnestPluginApi } from '@shared/types/pluginApi'
import { call } from './rpc'
import { onPluginEvent, offPluginEvent, subscribePluginEvent } from './events'

export const contributionApi = {
  theme: {
    // 规范入口：enest.theme.getTokens()；ui.getThemeTokens 为兼容别名
    getTokens: () =>
      call<{ mode: 'light' | 'dark'; tokens: PluginThemeTokens }>('theme.getTokens'),
    getAppearance: () => call<ResolvedAppearance>('theme.getAppearance'),
    onAppearanceChange(cb) {
      const handler: Listener = (data) => {
        const wrapper = data as { appearance?: ResolvedAppearance }
        if (wrapper?.appearance?.version === 2) cb(wrapper.appearance)
      }
      onPluginEvent('appearance-change', handler)
      return () => offPluginEvent('appearance-change', handler)
    },
    // 注册主题包 → 主进程 themePackRegistry，壳子设置页主题下拉即时刷新
    register: (pack) => call('theme.register', [pack]),
  },
  home: {
    register: contribution => ipcRenderer.invoke(IpcChannels.PluginHomeRegister, contribution),
  },
  openWith: {
    register: entry => call<void>('openWith.register', [entry]),
    unregister: id => call<boolean>('openWith.unregister', [id])
  },
  hotkey: {
    register: (accelerator: string, opts?: { label?: string }) =>
      call<PluginHotkeyRegisterResult>('hotkey.register', [accelerator, opts]),
    unregister: (accelerator: string) => call<boolean>('hotkey.unregister', [accelerator]),
    onHotkey(cb) {
      const handler: Listener = (data) => {
        const p = data as PluginHotkeyEvent
        if (p && typeof p === 'object' && typeof p.accelerator === 'string') cb(p)
      }
      onPluginEvent('hotkey', handler)
      return () => offPluginEvent('hotkey', handler)
    }
  },
  i18n: {
    getLocale: () => call<AppLocale>('i18n.getLocale'),
    onLocaleChange(cb) {
      const handler: Listener = (data) => {
        const p = data as PluginLocaleChangeEvent
        if (p && typeof p === 'object' && (p.locale === 'zh-CN' || p.locale === 'en-US')) {
          cb(p)
        }
      }
      onPluginEvent('locale-change', handler)
      return () => offPluginEvent('locale-change', handler)
    }
  },
  contribute: {
    replaceLaunchIndex: entries => call('contribute.replaceLaunchIndex', [entries]),
    launchIndexState: () => call('contribute.launchIndexState'),
    markLaunchIndexDirty: () => call('contribute.markLaunchIndexDirty'),
    registerQuickProvider: (meta: PluginQuickProviderMeta) =>
      call<{ ok: true } | { ok: false; error?: string }>('contribute.registerQuickProvider', [meta]),
    unregisterQuickProvider: (providerId: string) =>
      call<boolean>('contribute.unregisterQuickProvider', [providerId]),
    onQuickQuery(cb) {
      const handler: Listener = (data) => {
        const p = data as PluginQuickQueryEvent
        if (p && typeof p === 'object' && typeof p.reqId === 'string') cb(p)
      }
      onPluginEvent('quick-query', handler)
      return () => offPluginEvent('quick-query', handler)
    },
    respondQuickQuery: (reqId: string, items: PluginQuickQueryItem[]) =>
      call<boolean>('contribute.respondQuickQuery', [reqId, items])
  },
  tray: {
    setMenuState: (id, state) => call<boolean>('tray.setMenuState', [id, state]),
    setToolTip: text => call<boolean>('tray.setToolTip', [text]),
    onAction(cb) {
      const handler: Listener = (data) => {
        const p = data as PluginTrayActionEvent
        if (p && typeof p === 'object' && typeof p.id === 'string') cb(p)
      }
      onPluginEvent('tray-action', handler)
      return () => offPluginEvent('tray-action', handler)
    },
    onCardQuery(cb) {
      const handler: Listener = (data) => {
        const p = data as PluginTrayCardQueryEvent
        if (p && typeof p === 'object' && typeof p.reqId === 'string' && typeof p.cardId === 'string') cb(p)
      }
      onPluginEvent('tray-card-query', handler)
      return () => offPluginEvent('tray-card-query', handler)
    },
    respondCard: (reqId, data) => call<boolean>('tray.respondCard', [reqId, data])
  },
  settings: {
    register: (section) => call<boolean>('settings.register', [section]),
    get: (key: string) => call<unknown>('settings.get', [key]),
    set: (key: string, value: unknown) => call<boolean>('settings.set', [key, value]),
    onChange: cb => subscribePluginEvent('settings-change', cb)
  },
  quickInput: {
    configure: config => call('quickInput.configure', [config]),
    release: () => call('quickInput.release'),
    escape: () => call('quickInput.escape'),
    readContext: () => call<QuickEnterInput | null>('quickInput.readContext'),
    onChange: cb => subscribePluginEvent('quick-input-change', cb),
    onAction: cb => subscribePluginEvent('quick-input-action', cb)
  }
} satisfies Pick<EnestPluginApi, 'theme' | 'home' | 'openWith' | 'hotkey' | 'i18n' | 'contribute' | 'tray' | 'settings' | 'quickInput'>
