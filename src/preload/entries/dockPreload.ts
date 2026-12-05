import { contextBridge } from 'electron'
import { dockBridge } from '@preload/chrome/dock'

// 停靠球与侧栏使用同一全局名，但此入口只装配停靠球子集。
contextBridge.exposeInMainWorld('enestBuiltinChrome', dockBridge)
