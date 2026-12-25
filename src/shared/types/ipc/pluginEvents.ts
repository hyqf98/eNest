import type { ResolvedAppearance } from '@shared/types/appearance'
import type { AuxiliaryEvent } from '@shared/types/auxiliary'
import type { LocalImageInboxEvent, LocalFileWatchEvent } from '@shared/types/local-files'
import type { ShellNotice } from '@shared/types/notice'
import type { QuickInputAction } from '@shared/types/plugin-tools'
import type { PluginLaunchMode } from '@shared/types/plugin/presentation'
import type { TrayActionEvent, TrayCardQueryEvent } from '@shared/types/tray'

/** 主进程 → 插件 WebContents（IpcChannels.PluginEvent）负载 */
export type PluginEventPayload =
  | { type: 'quick-query-cancel'; reqId: string }
  | AuxiliaryEvent
  /** 托盘菜单项被点击，或卡片请求打开插件主界面。 */
  | ({ type: 'tray-action' } & TrayActionEvent)
  /** 托盘面板打开，宿主向插件页面取卡片内容；插件经 tray.respondCard 回传。 */
  | ({ type: 'tray-card-query' } & TrayCardQueryEvent)
  | { type: 'localFiles.inbox'; data: LocalImageInboxEvent }
  | { type: 'localFiles.watch'; data: LocalFileWatchEvent }
  | { type: 'deadline-task-change'; taskId: string }
  | { type: 'backend.event'; event: string; data: unknown }
  | { type: 'background.event'; event: string; data: unknown }
  /** 常驻服务的运行状态变化（启动、就绪、失败、停止）；由宿主产生，载荷不可由服务伪造。 */
  | { type: 'service.changed'; status: import('@shared/types/plugin/backend').PluginServiceStatus }
  /** 常驻服务进程主动发给本插件页面的事件；发送方身份由宿主按 pluginId 绑定。 */
  | { type: 'service.event'; event: string; data: unknown }
  | { type: 'quick-input-change'; value: string }
  | { type: 'quick-input-action'; action: QuickInputAction }
  | { type: 'settings-change'; key: string; value: unknown }
  | {
      type: 'theme-change'
      mode: 'light' | 'dark'
      tokens: Record<string, string>
    }
  | { type: 'appearance-change'; appearance: ResolvedAppearance }
  | {
      type: 'hotkey'
      accelerator: string
    }
  | {
      type: 'locale-change'
      locale: 'zh-CN' | 'en-US'
    }
  | {
      type: 'mode-change'
      mode: PluginLaunchMode
    }
  | {
      /** Mount location changed (shell / quick / detached / float); the page is not reloaded. */
      type: 'placement-change'
      placement: import('@shared/types/plugin-window').PluginPlacementKind
      alwaysOnTop?: boolean
    }
  | {
      type: 'quick-query'
      reqId: string
      query: string
    }
  | { type: 'net.data'; socketId: string; chunk: string }
  | { type: 'net.close'; socketId: string; reason: string }
  | { type: 'net.websocket.message'; socketId: string; data: string; binary: boolean }
  | { type: 'net.websocket.close'; socketId: string; code: number; reason: string }
  | { type: 'net.chunk'; reqId: string; chunk: string; done?: boolean; error?: string }
  | { type: 'shell-notice'; notice: ShellNotice }
