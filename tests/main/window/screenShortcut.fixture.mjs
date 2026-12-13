import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { crc32 } from 'node:zlib'
import { app, BrowserWindow, ipcMain, protocol } from 'electron'
import { display } from 'fixture:display'
import { keys } from 'fixture:keys'
import { createRuntimeScope } from '@main/plugin/PluginRuntimeScope'
import {
  acquireActivation, grantAuxiliaryInteraction, isNonInteractive, runHostRpc, setActivationContext, setBackgroundNonInteractive
} from '@main/plugin/pluginInteractionPolicy'
import { prepareShortcutScreen } from '@main/screen/screenService'
import {
  registerAuxiliaryHandlers, openAuxiliaryWindow, closeAuxiliaryWindow, sendAuxiliaryMessage,
  disposeAuxiliaryWindows, getAuxiliaryDiagnostics
} from '@main/window/pluginAuxiliaryWindows'

app.setPath('userData', process.env.ENEST_TEST_USER_DATA)
app.setPath('sessionData', process.env.ENEST_TEST_USER_DATA)
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
protocol.registerSchemesAsPrivileged([{
  scheme: 'enest', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
}])

let sentinel
let source
let scope
let nativeRequests = 0
const pluginId = 'fixture.screen'
const focusedWindows = new WeakSet()
const logical = { x: 72, y: 64, width: 224, height: 128 }
const physical = { x: 144, y: 128, width: 448, height: 256 }
const evaluate = (win, action, ...args) => win.webContents.executeJavaScript(`(${action})(...${JSON.stringify(args)})`)
const surface = id => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith(`?auxiliary=${id}`))
const page = name => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes(`/${name}.html?auxiliary=`))

app.on('browser-window-focus', (_event, win) => focusedWindows.add(win))
app.on('web-contents-created', (_event, contents) => {
  contents.session.setPermissionCheckHandler(() => false)
  contents.session.setPermissionRequestHandler((_sender, _permission, callback) => callback(false))
  contents.session.setDisplayMediaRequestHandler((_request, callback) => { nativeRequests++; callback(null) }, { useSystemPicker: false })
  contents.on('preload-error', (_event, path, error) => console.error(path, error))
  contents.on('console-message', details => {
    if (details.level === 'error') console.error(details.sourceId, details.lineNumber, details.message)
  })
})

function installSyntheticVideo(imageUrl) {
  window.mediaRequest = { calls: 0 }
  Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: async options => {
    window.mediaRequest.calls++
    window.mediaRequest.focused = document.hasFocus()
    window.mediaRequest.audio = options.audio
    const image = new Image()
    image.src = imageUrl
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 480
    canvas.height = 320
    const context = canvas.getContext('2d')
    const stream = canvas.captureStream(20)
    const track = stream.getVideoTracks()[0]
    let tick = 0
    const paint = () => {
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      context.fillStyle = tick++ % 2 ? '#eeeeee' : '#444444'
      context.fillRect(160, 100, 4, 4)
    }
    paint()
    const timer = setInterval(() => track.readyState === 'ended' ? clearInterval(timer) : paint(), 50)
    return stream
  } })
}

function padEncodedPng(length, checksum) {
  const original = HTMLCanvasElement.prototype.toBlob
  HTMLCanvasElement.prototype.toBlob = function (callback, type) {
    original.call(this, blob => {
      const header = new DataView(new ArrayBuffer(8))
      header.setUint32(0, length)
      header.setUint32(4, 0x656e5374)
      const footer = new DataView(new ArrayBuffer(4))
      footer.setUint32(0, checksum)
      callback(new Blob([blob.slice(0, -12), header, new Uint8Array(length), footer, blob.slice(-12)], { type }))
    }, type)
  }
}

