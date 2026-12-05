import type { PluginToastOptions } from '@shared/types/notification'
import type { ShellNotice, SaveRequestedEvent } from '@shared/types/notice'
import type { Listener, PluginThemeTokens, PluginThemeChangeEvent } from '@shared/types/pluginApi/events'
import type { Unsubscribe } from '@shared/types/pluginApi/system'
import type { EnestPluginApi } from '@shared/types/pluginApi'
import type { FloatWindowOptions, PluginPlacementChangeEvent, PluginPlacementKind } from '@shared/types/plugin-window'
import { call } from './rpc'
import { onPluginEvent, offPluginEvent } from './events'

/** 将插件的界面意图交给宿主；兼容顶层方法与 `ui` 方法走同一 RPC。 */
export const uiApi = {
  setTitle: (title: string) => call<boolean>('ui.setTitle', [title]),
  setIcon: (icon: string) => call<boolean>('ui.setIcon', [icon]),
  setBadge: (badge: string | number) => call<boolean>('ui.setBadge', [badge]),
  resize: (size: { width?: number; height?: number }) => call<boolean>('ui.resize', [size]),
  setDirty: (dirty: boolean) => call<boolean>('state.setDirty', [dirty]),
  onNotice(
    topicOrCb: string | ((notice: ShellNotice) => void),
    maybeCb?: (notice: ShellNotice) => void
  ): Unsubscribe {
    const topic = typeof topicOrCb === 'string' ? topicOrCb : null
    const cb = typeof topicOrCb === 'string' ? maybeCb : topicOrCb
    if (typeof cb !== 'function') return () => {}
    const handler: Listener = (data) => {
      const notice = data as ShellNotice
      if (!notice || typeof notice !== 'object' || typeof notice.topic !== 'string') return
      if (topic === null || notice.topic === topic) cb(notice)
    }
    onPluginEvent('shell-notice', handler)
    return () => offPluginEvent('shell-notice', handler)
  },
  onSaveRequested(cb) {
    const handler: Listener = (data) => cb(data as SaveRequestedEvent)
    onPluginEvent('save-requested', handler)
    return () => offPluginEvent('save-requested', handler)
  },
  ui: {
    setTitle: (title: string) => call<boolean>('ui.setTitle', [title]),
    setIcon: (icon: string) => call<boolean>('ui.setIcon', [icon]),
    setBadge: (badge: string | number) => call<boolean>('ui.setBadge', [badge]),
    resize: (size: { width?: number; height?: number }) => call<boolean>('ui.resize', [size]),
    setHeight: (height: number) => call<boolean>('ui.setHeight', [height]),
    openInShell: () => call<boolean>('ui.openInShell', []),
    enterFloat: (options?: FloatWindowOptions) => call<boolean>('ui.enterFloat', [options]),
    exitFloat: () => call<boolean>('ui.exitFloat', []),
    getPlacement: () => call<PluginPlacementKind>('ui.getPlacement'),
    onPlacementChange(cb) {
      const handler: Listener = (data) => cb(data as PluginPlacementChangeEvent)
      onPluginEvent('placement-change', handler)
      return () => offPluginEvent('placement-change', handler)
    },
    openSettings: () => call<boolean>('ui.openSettings'),
    setInputContext: (context) => call<boolean>('ui.setInputContext', [context]),
    focus: () => call<boolean>('ui.focus', []),
    focusSearch: () => call<boolean>('ui.focusSearch', []),
    dismissQuick: () => call<boolean>('ui.dismissQuick', []),
    hide: () => call<boolean>('ui.hide', []),
    toast: (payload: PluginToastOptions) =>
      call<boolean>('ui.toast', [payload]),
    getThemeTokens: () =>
      call<{ mode: 'light' | 'dark'; tokens: PluginThemeTokens }>('theme.getTokens'),
    onThemeChange(cb) {
      const handler: Listener = (data) => {
        const p = data as PluginThemeChangeEvent
        if (p && typeof p === 'object' && 'tokens' in p) cb(p)
      }
      onPluginEvent('theme-change', handler)
      return () => offPluginEvent('theme-change', handler)
    }
  }
} satisfies Pick<EnestPluginApi, 'setTitle' | 'setIcon' | 'setBadge' | 'resize' | 'setDirty' | 'onNotice' | 'onSaveRequested' | 'ui'>
