import { contextBridge } from 'electron'
import { railBridge } from '@preload/chrome/rail'
import { exposePluginWindowBridge } from '@preload/bridges/pluginWindow'

contextBridge.exposeInMainWorld('enestBuiltinChrome', railBridge)
exposePluginWindowBridge()
