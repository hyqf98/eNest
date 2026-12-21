/** 已安装插件横条：一排图标直接打开，放不下横向滚动；与首页同一层玻璃，不再是独立的"已安装"页签。 */
import { memo } from 'react'
import type { PluginPresentation } from './pluginPresentation'
import { PluginIcon } from '@renderer/components/PluginIcon'
import { Tooltip, TooltipProvider } from '@renderer/components/ui/Tooltip'

interface Props {
  plugins: PluginPresentation[]
  english: boolean
  onOpen: (id: string) => void
}

export const InstalledRail = memo(function InstalledRail({ plugins, english, onOpen }: Props) {
  return (
    <section className="installed-rail" aria-label={english ? 'Installed plugins' : '已安装插件'}>
      <span className="installed-rail-label">{english ? 'Installed' : '已安装'}</span>
      <div className="installed-rail-scroll">
        <TooltipProvider disableHoverableContent>
          {plugins.map(plugin => {
            const enabled = plugin.enabled !== false
            const label = enabled ? plugin.name : `${plugin.name} · ${english ? 'disabled' : '已停用'}`
            return (
              <Tooltip key={plugin.id} delayDuration={0} content={<span className="installed-rail-tip">{label}</span>}>
                <button type="button" className="installed-rail-item" disabled={!enabled}
                  aria-label={label} onClick={() => onOpen(plugin.id)}>
                  <PluginIcon src={plugin.icon} glyph={plugin.glyph} slot="featured" className="installed-rail-icon" />
                  {enabled && <span className="installed-rail-dot" aria-hidden="true" />}
                </button>
              </Tooltip>
            )
          })}
        </TooltipProvider>
      </div>
    </section>
  )
})
