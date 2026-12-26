/**
 * 为托盘卡片页面发布受限入口、资源与桥脚本；每张卡片一份授权，随面板会话发放与撤销。
 *
 * 卡片页面运行在不可信的沙箱框里：只能读自己入口目录内的静态文件，不能联网、不能开子框、
 * 不能拿到任何 IPC。与宿主的全部通信只经一座桥脚本（没有 IPC 能力），父页面逐条校验动作。
 * 授权键是随机数，只对「已安装、已启用、构建修订未变」的那张卡片有效，面板收起即作废。
 */
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { dirname, extname, sep } from 'node:path'
import type { Session, WebContents, WebFrameMain } from 'electron'
import { isPluginAssetPath } from '@shared/plugin/contract'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { createPluginFileResolver } from '@main/plugin/pluginPaths'
import { logWarn } from '@main/logs/logService'
import { TRAY_CARD_BRIDGE_FILE, TRAY_CARD_BRIDGE_SOURCE, TRAY_CARD_PROTOCOL } from './trayCardBridge'

const ORIGIN = `${TRAY_CARD_PROTOCOL}://card`
const MAX_BYTES = 4 * 1024 * 1024
/** 路径段里不允许出现这些名字：它们指向清单、后端或依赖，不是卡片可读的公开资源。 */
const BLOCKED_SEGMENTS = ['backend', 'node_modules', 'runtime']
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf'
}
/** 卡片不播放音视频、不跑 Worker；数据只经桥到达。 */
const CSP = `default-src 'none'; script-src ${ORIGIN}; script-src-attr 'none'; style-src ${ORIGIN} 'unsafe-inline'; img-src ${ORIGIN} data:; font-src ${ORIGIN} data:; connect-src 'none'; media-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts`
const HEADERS = {
  'Content-Security-Policy': CSP,
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-DNS-Prefetch-Control': 'off',
  'Cache-Control': 'no-store',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=(), clipboard-write=(), usb=(), serial=(), hid=(), payment=(), fullscreen=()'
}

/** 一张卡片的有效授权：来源、包根、入口与可读目录都由宿主绑定。 */
export interface CardGrant {
  key: string
  pluginId: string
  cardId: string
  signature: string
  /** 清单里声明的入口路径（包内相对路径）；只有它能作为 HTML 入口被请求。 */
  entry: string
  /** 插件根目录（源码模式下是源码目录，不是产物目录）。 */
  rootInput: string
  /** 同一授权范围内只解析一次包根。每个资源仍逐段拒绝符号链接并检查目录边界。 */
  resolveFile: ReturnType<typeof createPluginFileResolver>
  /** 卡片入口文件在磁盘上的物理路径；可读范围以它所在目录为准。 */
  entryFile: string
  /** 入口所在目录；卡片只能读这一层及以下的文件。 */
  scope: string
}

const grants = new Map<string, CardGrant>()
const installedSessions = new WeakSet<Session>()
/** 面板控制器的请求过滤策略：只放行它自己发起的卡片子框。 */
interface PanelPolicy {
  contents: WebContents
  isActive: () => boolean
  gesture?: { key: string; at: number }
}
const policies = new Map<number, PanelPolicy>()

function safePath(path: string): boolean {
  return path.length <= 512 && !['plugin.json', 'package.json', 'package-lock.json'].includes(path.toLowerCase())
    && isPluginAssetPath(path) && path.split('/').every(part => !BLOCKED_SEGMENTS.includes(part.toLowerCase()))
}

/** 入口所在目录；卡片页面的同目录脚本与样式按相对路径引用。 */
function entryScope(entry: string): string {
  const index = entry.lastIndexOf('/')
  return index > 0 ? entry.slice(0, index) : ''
}

/** 重新核对声明与构建；返回值变了说明插件被停用、升级或改了清单，旧授权作废。 */
function currentDeclaration(pluginId: string, cardId: string): { entry: string; rootInput: string; source: boolean; signature: string } | null {
  try {
    const declared = pluginRegistry.getManifest(pluginId)?.contributes?.trayCards?.filter(card => card.id === cardId).at(-1)
    const rootInput = pluginRegistry.getRootPath(pluginId)
    // 本地清单和包根只来自安装或开发注册表，远程市场条目不提供两者。
    if (!pluginRegistry.isEnabled(pluginId) || !declared || !rootInput) return null
    // 以当前清单为准重新校验入口，清单被改坏时不开授权。
    if (!safePath(declared.file) || !declared.file.startsWith('assets/') || extname(declared.file).toLowerCase() !== '.html') return null
    const source = pluginRegistry.isDevSource(pluginId)
    const signature = JSON.stringify([pluginId, cardId, declared.file, rootInput, source, pluginRegistry.getBuildRevision(pluginId)])
    return { entry: declared.file, rootInput, source, signature }
  } catch { return null }
}

