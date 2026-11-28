import { contextBridge } from 'electron'
import { dockBridge } from '@preload/chrome/dock'

contextBridge.exposeInMainWorld('enestBuiltinChrome', dockBridge)
