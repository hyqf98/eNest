import { contextBridge, ipcRenderer, webUtils } from 'electron'
import * as IpcChannels from '@shared/types/ipc'
import type { AuxiliaryPageApi } from '@shared/types/auxiliary'

/** 原生文件只在受信拖放事件的派发期间送审，合成事件不能把普通消息升级为用户输入。 */
let dropped: Set<string> | null = null, dragging = false
type NativeInput = { isTrusted: boolean; eventPhase: number; repeat?: boolean; isComposing?: boolean; key?: string; dataTransfer?: { files: ArrayLike<File> } }
let widgetGesture: NativeInput | undefined
const page = globalThis as unknown as {
  location: { search: string }; navigator: { userActivation?: { isActive: boolean } }
  addEventListener(name: string, listener: (event: NativeInput) => void, capture: boolean): void
}
const acceptWidgetGesture = (event: NativeInput): void => {
  if (!event.isTrusted || !page.navigator.userActivation?.isActive) return
  widgetGesture = event
  setTimeout(() => { if (widgetGesture === event) widgetGesture = undefined }, 0)
}
page.addEventListener('click', acceptWidgetGesture, true)
page.addEventListener('keydown', event => {
  if (!event.repeat && !event.isComposing && (event.key === 'Enter' || event.key === ' ')) acceptWidgetGesture(event)
}, true)
function localPath(file: File): string { try { return webUtils.getPathForFile(file) } catch { return '' } }
page.addEventListener('drop', event => {
  if (!event.isTrusted) return
  const files = event.dataTransfer?.files
  dropped = files && files.length <= 20 ? new Set(Array.from(files).map(localPath).filter(Boolean)) : null
  setTimeout(() => { dropped = null }, 0)
}, true)
page.addEventListener('dragstart', event => {
  if (event.isTrusted) { dragging = true; setTimeout(() => { dragging = false }, 0) }
}, true)

const api: AuxiliaryPageApi = {
  placeWidget: rect => {
    if (!widgetGesture?.eventPhase || !page.navigator.userActivation?.isActive) return Promise.reject(new Error('请通过点击或键盘打开小组件选择器'))
    widgetGesture = undefined
    if (!rect || typeof rect !== 'object' || Object.keys(rect).length !== 4) return Promise.reject(new Error('小组件范围无效'))
    const { x, y, width, height } = rect
    if (![x, y, width, height].every(Number.isFinite)) return Promise.reject(new Error('小组件范围无效'))
    return ipcRenderer.invoke(IpcChannels.AuxiliaryPlaceWidget, { x, y, width, height })
  },
  setHitRegions: regions => ipcRenderer.invoke(IpcChannels.AuxiliaryHitRegions, regions),
  fromDrop: files => {
    const paths = files === undefined ? Array.from(dropped ?? []) : Array.from(files).map(localPath)
    if (!paths.length || paths.length > 20) return Promise.reject(new Error('请一次拖入 1–20 个本地文件'))
    // Electron 把跨 contextBridge 的 DOM File 克隆为空对象时，使用隔离侧刚刚捕获的同一批文件。
    const trusted = paths.every(path => dropped?.has(path)) ? paths : dropped && files?.length === dropped.size ? [...dropped] : []
    if (!trusted.length) return Promise.reject(new Error('请使用真实的本地文件拖入事件'))
    dropped = null
    return ipcRenderer.invoke(IpcChannels.AuxiliaryDrop, trusted)
  },
  resourceUrl: key => `enest://aux-resource/${new URLSearchParams(page.location.search).get('auxiliary')}/${encodeURIComponent(key)}`,
  prepareDrag: key => ipcRenderer.invoke(IpcChannels.AuxiliaryPrepareDrag, key),
  startDrag: key => {
    if (!dragging) return Promise.reject(new Error('需要原生拖出手势'))
    dragging = false
    return ipcRenderer.invoke(IpcChannels.AuxiliaryStartDrag, key)
  },
  getContext: () => ipcRenderer.invoke(IpcChannels.AuxiliaryContext),
  onMessage: callback => {
    const listener = (_event: Electron.IpcRendererEvent, data: unknown): void => callback(data)
    ipcRenderer.on(IpcChannels.AuxiliaryMessage, listener)
    return () => ipcRenderer.removeListener(IpcChannels.AuxiliaryMessage, listener)
  },
  post: data => ipcRenderer.invoke(IpcChannels.AuxiliaryPost, data),
  close: () => ipcRenderer.invoke(IpcChannels.AuxiliaryClose)
}
contextBridge.exposeInMainWorld('enestAux', api)