function liveGrant(key: string): CardGrant | null {
  const grant = grants.get(key)
  if (!grant) return null
  const current = currentDeclaration(grant.pluginId, grant.cardId)
  if (!current || current.signature !== grant.signature) { grants.delete(key); return null }
  return grant
}

function entryUrl(key: string, path: string): string {
  return `${ORIGIN}/${key}/${path.split('/').map(encodeURIComponent).join('/')}`
}

function parseResourceUrl(raw: string): { key: string; path: string } | null {
  try {
    if (raw.length > 8192 || /[\\\u0000-\u0020\u007f]/.test(raw)) return null
    const url = new URL(raw)
    if (url.protocol !== `${TRAY_CARD_PROTOCOL}:` || url.hostname !== 'card' || url.port || url.username || url.password || url.search || url.hash || raw !== url.href) return null
    const parts = url.pathname.slice(1).split('/').map(part => decodeURIComponent(part))
    const [key, ...pathParts] = parts
    if (!/^[a-f0-9]{32}$/.test(key) || !pathParts.length || pathParts.some(part => /[/\\]/.test(part))) return null
    const path = pathParts.join('/')
    if (!safePath(path) || !MIME[extname(path).toLowerCase()]) return null
    if (url.href !== entryUrl(key, path)) return null
    return { key, path }
  } catch { return null }
}

/** 资源必须落在卡片入口所在目录内；桥脚本是唯一的例外。 */
function withinScope(grant: CardGrant, path: string): boolean {
  if (path === TRAY_CARD_BRIDGE_FILE) return true
  return grant.scope === '' || path.startsWith(`${grant.scope}/`)
}

/**
 * 把包内路径换成磁盘位置，并确认它落在允许的目录里。
 *
 * 路径换算交给宿主的 resolvePluginFile：源码模式下包内 assets/ 位于源码目录的 public/ 下，
 * 产物模式下位于安装目录的 assets/ 下；它返回物理路径，同时拒绝符号链接和越界。这里再加一层：
 * 解析出来的文件必须和入口文件同在一个目录树下，越出就当作不存在。
 */
async function locateFile(grant: CardGrant, path: string): Promise<string | null> {
  if (!withinScope(grant, path)) return null
  const file = await grant.resolveFile(path)
  if (!file) return null
  // 前缀必须带分隔符，避免 /a/b 匹配到 /a/bc。
  const allowed = `${dirname(grant.entryFile)}${sep}`
  return file.startsWith(allowed) ? file : null
}

/** 读之前的检查：必须是大小受限的普通文件；符号链接与越界已由 resolvePluginFile 拒绝。 */
async function inspectFile(grant: CardGrant, path: string): Promise<{ path: string; info: Awaited<ReturnType<typeof stat>> } | null> {
  if (!safePath(path)) return null
  const candidate = await locateFile(grant, path)
  if (!candidate) return null
  try {
    const info = await stat(candidate)
    return info.isFile() && info.size <= MAX_BYTES ? { path: candidate, info } : null
  } catch { return null }
}

/**
 * 为一张卡片发放授权并返回隔离地址；入口不存在、插件不可用或已停用时返回 null。
 * 可见时刷新复用当前授权，收起后重新签发。
 */
export async function issueCardGrant(pluginId: string, cardId: string, current: () => boolean): Promise<{ key: string; url: string } | null> {
  const declared = currentDeclaration(pluginId, cardId)
  if (!declared) return null
  const existing = [...grants.values()].find(grant => grant.pluginId === pluginId && grant.cardId === cardId && grant.signature === declared.signature && grant.rootInput === declared.rootInput)
  if (existing) return { key: existing.key, url: entryUrl(existing.key, existing.entry) }
  try {
    // 入口文件的位置由宿主的换算函数给出；找不到就发不出授权，这张卡片不显示。
    const resolveFile = createPluginFileResolver(declared.rootInput, declared.source)
    const entryFile = await resolveFile(declared.entry)
    if (!current()) return null
    if (!entryFile) {
      logWarn('tray', `card entry not found: ${pluginId}/${cardId} ${declared.entry} (source=${declared.source})`)
      return null
    }
    const latest = currentDeclaration(pluginId, cardId)
    if (!latest || latest.signature !== declared.signature) return null
    const key = randomBytes(16).toString('hex')
    const grant: CardGrant = { key, pluginId, cardId, signature: declared.signature, entry: declared.entry, rootInput: declared.rootInput, resolveFile, entryFile, scope: entryScope(declared.entry) }
    grants.set(key, grant)
    return { key, url: entryUrl(key, declared.entry) }
  } catch (error) {
    logWarn('tray', `card grant failed: ${pluginId}/${cardId}: ${String(error)}`)
    return null
  }
}