function connectOwner() {
  registerAuxiliaryHandlers()
  const handle = (channel, operation) => ipcMain.handle(`fixture:${channel}`, (event, ...args) => {
    assert.equal(event.sender, sentinel.webContents)
    return runHostRpc(scope, () => operation(...args))
  })
  handle('open', async input => {
    assert.equal(input.displayId, display.id)
    assert.equal(input.alwaysOnTop, true)
    if (input.entry === 'assets/vendor/native-surfaces/pin-text.html') {
      assert.equal(input.placement, 'overlay')
      assert.equal(input.focus, false)
    } else {
      assert.match(input.entry, /^assets\/vendor\/screen-assistant\/(region|frame|bar)\.html$/)
      assert.equal(input.contentProtection, true)
    }
    const isBar = input.entry.endsWith('/bar.html')
    assert.equal(!!input.capture, isBar)
    if (isBar) assert.equal(input.capture.withAudio === true, false)
    const result = await openAuxiliaryWindow(pluginId, input)
    if (isBar) {
      await assert.rejects(openAuxiliaryWindow(pluginId, input), /confirmed screen shortcut/)
      await evaluate(surface(result.windowId), installSyntheticVideo, source)
    }
    return result
  })
  handle('send', (...args) => sendAuxiliaryMessage(pluginId, ...args))
  handle('close', id => closeAuxiliaryWindow(pluginId, id))
}

async function until(label, check) {
  let report
  for (const limit = Date.now() + 7000; Date.now() < limit;) {
    report = await evaluate(sentinel, () => window.fixture.read())
    if (report?.error) throw Error(`${label}: ${report.error}`)
    const value = await check(report)
    if (value) return value
    await pause(25)
  }
  throw Error(`${label}: ${JSON.stringify(report)}`)
}

async function focus(win) {
  win.focus()
  win.webContents.focus()
  await until('窗口未获得焦点', () => win.isFocused() && evaluate(win, () => document.hasFocus()))
}

async function start(mode) {
  await focus(sentinel)
  setBackgroundNonInteractive(scope, true)
  assert.ok(isNonInteractive(scope))
  const controller = new AbortController()
  const releaseActivation = acquireActivation(scope, controller.signal)
  const releaseGesture = grantAuxiliaryInteraction(scope, 60_000)
  let releaseShortcut
  let lostFocus = false
  const onBlur = () => { lostFocus = true }
  sentinel.on('blur', onBlur)
  try {
    if (mode === 'record' || mode === 'longshot') {
      releaseShortcut = prepareShortcutScreen({ mode: 'select-stream', display }, controller.signal, () => scope.isCurrent())(scope)
    } else if (mode === 'record-full') {
      releaseShortcut = prepareShortcutScreen({ mode: 'stream', display }, controller.signal, () => scope.isCurrent())(scope)
    }
    await evaluate(sentinel, (target, action) => window.fixture.start(target, action), display, mode)
    if (mode === 'record-full') return await until('全屏录制未开始', report => report.presented && page('bar'))
    const name = mode === 'frame' ? 'frame' : mode === 'small-pin' ? 'pin-text' : 'region'
    const win = await until(`${mode} 未显示`, report => {
      const target = page(name)
      return (report.presented || report.frameId || report.pinReady) && target?.isVisible() && target
    })
    await pause(80)
    assert.ok(!lostFocus && sentinel.isFocused() && !win.isFocused(), `${mode} 显示时抢走焦点`)
    if (mode !== 'small-pin') assert.deepEqual(win.getContentBounds(), display.bounds)
    return win
  } finally {
    releaseShortcut?.()
    releaseGesture()
    releaseActivation()
    sentinel.off('blur', onBlur)
  }
}

async function drag(win, fromX, fromY, toX, toY) {
  const send = event => win.webContents.sendInputEvent(event)
  send({ type: 'mouseMove', x: fromX, y: fromY })
  send({ type: 'mouseDown', button: 'left', clickCount: 1, x: fromX, y: fromY })
  send({ type: 'mouseMove', modifiers: ['leftButtonDown'], x: toX, y: toY })
  await pause(45)
  send({ type: 'mouseUp', button: 'left', clickCount: 1, x: toX, y: toY })
}

async function click(win, selector) {
  const point = await evaluate(win, query => {
    const button = document.querySelector(query)
    const rect = button.getBoundingClientRect()
    const x = Math.floor(rect.x + rect.width / 2), y = Math.floor(rect.y + rect.height / 2)
    if (!rect.width || !rect.height || button.disabled || !button.contains(document.elementFromPoint(x, y))) return null
    return { x, y }
  }, selector)
  assert.ok(point, `${selector} 不可点击`)
  for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 })
}

