/** 将 MCP 开关、状态、目录和令牌操作限制在原生设置表面，普通插件及主题不持有此桥。 */
import type { IpcMainInvokeEvent } from 'electron'
import { getTrustedSurfaceRole, handleShellIpc } from '@main/ipc/ipcSecurity'
import { listMcpToolStates, listMcpTools } from '@main/mcp/mcpCatalog'
import { registerMcpPluginBridge } from '@main/mcp/mcpDispatcher'
import { mcpService } from '@main/mcp/mcpService'
import { settingsStore } from '@main/settings/SettingsStore'
import { IpcChannels } from '@shared/types/ipc'
import type { McpCatalogQuery, McpConfiguration } from '@shared/types/mcpSettings'
import type { McpToolSwitchPatch } from '@shared/types/mcpToolSwitch'

let registered = false

function assertNativeSettingsSender(event: IpcMainInvokeEvent): void {
  if (getTrustedSurfaceRole(event.sender.id) !== 'shell') throw new Error('IPC denied: MCP settings require the native shell')
}

export function registerMcpHandlers(): void {
  if (registered) return
  registered = true
  registerMcpPluginBridge()

  handleShellIpc(IpcChannels.ShellMcpStatus, event => {
    assertNativeSettingsSender(event)
    return mcpService.getStatus()
  })
  handleShellIpc(IpcChannels.ShellMcpConfigure, (event, input: McpConfiguration) => {
    assertNativeSettingsSender(event)
    return mcpService.configure(input)
  })
  handleShellIpc(IpcChannels.ShellMcpCopyConnection, event => {
    assertNativeSettingsSender(event)
    return mcpService.copyConnectionConfig()
  })
  handleShellIpc(IpcChannels.ShellMcpCatalog, (event, query?: McpCatalogQuery) => {
    assertNativeSettingsSender(event)
    return listMcpTools(query)
  })
  /** 设置页专用：带 enabled 的完整目录，含已被关掉的工具。 */
  handleShellIpc(IpcChannels.ShellMcpToolStates, (event, query?: McpCatalogQuery) => {
    assertNativeSettingsSender(event)
    return listMcpToolStates(query)
  })
  /**
   * 写开关。disabled 传 null/省略表示不动插件级开关，传布尔即设成该值；
   * disabledTools 传数组即整体覆盖该插件的单工具黑名单。
   * 两者同时落到一条记录上，所以一次写入只有一个 IPC 往返。
   */
  handleShellIpc(IpcChannels.ShellMcpSetToolSwitch, async (event, patch: McpToolSwitchPatch) => {
    assertNativeSettingsSender(event)
    const pluginId = typeof patch?.pluginId === 'string' ? patch.pluginId : ''
    if (!pluginId || pluginId.length > 256) throw new Error('invalid plugin id')
    const current = settingsStore.getMcpToolSwitches()[pluginId]
    // disabled 省略 = 不动插件级开关；null 或 false = 恢复暴露。
    const disabled = patch.disabled === undefined ? current?.disabled : patch.disabled === true
    const disabledTools = patch.disabledTools === undefined ? current?.disabledTools : patch.disabledTools
    // 插件级与单工具合并成一条记录写入；两者都为空的记录由 setMcpToolSwitch 自动清掉。
    await settingsStore.setMcpToolSwitch(pluginId, { disabled: disabled === true, disabledTools })
    return settingsStore.getMcpToolSwitches()[pluginId] ?? {}
  })
}