/** 授权键对应的来源插件与卡片；键失效时返回 null。 */
export function resolveCardGrant(key: string): { pluginId: string; cardId: string } | null {
  const grant = liveGrant(key)
  return grant ? { pluginId: grant.pluginId, cardId: grant.cardId } : null
}

/** 清单刷新只保留仍在显示的卡片；收起时全部撤销。 */
export function revokeCardGrants(retained?: ReadonlySet<string>): void {
  for (const key of grants.keys()) if (!retained?.has(key)) grants.delete(key)
}

async function readResource(grant: CardGrant, path: string): Promise<Uint8Array | null> {
  const inspected = await inspectFile(grant, path)
  if (!inspected) return null
  const file = await open(inspected.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const before = await file.stat(), expected = inspected.info
    if (!before.isFile() || before.size > MAX_BYTES || before.dev !== expected.dev || before.ino !== expected.ino || before.size !== expected.size) return null
    const bytes = new Uint8Array(before.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const read = await file.read(bytes, offset, bytes.length - offset, offset)
      if (!read.bytesRead) break
      offset += read.bytesRead
    }
    const after = await file.stat(), checked = await inspectFile(grant, path)
    if (offset !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs
      || !checked || checked.info.dev !== before.dev || checked.info.ino !== before.ino) return null
    return bytes.subarray(0, offset)
  } finally { await file.close() }
}

function response(request: Request, status: number, body: Uint8Array | string | null, mime = 'text/plain; charset=utf-8'): Response {
  return new Response(request.method === 'HEAD' ? null : body, { status, headers: {
    ...HEADERS, 'Content-Type': mime, ...(body === null ? {} : { 'Content-Length': String(typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength) })
  } })
}

async function handleCardResource(request: Request): Promise<Response> {
  try {
    const resource = cardResource(request.url)
    if (!resource) return response(request, 403, 'forbidden')
    const { grant, path } = resource
    if (!['GET', 'HEAD'].includes(request.method)) return response(request, 405, 'method not allowed')
    // 入口文件被删掉（插件升级、卸载）后这份授权作废；签名校验会拦住升级，这里再确认文件还在原处。
    if (await realpath(grant.entryFile).catch(() => null) !== grant.entryFile || liveGrant(grant.key) !== grant) return response(request, 403, 'retired')
    if (path === TRAY_CARD_BRIDGE_FILE) return response(request, 200, TRAY_CARD_BRIDGE_SOURCE, MIME['.js'])
    const bytes = await readResource(grant, path)
    if (!bytes || liveGrant(grant.key) !== grant) return response(request, 403, 'forbidden')
    if (path === grant.entry) {
      // 先于页面脚本运行的外部桥；不往作者控制的 head 里插内联代码。
      const html = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '')
      const bridge = `<script src="${entryUrl(grant.key, TRAY_CARD_BRIDGE_FILE)}"></script>`
      const doctype = /^\s*<!doctype\s+html\s*>/i.exec(html)
      const prefix = doctype ? `${doctype[0]}\n` : '<!doctype html>\n'
      return response(request, 200, new TextEncoder().encode(`${prefix}${bridge}\n${doctype ? html.slice(doctype[0].length) : html}`), MIME['.html'])
    }
    return response(request, 200, bytes, MIME[extname(path).toLowerCase()])
  } catch { return response(request, 403, 'forbidden') }
}

function sameFrame(a: WebFrameMain | null | undefined, b: WebFrameMain | null | undefined): boolean {
  try { return !!a && !!b && !a.isDestroyed() && !b.isDestroyed() && a.frameTreeNodeId === b.frameTreeNodeId }
  catch { return false }
}

