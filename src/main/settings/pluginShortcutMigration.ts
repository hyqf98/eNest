/** 将旧启动设置中的 hotkey 幂等拆到快捷键绑定；缺失或失败的插件仍留给用户修复。 */
import type { PluginLaunchSettings } from '@shared/types/plugin/launchSettings'
import type { PluginShortcutBinding } from '@shared/types/shortcuts'

export function migratePluginShortcuts(launch: PluginLaunchSettings = {}, stored: unknown = []): {
  pluginLaunch: PluginLaunchSettings
  pluginShortcuts: PluginShortcutBinding[]
  migrated: boolean
} {
  const pluginLaunch = structuredClone(launch)
  const pluginShortcuts: PluginShortcutBinding[] = []
  const ids = new Set<string>()
  for (const raw of Array.isArray(stored) ? stored : []) {
    const item = raw as Record<string, unknown>
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id
      || typeof item.pluginId !== 'string' || !item.pluginId || typeof item.accelerator !== 'string') continue
    if (ids.has(item.id)) continue
    ids.add(item.id)
    const enabled = item.enabled !== false
    const declared = item.origin === 'manifest' && item.id.startsWith(`${item.pluginId}:`)
    pluginShortcuts.push({ id: item.id, pluginId: item.pluginId, accelerator: item.accelerator,
      mode: item.mode === 'shell' ? 'shell' : 'quick', enabled,
      ...(declared ? { origin: 'manifest' } : {}),
      ...(declared && typeof item.code === 'string' ? { code: item.code } : {}),
      ...(declared && (item.streamMode === 'select-stream' || item.streamMode === 'stream') ? { streamMode: item.streamMode } : {}),
      // A disabled binding must not keep swallowing another app's chord on the next launch.
      ...(enabled && item.forced === true ? { forced: true } : {}) })
  }
  let migrated = false
  for (const [pluginId, config] of Object.entries(pluginLaunch)) {
    if (!config || typeof config !== 'object' || !Object.hasOwn(config, 'hotkey')) continue
    const accelerator = typeof config.hotkey === 'string' ? config.hotkey.trim() : ''
    const id = `legacy:${encodeURIComponent(pluginId)}`
    if (accelerator && !ids.has(id)) {
      pluginShortcuts.push({ id, pluginId, accelerator, mode: config.mode === 'shell' ? 'shell' : 'quick', enabled: true })
      ids.add(id)
    }
    delete config.hotkey
    migrated = true
  }
  return { pluginLaunch, pluginShortcuts, migrated }
}
