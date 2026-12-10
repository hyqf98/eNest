/**
 * 外链门禁：插件只能通过 http(s)/mailto/tel 打开外部程序，且在后台与 MCP 调用中拒绝。
 * 会弹系统窗口、抢焦点的操作只认用户亲手操作；这里不做 IPC 注册，只提供调用入口。
 */
import { shell } from 'electron'
import { EXTERNAL_URL_PROTOCOLS } from '@shared/shell/application'
import { assertInteractive } from '@main/plugin/pluginInteractionPolicy'

function externalProtocolAllowed(rawUrl: string): boolean {
  try {
    return EXTERNAL_URL_PROTOCOLS.has(new URL(rawUrl).protocol)
  } catch {
    return false
  }
}

/** 打开外部程序：协议白名单加交互资格是唯一判断依据，插件清单不再声明能力。 */
export async function openExternalGated(pluginId: string, rawUrl: string): Promise<void> {
  const url = String(rawUrl ?? '')
  if (!externalProtocolAllowed(url)) {
    throw new Error('only http(s)/mailto/tel urls allowed')
  }
  assertInteractive(pluginId)
  await shell.openExternal(url)
}