/** Electron 在请求层可能保留或去掉导航片段。只有授权入口能带代次，文件路径永远不含片段。 */
function cardResource(url: string): { grant: CardGrant; path: string; entry: boolean; generation?: string } | null {
  const frame = /^([^#]+)#generation=([A-Za-z0-9_-]{16,160})$/.exec(url)
  const parsed = parseResourceUrl(frame?.[1] ?? url)
  const grant = parsed && liveGrant(parsed.key)
  if (!parsed || !grant || !withinScope(grant, parsed.path)) return null
  const entry = parsed.path === grant.entry
  if (!entry && (frame || extname(parsed.path).toLowerCase() === '.html')) return null
  return { grant, path: parsed.path, entry, generation: frame?.[2] }
}

/** 面板主框的直接子框，且地址是某张有效卡片的入口。 */
function directCardKey(policy: { contents: WebContents }, frame: WebFrameMain | null | undefined): string | null {
  try {
    if (!frame || frame.detached || !sameFrame(frame.parent, policy.contents.mainFrame)) return null
    const resource = cardResource(frame.url)
    return resource?.generation ? resource.grant.key : null
  } catch { return null }
}

function allowRequest(policy: { contents: WebContents }, details: Electron.OnBeforeRequestListenerDetails): boolean {
  const frame = details.frame, main = policy.contents.mainFrame
  if (!frame || frame.detached || frame.isDestroyed() || !sameFrame(frame.top, main)) return false
  // 子框导航时 Electron 报的发起框可能是主框，也可能是正在创建的子框自己，两种都认。
  if (details.resourceType === 'subFrame') {
    return details.method === 'GET' && (sameFrame(frame, main) || sameFrame(frame.parent, main)) && cardResource(details.url)?.entry === true
  }
  if (sameFrame(frame, main)) return !details.url.startsWith(`${TRAY_CARD_PROTOCOL}:`)
  const owner = directCardKey(policy, frame)
  if (!owner || !['GET', 'HEAD'].includes(details.method)) return false
  if (details.url.startsWith('data:')) return details.resourceType === 'image' || details.resourceType === 'font'
  const resource = cardResource(details.url)
  if (!resource || resource.entry || resource.grant.key !== owner) return false
  const mime = MIME[extname(resource.path).toLowerCase()]
  if (details.resourceType === 'script') return mime === MIME['.js'] || mime === MIME['.mjs']
  if (details.resourceType === 'stylesheet') return mime === MIME['.css']
  if (details.resourceType === 'image') return mime.startsWith('image/')
  if (details.resourceType === 'font') return mime.startsWith('font/')
  return false
}

export function registerTrayCardProtocolForSession(ses: Session): void {
  if (installedSessions.has(ses)) return
  ses.protocol.handle(TRAY_CARD_PROTOCOL, handleCardResource)
  ses.webRequest.onBeforeRequest((details, callback) => {
    const id = details.webContentsId ?? details.webContents?.id
    const policy = id === undefined ? undefined : policies.get(id)
    try {
      // 没有登记策略的页面访问本协议一律取消：授权键不能变成别的页面的通行证。
      callback({ cancel: policy ? !allowRequest(policy, details) : details.url.startsWith(`${TRAY_CARD_PROTOCOL}:`) })
    } catch { callback({ cancel: true }) }
  })
  ses.on('will-download', (event, _item, contents) => {
    if (contents && policies.has(contents.id)) event.preventDefault()
  })
  installedSessions.add(ses)
}

/** 装载面板渲染页之前调用；isActive 必须反映原生窗口的可见与聚焦状态。 */
export function registerTrayPanelWebContentsPolicy(contents: WebContents, isActive: () => boolean,
  sortGesture: (input: Electron.MouseInputEvent) => boolean): void {
  if (policies.has(contents.id)) return
  registerTrayCardProtocolForSession(contents.session)
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  const policy: PanelPolicy = { contents, isActive }
  policies.set(contents.id, policy)
  const allowedNavigation = (details: Electron.WebContentsWillFrameNavigateEventParams): boolean => {
    if (details.isMainFrame) return !details.initiator || sameFrame(details.initiator, contents.mainFrame)
    try {
      // will-frame-navigate 触发时 frame.url 还是旧地址，目标地址只能看 details.url。
      return !!details.frame && sameFrame(details.frame.parent, contents.mainFrame) && !!cardResource(details.url)?.generation
    } catch { return false }
  }
  contents.on('will-frame-navigate', details => { if (!allowedNavigation(details)) details.preventDefault() })
  contents.on('will-redirect', details => { if (!allowedNavigation(details)) details.preventDefault() })
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // 脚本自动调用 open 不能唤起主窗。只认原生输入，按获得焦点的直接子框绑定一次打开资格。
  const markGesture = (): void => {
    const key = isActive() && directCardKey(policy, contents.focusedFrame)
    policy.gesture = key ? { key, at: performance.now() } : undefined
  }
  contents.on('before-mouse-event', (_event, mouse) => {
    if (mouse.type === 'mouseDown') policy.gesture = undefined
    if (sortGesture(mouse)) { policy.gesture = undefined; return }
    if (mouse.button === 'left' && mouse.type === 'mouseUp') markGesture()
  })
  contents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && !input.isAutoRepeat && !input.isComposing && ['Enter', ' ', 'Space'].includes(input.key)) markGesture()
  })
  contents.on('blur', () => { policy.gesture = undefined })
  contents.once('destroyed', () => { policies.delete(contents.id) })
}

/** 手势只能由获得输入的那一张卡片使用一次，切换窗口或会话即失效。 */
export function consumeCardGesture(key: string): boolean {
  for (const policy of policies.values()) {
    const gesture = policy.gesture
    if (gesture?.key !== key) continue
    policy.gesture = undefined
    return performance.now() - gesture.at <= 1000 && policy.isActive() && directCardKey(policy, policy.contents.focusedFrame) === key
  }
  return false
}
