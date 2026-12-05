/** 分别读写数据根引导锚点和 SQLite 设置行；兼容旧全量设置文件但不继续把全量写回锚点。 */
import { existsSync, renameSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { getDefaultSettingsPath } from '@main/paths/pathsService'
import { kvStore } from '@main/db/sqliteService'
import type { SettingsData } from './SettingsStore'

const SETTINGS_ROW_KEY = 'app'

export function writeSettingsFile(data: SettingsData | { general?: { dataRoot: string } }): void {
  const file = anchorPath()
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8')
  renameSync(tmp, file)
}

function anchorPath(): string {
  return getDefaultSettingsPath()
}

/** 锚点（或旧版全量文件）里除 dataRoot 外是否还有实质内容 */
export function isLegacyFullSettings(raw: Partial<SettingsData> | null): boolean {
  if (!raw) return false
  if (raw.theme !== undefined) return true
  if (raw.plugins !== undefined && Object.keys(raw.plugins).length > 0) return true
  if (raw.pluginLaunch !== undefined || raw.pluginShortcuts !== undefined) return true
  if (Array.isArray(raw.panels) && raw.panels.length > 0) return true
  const generalKeys = Object.keys(raw.general ?? {})
  return generalKeys.some((k) => k !== 'dataRoot')
}

/** 写引导锚点：只含 dataRoot（为空时写空对象占位，避免误判为旧版全量） */
export function writeAnchor(dataRoot: string | null | undefined): void {
  try {
    writeSettingsFile(dataRoot ? { general: { dataRoot } } : {})
  } catch (err) {
    console.error('[enest] settings anchor write failed', err)
  }
}

/** 读锚点 / 旧版全量文件；损坏或不存在返回 null */
export function readAnchorOrLegacy(): Partial<SettingsData> | null {
  const file = anchorPath()
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf-8')) as Partial<SettingsData>
  } catch {
    return null
  }
}

/** 确保 settings 表存在并读取行；库不可用返回 null */
export function readSettingsRow(): Partial<SettingsData> | null {
  const db = kvStore.getDatabase()
  if (!db) return null
  try {
    db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    const row = db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(SETTINGS_ROW_KEY) as { value: string } | undefined
    if (!row) return null
    return JSON.parse(row.value) as Partial<SettingsData>
  } catch (err) {
    console.error('[enest] settings row read failed', err)
    return null
  }
}

/** upsert 设置行；库不可用返回 false */
export function writeSettingsRow(data: SettingsData): boolean {
  const db = kvStore.getDatabase()
  if (!db) return false
  try {
    db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ' +
        'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(SETTINGS_ROW_KEY, JSON.stringify(data))
    return true
  } catch (err) {
    console.error('[enest] settings row write failed', err)
    return false
  }
}
