/**
 * 插件数据导出：把选中的插件数据打包成一个 zip，由用户选择保存位置。
 *
 * 数据范围与同步快照一致：插件的 KV 存储加三个私有文件区（图片、输出文件、私有文档）。
 * 不含插件包本体、系统密钥库、权限授权与本机设置——那些要么能重装，要么属于本机状态。
 *
 * 为什么不直接复用同步快照的 16 MiB 上限：那份限制是为了单个 GitHub 提交的大小，
 * 本地备份没有这个约束，所以这里放宽到单独的上限，超限时明确报错而不是静默截断。
 * 只设单个插件的大小上限，不设条目数与整包总量：本地备份由用户自己决定导多少。
 *
 * 包结构：
 *   manifest.json              导出说明：版本、时间、包含的插件列表
 *   plugins/<id>/snapshot.json 每个插件的完整数据（format 与同步快照一致）
 */
import { app } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { logWarn } from '@main/logs/logService'
import { pluginRegistry } from '@main/plugin/PluginRegistry'
import { readSnapshot, type PluginSnapshot } from '@main/plugin/portablePluginData'
import { readPluginSource } from '@main/plugin/pluginSourceStore'
import type { PluginDataExportResult } from '@shared/types/appData'

/** 单个插件导出上限：比同步的 16 MiB 宽松，本地备份常见带图片与输出文件。 */
export const EXPORT_PLUGIN_LIMIT = 256 * 1024 * 1024

/** 保存对话框里预填的文件名。 */
export function defaultPluginDataArchiveName(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `eNest-插件数据-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.zip`
}

/**
 * 导出一个或多个插件的数据到指定 zip 路径。
 * 单个插件失败不影响其它插件，失败原因带回调用方在界面展示。
 */
export async function exportPluginData(pluginIds: string[], archivePath: string): Promise<PluginDataExportResult> {
  const { default: AdmZip } = await import('adm-zip')
  const installed = new Map(pluginRegistry.getInstalledDescriptors().map(item => [item.id, item]))
  const zip = new AdmZip()
  const exported: string[] = []
  const failed: Record<string, string> = {}
  let entries = 0
  for (const pluginId of pluginIds) {
    // 只导出已安装插件：没有安装就没有可读的数据，也没有可对上的业务含义。
    if (!installed.has(pluginId)) { failed[pluginId] = '本机未安装该插件'; continue }
    try {
      // 来源一并写进快照：将来若做导入，能据此判断要不要先装插件。
      const source = await readPluginSource(pluginId)
      // 用导出自己的上限读取，不受同步的 16 MiB 限制。
      const snapshot = await readSnapshot(pluginId, () => {}, source ?? null, EXPORT_PLUGIN_LIMIT)
      zip.addFile(`plugins/${pluginId}/snapshot.json`, encodeSnapshotWithin(snapshot))
      exported.push(pluginId)
      entries += snapshot.storage.length + snapshot.files.length
    } catch (error) {
      failed[pluginId] = error instanceof Error ? error.message : String(error)
      logWarn('plugin-export', `export ${pluginId} failed: ${failed[pluginId]}`)
    }
  }
  if (!exported.length) return { cancelled: false, failed, exported: [], entries: 0 }
  zip.addFile('manifest.json', Buffer.from(JSON.stringify({
    format: 'enest.plugin-data-export/v1',
    appVersion: app.getVersion(),
    exportedAt: new Date().toISOString(),
    // 只写插件 id 与版本：导出包可能被转发，不写本机路径或账号信息。
    plugins: exported.map(id => ({ pluginId: id, version: installed.get(id)!.manifest.version })),
  }, null, 2) + '\n', 'utf8'))
  await mkdir(dirname(archivePath), { recursive: true })
  await writeFile(archivePath, await zip.toBufferPromise(), { mode: 0o600 })
  return { cancelled: false, archivePath, exported, failed, entries }
}

/**
 * 与 encodeSnapshot 相同，但用导出自己的上限。
 * encodeSnapshot 内部写死了同步上限，本地备份需要更大的额度，这里单独判断。
 */
function encodeSnapshotWithin(snapshot: PluginSnapshot): Buffer {
  const bytes = Buffer.from(JSON.stringify(snapshot))
  if (bytes.length > EXPORT_PLUGIN_LIMIT) throw new Error(`插件数据超过 ${Math.round(EXPORT_PLUGIN_LIMIT / 1048576)} MiB，未导出`)
  return bytes
}
