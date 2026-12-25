/** 设置页只选择场景，演示内容与持续时长由宿主给定，和插件的真实消息分开管理。 */
import type { DropletDemoScene, DropletLevel } from '@shared/types/droplet'

interface DemoMessage {
  title: string
  body: string
  level: DropletLevel
  durationMs: number
}

export interface DemoActivity {
  title: string
  durationMs: number
  indeterminate?: boolean
  completion?: string
}

interface Demo {
  messages: DemoMessage[]
  activities: DemoActivity[]
}

export function dropletDemo(scene: DropletDemoScene, locale: 'zh-CN' | 'en-US'): Demo | undefined {
  const en = locale === 'en-US'
  const message = (level: DropletLevel, title: string, body: string, durationMs = 2600): DemoMessage => ({ title, body, level, durationMs })
  switch (scene) {
    case 'message': return {
      messages: [message('success', en ? 'Export complete' : '导出完成', en ? 'Saved to Downloads' : '已保存到下载文件夹', 5000)],
      activities: []
    }
    case 'levels': return {
      messages: [
        message('info', en ? 'Sync started' : '正在同步', en ? 'Checking for changes' : '正在检查文件变动'),
        message('success', en ? 'Sync complete' : '同步完成', en ? '3 files updated' : '已更新 3 个文件'),
        message('warn', en ? 'Low disk space' : '磁盘空间不足', en ? 'Less than 1 GB remaining' : '可用空间不足 1 GB'),
        message('error', en ? 'Connection lost' : '连接中断', en ? 'Check your network and try again' : '请检查网络后重试')
      ], activities: []
    }
    case 'activity': return {
      messages: [], activities: [{ title: en ? 'Downloading update' : '正在下载更新包', durationMs: 8000, completion: en ? 'Download complete' : '下载完成' }]
    }
    case 'mixed': return {
      messages: [message('success', en ? 'Sync complete' : '同步完成', en ? '3 files uploaded' : '已上传 3 个文件', 4200)],
      activities: [
        { title: en ? 'Exporting video' : '正在导出视频', durationMs: 10000, completion: en ? 'Export complete' : '视频导出完成' },
        { title: en ? 'Uploading' : '正在上传', durationMs: 7000, indeterminate: true }
      ]
    }
    case 'long': return {
      messages: [message('info', en ? 'Export summary' : '导出报告', en
        ? '128 files were exported to Downloads. Four files changed since the previous export. The previous copies are still available in the original folder.'
        : '已将 128 个文件导出到下载文件夹。其中 4 个文件自上次导出后有更新，你可以在原文件夹中查看之前的版本。', 8500)],
      activities: []
    }
    case 'queue': return {
      messages: [
        message('info', en ? 'Preparing files' : '准备导出', en ? 'Checking 12 files' : '正在检查 12 个文件'),
        message('info', en ? 'Creating archive' : '正在打包', en ? 'Compressing 12 files' : '正在压缩 12 个文件'),
        message('success', en ? 'Archive ready' : '打包完成', en ? 'Saved to Downloads' : '压缩包已存入下载文件夹')
      ], activities: []
    }
  }
}