const rectangle = (win, selector) => evaluate(win, query => {
  const { x, y, width, height } = document.querySelector(query).getBoundingClientRect()
  return { x, y, width, height }
}, selector)

async function selection(mode) {
  const win = await start(mode)
  await focus(win)
  assert.equal(keys.size, 0, '选区已有焦点时还在使用全局退出键')
  await drag(win, 296, 192, 72, 64)
  await until(`${mode} 工具条未出现`, () => evaluate(win, query => !document.querySelector(query).hidden,
    mode === 'image' || mode === 'pin' ? '#tools' : '#tools-confirm'))
  assert.deepEqual(await rectangle(win, '#selection'), logical)
  assert.equal(await evaluate(win, () => document.querySelector('#badge').textContent), '448 × 256')
  return win
}

async function cleanupCheck() {
  await until('辅助窗口或会话槽未释放', () => getAuxiliaryDiagnostics().reservedSlots === 0)
  assert.equal(keys.size, 0)
  assert.equal(getAuxiliaryDiagnostics().windows, 0)
  assert.equal(scope.activityCount, 0)
  assert.equal(scope.diagnostics().resources, 0)
  assert.equal(BrowserWindow.getAllWindows().length, 1)
  assert.equal(nativeRequests, 0)
}

async function checkImage() {
  const win = await selection('image')
  await click(win, '[data-tool="text"]')
  await until('文字色板未显示', () => evaluate(win, () => !document.querySelector('#text-colors').hidden))
  const toolbar = await rectangle(win, '#tools')
  assert.ok(toolbar.x >= 8 && toolbar.x + toolbar.width <= 472 && toolbar.y >= 12 && toolbar.y + toolbar.height <= 308)
  await click(win, '[data-tool="rect"]')
  await until('未选中矩形工具', () => evaluate(win, () => document.body.dataset.tool === 'rect'))
  await drag(win, 104, 88, 152, 124)
  await click(win, '[data-act="save"]')
  const report = await until('截图未返回', state => state.done && state)
  assert.equal(report.captures, 1)
  assert.equal(report.shotAction, 'save')
  assert.deepEqual(report.bounds, physical)
  assert.equal(report.file.width, 336)
  assert.equal(report.file.height, 192)
  assert.deepEqual(report.header, [137, 80, 78, 71])
  assert.deepEqual(report.pixels.slice(0, 2), [[32, 208, 96, 255], [48, 96, 224, 255]])
  const [red, green, blue] = report.pixels[2]
  assert.ok(red > 180 && green < 120 && blue < 120, '矩形标注未落在底图对应位置')
  await cleanupCheck()
}

async function checkFullscreen() {
  const selection = await start('full')
  const bounds = { x: 0, y: 0, width: 480, height: 320 }
  assert.deepEqual(await rectangle(selection, '#selection'), bounds)
  await focus(selection)
  await click(selection, '[data-act="confirm"]')
  const result = await until('全屏截图未返回', state => state.done && state)
  assert.equal(result.captures, 1)
  assert.equal(result.shotAction, 'confirm')
  assert.deepEqual([result.file.width, result.file.height], [720, 480])
  await cleanupCheck()
  const bar = await start('record-full')
  const frame = page('frame')
  assert.ok(frame.isVisible() && !focusedWindows.has(frame))
  assert.deepEqual(await rectangle(frame, '#sel'), bounds)
  assert.deepEqual(await evaluate(bar, () => window.mediaRequest), { calls: 1, focused: true, audio: false })
  await click(bar, '#cancel')
  await until('全屏录制未取消', state => state.done && state.cancelled && !state.file)
  await cleanupCheck()
}

async function checkPinGeometry(pin, bounds, pixels) {
  assert.ok(pin.isVisible() && !pin.isFocused() && !focusedWindows.has(pin), '贴图初显时抢走焦点')
  const { x, y, width, height } = bounds
  assert.deepEqual(pin.getContentBounds(), { x: display.bounds.x + x, y: display.bounds.y + y, width, height })
  assert.deepEqual(await rectangle(pin, '#image'), { x: 0, y: 0, width, height })
  assert.deepEqual(await evaluate(pin, () => {
    const image = document.querySelector('#image')
    return { placed: document.body.dataset.placed, width: image.naturalWidth, height: image.naturalHeight }
  }), { placed: 'true', ...pixels })
}

