import { contextBridge, ipcRenderer } from 'electron'
import { PluginEvent } from '@shared/types/ipc'
import { createNativeSurfaces } from '../../../eNest_plugin/packages/native-surfaces/client.js'

let display
let report
let chunks

function syntheticImage() {
  const canvas = document.querySelector('canvas')
  const context = canvas.getContext('2d')
  context.fillStyle = '#1e2733'
  context.fillRect(0, 0, 720, 480)
  context.fillStyle = '#20d060'
  context.fillRect(108, 96, 168, 192)
  context.fillStyle = '#3060e0'
  context.fillRect(276, 96, 168, 192)
  return canvas.toDataURL('image/png')
}

window.enest = {
  on: (type, listener) => ipcRenderer.on(PluginEvent, (_event, payload) => {
    if (payload.type === type) listener(payload)
  }),
  auxiliary: {
    open: input => ipcRenderer.invoke('fixture:open', input),
    send: (...args) => ipcRenderer.invoke('fixture:send', ...args),
    close: id => ipcRenderer.invoke('fixture:close', id)
  },
  screen: {
    displays: async () => [display],
    capture: async ({ displayId }) => {
      if (displayId !== display.id) throw Error('选错显示器')
      report.captures++
      return { displayId, dataUrl: syntheticImage(), width: 720, height: 480 }
    }
  },
  files: { stream: {
    open: async ({ extension }) => { chunks = []; return { streamId: extension } },
    write: async (_id, sequence, bytes) => {
      if (sequence !== chunks.length) throw Error('分片序号错误')
      chunks.push(bytes)
    },
    finish: async id => {
      const payload = new Blob(chunks)
      report.header = [...new Uint8Array(await payload.slice(0, 4).arrayBuffer())]
      if (id === 'png') {
        const bitmap = await createImageBitmap(payload)
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const context = canvas.getContext('2d')
        context.drawImage(bitmap, 0, 0)
        report.pixels = [[8, 8], [328, 184], [50, 60]].map(([left, top]) => [...context.getImageData(left, top, 1, 1).data])
        bitmap.close()
      }
      chunks = []
      return { id, size: payload.size }
    },
    abort: async () => { chunks = [] }
  } }
}

window.enest.on('auxiliary.changed', event => {
  if (report && event.state.interaction === 'passthrough') report.passiveId = event.windowId
})

const native = createNativeSurfaces(window.enest)

async function openPin(dataUrl, bounds, ocrPending) {
  const state = report
  const firstFrame = Promise.withResolvers()
  const result = await native.pin.open({
    dataUrl, bounds, displayId: display.id, focus: false, ocrPending,
    onMessage: event => {
      if (event.type === 'auxiliary.closed') {
        state.pinClosed = true
        firstFrame.resolve(false)
      } else if (event.type === 'auxiliary.message' && event.data?.type === 'pin-ready') firstFrame.resolve(true)
    }
  })
  state.pinId = result.pinId
  if (!await firstFrame.promise) throw Error('贴图首帧显示前已关闭')
  state.pinReady = true
}

async function run(mode) {
  const { openRegion, openFrame, physicalDisplayBounds, toDesktopBounds } = await import('../../../eNest_plugin/plugins/screen-assistant/src/lib/surfaces.js')
  const { captureStill, startRecorder, startLongshot } = await import('../../../eNest_plugin/plugins/screen-assistant/src/lib/session.js')
  if (mode === 'small-pin') {
    const canvas = document.createElement('canvas')
    canvas.width = 72
    canvas.height = 48
    canvas.getContext('2d').drawImage(document.querySelector('canvas'), 0, 0, 72, 48)
    const bounds = toDesktopBounds({ x: 887, y: 591, width: 73, height: 49 }, display)
    return openPin(canvas.toDataURL('image/png'), bounds, false)
  }
  if (mode === 'frame') {
    report.frameId = await openFrame({ display, bounds: physicalDisplayBounds(display), recording: true })
    if (!report.frameId) throw Error('全屏范围框未打开')
    return
  }
  const library = { addSaved: async item => item }
  const onState = state => report.states.push(state)
  const onPresented = () => { report.presented = true }
  if (mode === 'record-full') {
    const session = await startRecorder({ display, bounds: physicalDisplayBounds(display), library, onState, onPresented })
    report.cancelled = (await session.done) === null
    return
  }
  const still = ['pin', 'image', 'full'].includes(mode)
  const selection = await openRegion({
    display, prefer: still ? 'image' : mode, full: mode === 'full', onPresented,
    onPin: shot => openPin(shot.dataUrl, toDesktopBounds(shot.bounds, display), true)
  })
  if (!selection) { report.cancelled = true; return }
  if (selection.pinError) throw Error(selection.pinError)
  const { bounds, frameId, shotAction } = selection
  Object.assign(report, { bounds, frameId, shotAction })
  if (mode === 'pin') return
  const options = { ...selection, display, library, onState }
  const item = still ? (await captureStill(options)).item
    : await (await (mode === 'record' ? startRecorder(options) : startLongshot(options))).done
  if (!item || item.interruption) throw Error(item?.interruption || '没有收到文件')
  report.file = { width: item.width, height: item.height, bytes: item.bytes, source: item.source }
}

contextBridge.exposeInMainWorld('fixture', {
  image: syntheticImage,
  addText: () => native.pin.setText(report.pinId, [[{ text: '文字', x: 36, y: 30, width: 90, height: 24 }]]),
  start: (target, mode) => {
    display = target
    report = { states: [], captures: 0 }
    void run(mode).then(() => { report.done = true }, error => { report.error = error.stack || String(error) })
  },
  read: () => structuredClone(report)
})
