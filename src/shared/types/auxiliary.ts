import type { DesktopDipBounds } from '@shared/types/plugin/screen'
import type { LocalFileHandle } from '@shared/types/local-files'

/** 所有者只将指定的已完成私有文件或后台图片委派给这一个窗口。 */
export interface AuxiliaryResource { key: string; kind: 'file' | 'backgroundImage'; id: string; name: string }

/** 辅助窗口加载不可信的插件包内资源，不因此获得完整插件 API。 */
export interface AuxiliaryOpen {
  entry: string
  data?: unknown
  title?: string
  bounds?: { x?: number; y?: number; width?: number; height?: number }
  /** overlay 是显示器内不抢焦点的原位浮层，按全局逻辑像素给出 bounds，不避开任务栏。 */
  placement?: 'window' | 'display' | 'top-edge' | 'overlay'
  acceptFileDrop?: boolean
  resources?: AuxiliaryResource[]
  displayId?: number
  visible?: boolean
  transparent?: boolean
  resizable?: boolean
  movable?: boolean
  alwaysOnTop?: boolean
  /** Default true. Passive restored surfaces must not steal desktop focus. */
  focus?: boolean
  /** Native mouse routing; CSS pointer-events cannot pass clicks to other apps. */
  interaction?: 'capture' | 'passthrough'
  /**
   * Exclude this surface from screen capture. Windows 10 2004+ uses
   * WDA_EXCLUDEFROMCAPTURE; macOS sets NSWindowSharingNone (ScreenCaptureKit
   * tools may still see it). Linux has no equivalent and ignores this flag.
   */
  contentProtection?: boolean
  /** 父窗口须属于同一运行实例，不能指向其他插件的窗口。 */
  parentWindowId?: string
  capture?: {
    displayId?: number
    withAudio?: boolean
    /**
     * 由调用方声明「打开后立刻取流」。只对紧随用户手势打开的 capture 窗口有效，
     * 且只放宽到「不需要窗口内的第二次点击」：宿主仍校验打开动作本身是亲手操作。
     * 用于选区页确认后直接开录，不再让用户点第二个「开始」。
     */
    autoStart?: boolean
  }
}
export interface AuxiliaryUpdate {
  resources?: AuxiliaryResource[]
  visible?: boolean
  focus?: boolean
  interaction?: 'capture' | 'passthrough'
  bounds?: { x?: number; y?: number; width?: number; height?: number }
}
export interface AuxiliaryWindowState {
  bounds: DesktopDipBounds
  viewportBounds?: DesktopDipBounds
  display: AuxiliaryContext['display']
  interaction: 'capture' | 'passthrough'
}
export interface AuxiliaryContext {
  edgeMode?: 'native' | 'window'
  windowId: string
  data: unknown
  display: DesktopDipBounds & { id: number; scaleFactor: number }
  viewportBounds?: DesktopDipBounds
  capture?: { withAudio: boolean }
}
export type AuxiliaryEvent =
  | { type: 'auxiliary.message'; windowId: string; data: unknown }
  | { type: 'auxiliary.closed'; windowId: string }
  | { type: 'auxiliary.changed'; windowId: string; state: AuxiliaryWindowState }
export interface AuxiliaryApi {
  open(options: AuxiliaryOpen): Promise<{ windowId: string }>
  send(windowId: string, data: unknown, options?: AuxiliaryUpdate): Promise<void>
  close(windowId: string): Promise<boolean>
  list(): Promise<Array<{ windowId: string; entry: string }>>
}
/** 交给原生选择所确认的命令；bounds 是该显示器上的绝对 DIP。 */
export interface WidgetPlacement { displayId: number; bounds: DesktopDipBounds }
export interface WidgetActivationPayload { widgetPlacement: WidgetPlacement }
export type WidgetPlacementResult = 'placed' | 'cancelled' | 'unavailable'
export interface AuxiliaryPageApi {
  /** 当前客户区的 DIP 矩形；只在原生用户点击或键盘激活期间调用。 */
  placeWidget(rect: DesktopDipBounds): Promise<WidgetPlacementResult>
  setHitRegions(regions: DesktopDipBounds[]): Promise<void>
  fromDrop(files?: File[]): Promise<LocalFileHandle[]>
  resourceUrl(key: string): string
  prepareDrag(key: string): Promise<void>
  startDrag(key: string): Promise<boolean>
  getContext(): Promise<AuxiliaryContext>
  onMessage(callback: (data: unknown) => void): () => void
  post(data: unknown): Promise<void>
  close(): Promise<void>
}
