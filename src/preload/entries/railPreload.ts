import { contextBridge } from 'electron'
import { railBridge } from '@preload/chrome/rail'
import { exposePluginWindowBridge } from '@preload/chrome/pluginWindow'

// 内置侧栏既能控制导航，也能发起插件拖动；不获得主壳的其他能力。
contextBridge.exposeInMainWorld('enestBuiltinChrome', railBridge)
exposePluginWindowBridge()
