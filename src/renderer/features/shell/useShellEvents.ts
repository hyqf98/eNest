/**
 * 订阅主进程壳事件，将插件目录、设置和视图变更交给 shellStore，反馈交给统一通知服务。
 * 订阅跟随 ShellLayout 生命周期，卸载时清理。
 */
import { useEffect } from 'react'
import type { ShellEventPayload } from '@shared/types/ipc/shellEvents'
import { pluginErrorMessage } from '@shared/plugin/pluginErrorMessage'
import { shellApi } from '@renderer/services/shellApi'
import { THEME_SETTINGS_TAB, useShellStore } from '@renderer/stores/shellStore'
import { useAppearanceStore } from '@renderer/hooks/useAppearance'
import { toastStore } from '@renderer/features/notification/useToast'
import { notify } from '@renderer/features/notification/notifyService'
import { invalidateSettingsSurface } from '@renderer/features/settings/SettingsSurfaceController'

function handleEvent(payload: ShellEventPayload): void {
  const store = useShellStore.getState()
  invalidateSettingsSurface(payload.type)
  // 普通入口打开当前主题的设置页。指定分区的请求优先，直接落到可信的宿主页签。
  if ((payload.type === 'set-view' || payload.type === 'quick-open-view') && payload.view === 'settings') {
    if (payload.type === 'set-view' && payload.sectionId) store.setSettingsTab(payload.sectionId)
    else if (useAppearanceStore.getState().appearance.settingsPage) store.setSettingsTab(THEME_SETTINGS_TAB)
  }
  switch (payload.type) {
    case 'home-status':
      // 运行中的主题崩溃时保留当前插件或设置，返回首页时使用本地目录。
      if (payload.state.status === 'error' && !store.homeFailure?.reloadShell) {
        useShellStore.setState({
          homeFailure: { message: payload.state.message ?? '首页暂时无法显示，请重试。', reloadShell: false },
          settingsLeaving: false
        })
      }
      break
    case 'preview-splash':
      window.dispatchEvent(new Event('enest:preview-splash'))
      break
    case 'plugin-open-settings':
      store.setSettingsTab(`p:${payload.pluginId}`)
      store.setView('settings')
      break
    case 'market-changed':
    case 'plugins-changed':
      void store.refreshPlugins()
      break
    case 'tab-closed':
      // 主进程紧接着发布 plugin-tabs；不使用旧事件猜测接班项。
      break
    case 'plugin-error': {
      const message = pluginErrorMessage(payload.message, '插件暂时无法启动，请重新打开。')
      if (store.activeTabId === `t-${payload.pluginId}`) store.setPluginError(message)
      store.appendLog('warn', `[plugin] ${payload.pluginId}: ${payload.message}`)
      const name = store.plugins.find(item => item.id === payload.pluginId)?.name
      notify.error(message, { title: name || '插件运行出错' })
      break
    }
    case 'plugin-toast':
      notify.custom(payload.notification ?? { body: payload.message ?? '', level: payload.toastType ?? 'info' })
      break
    case 'go-home':
      store.goHome()
      break
    case 'set-view':
      store.applyView(payload.view)
      break
    case 'settings-sections':
      store.appendLog('info', `[settings] sections updated (${(payload.sections as unknown[]).length})`)
      break
    case 'install-result':
      // The installation panel owns completion/errors; avoid duplicate toast stacks.
      void store.refreshPlugins()
      break
    case 'uninstall-result':
      // 与 install-result 同级：成功/失败都 toast，并刷新插件列表
      if (payload.ok) {
        toastStore.getState().push(`插件「${payload.name}」已卸载`, 'success')
      } else {
        toastStore.getState().push(
          `插件「${payload.name}」卸载失败：${pluginErrorMessage(payload.error, '请关闭插件后重试。')}`,
          'error'
        )
      }
      void store.refreshPlugins()
      break
    case 'quick-hotkey-failed':
      toastStore
        .getState()
        .push(
          payload.failed.length > 0
            ? `快捷键占用：${payload.failed.join('、')}${payload.registered.length ? `（已启用 ${payload.registered.join('、')}）` : ''}`
            : '快捷键注册失败',
          'warn'
        )
      break
    case 'quick-open-view':
      store.setView(payload.view)
      break
    case 'open-with-unhandled':
      notify.warn(
        payload.reason === 'no-provider'
          ? `没有插件声明处理 ${payload.kind === 'ext' ? `.${payload.value}` : `${payload.value}://`}，可在插件市场安装对应插件`
          : `打开 ${payload.kind === 'ext' ? `.${payload.value}` : `${payload.value}://`} 的插件启动失败`
      )
      break
    case 'quick-config-changed':
      store.appendLog('info', `[quick] hotkeys: ${payload.hotkeys.join(', ') || '(none)'}`)
      break
  }
}

/** 在 ShellLayout 挂载时注册 IPC 事件监听，卸载时取消订阅 */
export function useShellEvents(): void {
  useEffect(() => {
    // 首页接管窗口到壳完成挂载之间也可能崩溃。先订阅再补读一次，新事件优先于旧快照。
    let awaitingSnapshot = !useShellStore.getState().homeFailure
    const off = shellApi.onEvent(payload => {
      if (payload.type === 'home-status') awaitingSnapshot = false
      handleEvent(payload)
    })
    if (awaitingSnapshot) void shellApi.getHomeState?.().then(state => {
      if (awaitingSnapshot && state.status === 'error' && !useShellStore.getState().homeFailure) {
        handleEvent({ type: 'home-status', state })
      }
    }).catch(() => undefined)
    return () => { awaitingSnapshot = false; off() }
  }, [])
}