async function closePin(pin) {
  await focus(pin)
  const { width, height } = pin.getContentBounds()
  const button = await rectangle(pin, '#bar-close')
  assert.ok(button.x >= 0 && button.y >= 0 && button.x + button.width <= width && button.y + button.height <= height, '关闭按钮超出贴图范围')
  pin.webContents.sendInputEvent({ type: 'mouseMove', x: Math.floor(button.x + button.width / 2), y: Math.floor(button.y + button.height / 2) })
  await until('贴图工具条未显示', () => evaluate(pin, () => Number(getComputedStyle(document.querySelector('#bar')).opacity) > 0))
  await click(pin, '#bar-close')
  await until('贴图关闭按钮未生效', state => state.pinClosed && pin.isDestroyed())
  await cleanupCheck()
}

async function checkPin() {
  const region = await selection('pin')
  setBackgroundNonInteractive(scope, true)
  await click(region, '[data-act="pin"]')
  const report = await until('选区未切换为贴图', state => state.done && state.pinReady && region.isDestroyed() && state)
  assert.equal(report.captures, 1)
  assert.equal(report.shotAction, 'pin')
  assert.deepEqual(report.bounds, physical)
  const pin = surface(report.pinId)
  await checkPinGeometry(pin, logical, { width: 336, height: 192 })
  assert.ok(await evaluate(pin, () => !document.querySelector('#status').hidden && !document.querySelector('.pin-word')))
  setBackgroundNonInteractive(scope, true)
  assert.ok(await evaluate(sentinel, () => window.fixture.addText()))
  await until('识别文字未补入贴图', () => evaluate(pin, () => document.querySelector('#status').hidden
    && document.body.dataset.selecting === 'true' && document.querySelector('.pin-word')?.textContent === '文字'))
  assert.deepEqual(await rectangle(pin, '.pin-word'), { x: 24, y: 20, width: 60, height: 16 })
  await checkPinGeometry(pin, logical, { width: 336, height: 192 })
  await closePin(pin)

  const small = await start('small-pin')
  await checkPinGeometry(small, { x: 444, y: 296, width: 36, height: 24 }, { width: 72, height: 48 })
  await closePin(small)
}

async function checkStream(mode) {
  const win = await selection(mode)
  setBackgroundNonInteractive(scope, true)
  assert.ok(isNonInteractive(scope))
  for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Enter' })
  const report = await until(`${mode} 未完成交接`, state => state.frameId && state.passiveId === state.frameId
    && state.states.includes(mode === 'record' ? 'recording' : 'running') && state)
  assert.equal(report.captures, 0)
  assert.deepEqual(report.bounds, physical)
  assert.equal(surface(report.frameId), win)
  assert.deepEqual(await rectangle(win, '#selection'), logical)
  assert.equal(win.isFocused(), false)
  assert.ok(await evaluate(win, recording => document.body.dataset.frame === 'true'
    && (document.body.dataset.recording === 'true') === recording && document.querySelector('#tools-confirm').hidden
    && getComputedStyle(document.querySelector('#selection')).boxShadow.includes('inset'), mode === 'record'))
  const bar = page('bar')
  assert.ok(bar.isFocused())
  assert.deepEqual(bar.getContentBounds(), { x: display.bounds.x + 14, y: display.bounds.y + 202, width: 344, height: 60 })
  assert.deepEqual(await evaluate(bar, () => window.mediaRequest), { calls: 1, focused: true, audio: false })
  const crop = await evaluate(bar, () => {
    const canvas = document.querySelector('#crop')
    const context = canvas.getContext('2d')
    return { width: canvas.width, height: canvas.height, left: [...context.getImageData(8, 8, 1, 1).data],
      right: [...context.getImageData(216, 120, 1, 1).data] }
  })
  assert.equal(crop.width, 224)
  assert.equal(crop.height, 128)
  assert.ok(crop.left[1] > 160 && crop.right[2] > 160, '视频裁剪偏离选区')
  if (mode === 'record') {
    await pause(350)
    await click(bar, '#pause')
    await until('暂停未生效', state => state.states.at(-1) === 'paused')
    await click(bar, '#resume')
    await until('继续未生效', state => state.states.at(-1) === 'recording')
    await pause(300)
  } else {
    const size = 9 * 1024 * 1024
    await evaluate(bar, padEncodedPng, size, crc32(Buffer.alloc(size), crc32('enSt')))
  }
  await click(bar, '#stop')
  const saved = await until(`${mode} 未完成保存`, state => state.done && state)
  assert.equal(saved.file.source, mode)
  assert.equal(saved.file.width, 224)
  assert.ok(saved.file.bytes > 0 && saved.file.height >= 128)
  if (mode === 'longshot') assert.ok(saved.file.bytes > 9 * 1024 * 1024 && saved.pixels.length === 3)
  assert.deepEqual(saved.header, mode === 'record' ? [26, 69, 223, 163] : [137, 80, 78, 71])
  await cleanupCheck()
}

