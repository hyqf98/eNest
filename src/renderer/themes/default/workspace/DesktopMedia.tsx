// 主题插图只用于大幅展示。图标和真实预览始终来自目录允许访问的资源槽。
import { useState, type CSSProperties } from 'react'
import { PluginIcon } from '@renderer/components/PluginIcon'
import type { DesktopPlugin } from './desktop'
import clipboard from '@renderer/themes/default/workspace/art/clipboard.webp?url'
import checklist from '@renderer/themes/default/workspace/art/checklist.webp?url'
import timer from '@renderer/themes/default/workspace/art/timer.webp?url'
import note from '@renderer/themes/default/workspace/art/note.webp?url'
import palette from '@renderer/themes/default/workspace/art/palette.webp?url'
import drawing from '@renderer/themes/default/workspace/art/drawing.webp?url'
import film from '@renderer/themes/default/workspace/art/film.webp?url'
import landscape from '@renderer/themes/default/workspace/art/landscape.webp?url'
import database from '@renderer/themes/default/workspace/art/database.webp?url'

const artwork = { clipboard, checklist, timer, note, palette, drawing, film, landscape, database }

/** 只有操作入口显示启动环。外环和图标并排渲染，避免被图片圆角裁掉或一起倒映。 */
export function DesktopIcon({ plugin, launchTarget = false }: { plugin: DesktopPlugin; launchTarget?: boolean }) {
  const glyph = Array.from(plugin.glyph.trim() || plugin.name)[0]
  return <>
    <PluginIcon key={[plugin.id, plugin.version, plugin.installed].join('|')} className="desktop-icon" src={plugin.icon} glyph={glyph}
      style={{ '--plugin-tint': plugin.tint } as CSSProperties} />
    {launchTarget && plugin.launching && <span className="enest-launching" aria-hidden="true" />}
  </>
}

export function DesktopArt({ plugin }: { plugin: DesktopPlugin }) {
  if (plugin.illustration) return <img className="desktop-art" src={artwork[plugin.illustration]} decoding="async" draggable={false} alt="" />
  return <span className="desktop-art-mark"><DesktopIcon plugin={plugin} /></span>
}

/** 插件切换或更新后从新封面开始，旧图的异步错误只影响原来的图片实例。 */
export function DesktopShot({ plugin }: { plugin: DesktopPlugin }) {
  const sources = plugin.screenshots ?? []
  return <Shot key={[plugin.id, plugin.version, plugin.installed, ...sources].join('|')} plugin={plugin} sources={sources} />
}

function Shot({ plugin, sources }: { plugin: DesktopPlugin; sources: string[] }) {
  const [index, setIndex] = useState(0)
  const src = sources[index]
  if (src) return <img key={src} src={src} alt="" className="desktop-shot" decoding="async" draggable={false}
    referrerPolicy="no-referrer" onError={() => setIndex(index + 1)} />
  return <DesktopCover plugin={plugin} />
}

/** 标题和说明由卡片负责。没有可用截图时，仅显示插件自己的标识。 */
export function DesktopCover({ plugin }: { plugin: DesktopPlugin }) {
  return <span className="desktop-identity" style={{ '--plugin-tint': plugin.tint } as CSSProperties}>
    <span><DesktopIcon plugin={plugin} /></span>
  </span>
}
