/** 原生选择并激活声明过的小组件，无需呈现目标插件的工作台。 */
import { Menu, screen, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { pluginHost, type McpRuntime } from '@main/plugin/PluginHost'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { hasNativeInteraction, trackNativeInteraction } from '@main/plugin/pluginInteractionPolicy'
import { settingsStore } from '@main/settings/SettingsStore'
import type { WidgetActivationPayload, WidgetPlacement, WidgetPlacementResult } from '@shared/types/auxiliary'
import type { DesktopDipBounds } from '@shared/types/plugin/screen'
import { commandOutcome, invokePluginActivation } from './pluginActivation'

const placementKeys = ['x', 'y', 'width', 'height'] as const
const minSize = { width: 80, height: 60 }

function intersect(bounds: DesktopDipBounds, area: DesktopDipBounds): DesktopDipBounds {
  const x = Math.ceil(Math.max(bounds.x, area.x)), y = Math.ceil(Math.max(bounds.y, area.y))
  return { x, y, width: Math.floor(Math.min(bounds.x + bounds.width, area.x + area.width)) - x,
    height: Math.floor(Math.min(bounds.y + bounds.height, area.y + area.height)) - y }
}

export function readWidgetRect(value: unknown): DesktopDipBounds {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== placementKeys.length) throw new Error('小组件范围无效')
  const rect = value as DesktopDipBounds
  if (!placementKeys.every(key => Object.hasOwn(rect, key) && Number.isFinite(rect[key])) || rect.width <= 0 || rect.height <= 0
    || !Number.isFinite(rect.x + rect.width) || !Number.isFinite(rect.y + rect.height)) throw new Error('小组件范围无效')
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
}

export function resolveWidgetPlacement(content: DesktopDipBounds, rect: DesktopDipBounds): WidgetPlacement {
  const viewport = intersect(rect, { x: 0, y: 0, width: content.width, height: content.height })
  if (viewport.width < minSize.width || viewport.height < minSize.height) throw new Error('请在可见窗口内框选至少 80 × 60 的小组件范围')
  const absolute = { ...viewport, x: content.x + viewport.x, y: content.y + viewport.y }
  let selection: WidgetPlacement | undefined
  for (const display of screen.getAllDisplays()) {
    const bounds = intersect(absolute, display.workArea)
    if (bounds.width < minSize.width || bounds.height < minSize.height) continue
    if (!selection || bounds.width * bounds.height > selection.bounds.width * selection.bounds.height) selection = { displayId: display.id, bounds }
  }
  if (!selection) throw new Error('小组件范围必须在显示器的可用工作区内')
  return selection
}

interface Choice { pluginId: string; code: string; label: string; build: string; runtime: McpRuntime | null }
function selectWidget(parent: BrowserWindow, choices: Choice[], signal: AbortSignal): Promise<Choice | undefined> {
  const english = settingsStore.getLocale() === 'en-US'
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (choice?: Choice): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', cancel)
      resolve(choice)
    }
    const cancel = (): void => { finish(); if (!parent.isDestroyed()) menu.closePopup(parent) }
    const label = (value: string) => Array.from(value.replace(/[\p{Cc}\u2028\u2029]/gu, ' ').replaceAll('&', '&&')).slice(0, 140).join('')
    const rows: MenuItemConstructorOptions[] = choices.map(choice => ({ label: label(choice.label), click: () => finish(choice) }))
    const groups = rows.length <= 32 ? rows : Array.from({ length: Math.ceil(rows.length / 32) }, (_, index): MenuItemConstructorOptions => {
      const start = index * 32, end = Math.min(start + 32, rows.length)
      return { label: `${start + 1}–${end}`, submenu: rows.slice(start, end) }
    })
    const menu = Menu.buildFromTemplate([
      { label: english ? 'Choose a widget to place' : '选择要放入选区的小组件', enabled: false }, { type: 'separator' }, ...groups
    ])
    if (signal.aborted) { finish(); return }
    signal.addEventListener('abort', cancel, { once: true })
    try { menu.popup({ window: parent, callback: () => finish() }) }
    catch (error) { signal.removeEventListener('abort', cancel); reject(error) }
  })
}

let choosing = false

export async function placePluginWidget(parent: BrowserWindow, ownerId: string, placement: WidgetPlacement,
  sourceCurrent: () => boolean, signal: AbortSignal): Promise<WidgetPlacementResult> {
  if (signal.aborted || !sourceCurrent()) return 'cancelled'
  if (choosing || hasNativeInteraction()) throw new Error('请先完成当前原生选择')
  const revision = pluginRegistry.getInstalledRevision()
  const choices = pluginRegistry.getInstalledDescriptors().filter(item => item.enabled && item.id !== ownerId).flatMap(item =>
    (item.manifest.features ?? []).filter(feature => feature.widget === true && feature.activation?.type === 'command').map(feature => ({
      pluginId: item.id, code: feature.code, label: `${feature.title ?? feature.code} · ${item.manifest.name}`,
      build: item.buildRevision, runtime: pluginHost.getMcpRuntime(item.id)
    }))).sort((left, right) => left.label.localeCompare(right.label))
  if (!choices.length) return 'unavailable'
  choosing = true
  try {
    const picker = new AbortController()
    const detach = pluginRegistry.onInstalledChanged(() => {
      if (pluginRegistry.getInstalledRevision() !== revision) picker.abort()
    })
    const choice = await trackNativeInteraction(selectWidget(parent, choices, AbortSignal.any([picker.signal, signal]))).finally(detach)
    if (!choice || signal.aborted || !sourceCurrent() || pluginRegistry.getInstalledRevision() !== revision) return 'cancelled'
    const guard = () => {
      if (signal.aborted || !sourceCurrent() || !pluginRegistry.isEnabled(choice.pluginId)
        || pluginRegistry.getBuildRevision(choice.pluginId) !== choice.build) return false
      const declared = pluginRegistry.getManifest(choice.pluginId)?.features?.find(feature => feature.code === choice.code)
      if (declared?.widget !== true || declared.activation?.type !== 'command') return false
      if (!choice.runtime) return true
      const runtime = pluginHost.getMcpRuntime(choice.pluginId)
      return runtime?.scope === choice.runtime.scope && runtime.documentEpoch === choice.runtime.documentEpoch
    }
    if (!guard()) return 'cancelled'
    const payload: WidgetActivationPayload = { widgetPlacement: placement }
    try {
      const outcome = commandOutcome(await invokePluginActivation(choice.pluginId, 'command', { reason: 'widget', code: choice.code, payload, widgetPlacement: placement, guard, signal }))
      if (!guard()) return 'cancelled'
      if (outcome.type !== 'done') throw new Error('小组件命令不能打开工作台')
      return 'placed'
    } catch {
      if (!guard()) return 'cancelled'
      throw new Error('未能确认小组件已打开，请检查目标插件的状态')
    }
  } finally { choosing = false }
}