async function run() {
  sentinel = new BrowserWindow({ width: 480, height: 320, frame: false, show: false, resizable: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      preload: join(__dirname, 'owner.cjs'), partition: 'screen-shortcut-owner' } })
  sentinel.webContents.session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('data:') }))
  scope = createRuntimeScope({ pluginId, wcId: sentinel.webContents.id, generation: 1 })
  setActivationContext(scope, 'command')
  setBackgroundNonInteractive(scope, true)
  connectOwner()
  await sentinel.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><title>eNest Screen Fixture</title><body style="margin:0;background:#1e2733"><canvas width="720" height="480" style="width:480px;height:320px;display:block"></canvas>'))
  source = await evaluate(sentinel, () => window.fixture.image())
  sentinel.show()
  display.bounds = sentinel.getContentBounds()
  assert.equal(display.bounds.width, 480)
  assert.equal(display.bounds.height, 320)
  display.workArea = { x: display.bounds.x + 8, y: display.bounds.y + 12, width: 464, height: 296 }
  await assert.rejects(runHostRpc(scope, () => openAuxiliaryWindow(pluginId, {
    entry: 'assets/vendor/screen-assistant/frame.html', displayId: display.id,
    placement: 'display', focus: false, interaction: 'passthrough'
  })), { code: 'interaction-required' })
  await checkImage()
  await checkPin()
  await checkFullscreen()
  await start('record')
  assert.equal(typeof keys.get('Escape'), 'function')
  keys.get('Escape')()
  await until('未聚焦时退出键未关闭选区', state => state.done && state.cancelled)
  assert.ok(sentinel.isFocused())
  await cleanupCheck()
  const cancelled = await start('record')
  await focus(cancelled)
  await click(cancelled, '#exit')
  await until('取消未关闭选区', state => state.done && state.cancelled)
  await cleanupCheck()
  await checkStream('record')
  await checkStream('longshot')
  const frame = await start('frame')
  assert.deepEqual(await rectangle(frame, '#sel'), { x: 0, y: 0, width: 480, height: 320 })
  assert.ok(await evaluate(frame, () => document.querySelector('#rec').hidden && getComputedStyle(document.querySelector('#sel')).boxShadow.includes('inset')))
  closeAuxiliaryWindow(pluginId, (await evaluate(sentinel, () => window.fixture.read())).frameId)
  await cleanupCheck()
  await scope.dispose()
  assert.deepEqual(scope.failures, [])
  const features = app.getGPUFeatureStatus()
  console.log(`Rendering: Electron ${process.versions.electron}, ${process.platform} ${process.arch}, acceleration=${app.isHardwareAccelerationEnabled()}, compositing=${features.gpu_compositing}, rasterization=${features.rasterization}`)
  writeFileSync(join(__dirname, 'result'), 'passed')
}

app.whenReady().then(run).then(() => app.exit(0), error => {
  console.error(error)
  disposeAuxiliaryWindows()
  app.exit(1)
})
