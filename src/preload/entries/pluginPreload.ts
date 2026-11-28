import { contextBridge } from 'electron'
import { bindNativeInstallDrop } from '@preload/bridges/installDrop'
import { bindPluginActivationBridge } from '@preload/plugin/activation'
import { bindPluginEventBridge } from '@preload/plugin/events'
import { bindPluginMcpBridge } from '@preload/plugin/mcp'
import { pluginPageApi } from '@preload/plugin/pageApi'

bindPluginMcpBridge()
bindPluginActivationBridge()
bindPluginEventBridge()

const dragEvents = globalThis as unknown as { addEventListener?: (type: string, listener: () => void, capture?: boolean) => void }
dragEvents.addEventListener?.('dragend', () => { void pluginPageApi.localFiles.endDrag().catch(() => {}) }, true)
contextBridge.exposeInMainWorld('enest', pluginPageApi)
contextBridge.exposeInMainWorld('zapi', pluginPageApi)
bindNativeInstallDrop(true)
