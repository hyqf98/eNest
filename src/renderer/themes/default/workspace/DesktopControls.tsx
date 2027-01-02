// 卡片入口与右键菜单共享同一份插件操作，菜单通过公共弹层处理碰撞、键盘和焦点恢复。
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { toTabId } from '@shared/plugin/identity'
import { ArrowUpIcon, EyeIcon, PackagePlusIcon, PlayIcon, PlugIcon, PlusIcon, SearchIcon, Trash2Icon, UnplugIcon, XIcon } from '@renderer/components/icons'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@renderer/components/ui/DropdownMenu'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Switch } from '@renderer/components/ui/Switch'
import type { DesktopPlugin, DesktopProps } from './desktop'
import type { DefaultWorkspaceController } from './WorkspaceController'
import { DesktopIcon } from './DesktopMedia'
import { formatPluginPackageSize } from './pluginPresentation'

type PluginControl = { plugin: DesktopPlugin; desk: DesktopProps }

/** 市场与桌面共用无底色提示，筛选控件放在状态播报区域之外。 */
export function DesktopStatus({ icon: Icon = PackagePlusIcon, message, hint, controls }: {
  icon?: typeof PackagePlusIcon; message: string; hint?: string; controls?: ReactNode
}) {
  return <div className="desk-empty">
    <Icon size={44} strokeWidth={1.4} />
    <div role="status">{message}{hint && <p>{hint}</p>}</div>
    {controls}
  </div>
}

export function EmptySelection({ english, controls }: { english: boolean; controls?: ReactNode }) {
  return <DesktopStatus icon={SearchIcon} message={english ? 'No matching plugins' : '没有符合条件的插件'} controls={controls} />
}

/** 市场和桌面根据同一份本地状态选择安装、打开或启用。 */
export function PluginLaunchButton({ plugin, className, onLaunch }: {
  plugin: DesktopPlugin; className: string; onLaunch: DesktopProps['onLaunch']
}) {
  const Icon = !plugin.installed ? PlusIcon : plugin.enabled ? PlayIcon : PlugIcon
  return <IconButton className={className} disabled={plugin.busy} aria-busy={plugin.busy} icon={<Icon />}
    label={plugin.actionLabel + ' ' + plugin.name} onClick={() => onLaunch(plugin)} />
}

/** 快捷更新与启动、详情按钮并列，点击箭头只提交当前插件的更新请求。 */
export function PluginQuickUpdate({ plugin, english, onUpdate, tabIndex }: Pick<DesktopProps, 'english' | 'onUpdate'> & {
  plugin: DesktopPlugin; tabIndex?: number
}) {
  if (!plugin.update || plugin.launching) return null
  const label = english ? `Update ${plugin.name} to ${plugin.latestVersion}` : `将${plugin.name}更新到 ${plugin.latestVersion}`
  return <IconButton className="plugin-quick-update" tabIndex={tabIndex} icon={<ArrowUpIcon strokeWidth={3} />}
    label={plugin.busy ? plugin.name + ' · ' + plugin.status : label} disabled={plugin.busy} aria-busy={plugin.busy}
    onClick={() => onUpdate(plugin)} />
}

/** 玩具屏和沉浸大屏共用同一组主操作，推荐插件仅通过加号安装。 */
export function PrimaryAction({ plugin, desk, className }: PluginControl & { className: string }) {
  if (!desk.editing) return <PluginLaunchButton className={className} plugin={plugin} onLaunch={desk.onLaunch} />
  const common = { className, disabled: plugin.busy, 'aria-busy': plugin.busy }
  if (plugin.update) return <IconButton {...common} icon={<ArrowUpIcon />}
    label={(desk.english ? 'Update ' : '更新 ') + plugin.name} onClick={() => desk.onUpdate(plugin)} />
  return <IconButton {...common} icon={<EyeIcon />} label={(desk.english ? 'Details ' : '详情 ') + plugin.name}
    onClick={event => desk.onDetail(plugin, event.currentTarget)} />
}

export function PluginSwitch({ plugin, desk }: PluginControl) {
  const action = plugin.enabled ? (desk.english ? 'Disable' : '停用') : (desk.english ? 'Enable' : '启用')
  return <Switch className="switch tile-switch" checked={plugin.enabled !== false} disabled={plugin.busy}
    aria-label={action + ' ' + plugin.name} title={action} onCheckedChange={() => desk.onToggle(plugin)} />
}

export function TileTools({ plugin, desk }: PluginControl) {
  if (!plugin.installed) return <div className="tile-tools">
    <PrimaryAction className="tile-add" plugin={plugin} desk={desk} />
  </div>
  const more = (desk.english ? 'More actions for ' : '更多操作，') + plugin.name
  const update = (desk.english ? 'Update to ' : '更新到 ') + plugin.latestVersion
  return <div className="tile-tools">
    {desk.editing ? <>
      {plugin.update && <IconButton className="tile-update" label={update} icon={<ArrowUpIcon size={15} />}
        disabled={plugin.busy} onClick={() => desk.onUpdate(plugin)} />}
      <PluginSwitch plugin={plugin} desk={desk} />
    </> : <button type="button" className="tile-more" aria-haspopup="menu" aria-label={more} title={more}
      onClick={event => desk.onMenu(plugin, event)}>•••</button>}
  </div>
}

interface Anchor {
  pluginId: string
  trigger: HTMLElement
  left: number
  top: number
}

export function useDesktopActions(controller: DefaultWorkspaceController, plugins: DesktopPlugin[], english: boolean,
  onDetail: DesktopProps['onDetail'], active: boolean) {
  const [anchor, setAnchor] = useState<Anchor>()
  const target = anchor && plugins.find(plugin => plugin.id === anchor.pluginId && plugin.installed)
  useEffect(() => {
    if (!active || !target) setAnchor(undefined)
  }, [active, target])

  const { actions, manage } = useMemo(() => {
    const openMenu = (plugin: DesktopPlugin, event: MouseEvent) => {
      event.preventDefault()
      if (!plugin.installed || event.target instanceof Element && event.target.closest('.desk-manage')) return
      const trigger = event.currentTarget as HTMLElement
      const rect = trigger.getBoundingClientRect()
      const pointer = event.type === 'contextmenu' && (event.clientX || event.clientY)
      setAnchor({ pluginId: plugin.id, trigger, left: pointer ? event.clientX : rect.right, top: pointer ? event.clientY : rect.bottom })
    }
    const manage = (type: 'setPluginEnabled' | 'updatePlugin' | 'uninstallPlugin' | 'installPlugin', plugin: DesktopPlugin) => {
      const pluginId = plugin.id
      return controller.manage(type === 'setPluginEnabled'
        ? { type, pluginId, enabled: plugin.enabled === false }
        : { type, pluginId }, pluginId)
    }
    const onToggle = (plugin: DesktopPlugin) => void manage('setPluginEnabled', plugin).catch(controller.reportError)
    const onUpdate = (plugin: DesktopPlugin) => void manage('updatePlugin', plugin).catch(controller.reportError)
    const onLaunch = (plugin: DesktopPlugin) => {
      if (plugin.busy) return
      if (!plugin.installed) return void manage('installPlugin', plugin).catch(controller.reportError)
      if (plugin.enabled === false) return onToggle(plugin)
      void controller.action(plugin.open ? { type: 'tabActivate', tabId: toTabId(plugin.id) }
        : { type: 'openPlugin', pluginId: plugin.id }).catch(controller.reportError)
    }
    const actions = { english, onToggle, onUpdate, onLaunch, onDetail, onMenu: openMenu }
    return { actions, manage }
  }, [controller, english, onDetail])
  const { onLaunch, onUpdate, onToggle } = actions
  const menu = anchor && target && active && createPortal(
    <DropdownMenu open modal={false} onOpenChange={open => { if (!open) setAnchor(undefined) }}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-hidden="true" tabIndex={-1} className="plugin-menu-anchor" style={{ left: anchor.left, top: anchor.top }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="plugin-menu" aria-label={target.name}
        onCloseAutoFocus={event => {
          event.preventDefault()
          if (anchor.trigger.isConnected && document.activeElement === document.body) anchor.trigger.focus({ preventScroll: true })
        }}>
        <div className="plugin-menu-identity">
          <span><DesktopIcon plugin={target} /></span>
          <div><strong>{target.name}</strong><small>{[target.version && 'v' + target.version, target.author, formatPluginPackageSize(target.packageSize)].filter(Boolean).join(' · ')}</small></div>
        </div>
        {target.enabled && <DropdownMenuItem disabled={target.busy} onSelect={() => onLaunch(target)}><PlayIcon size={15} />{target.actionLabel}</DropdownMenuItem>}
        {target.open && <DropdownMenuItem disabled={target.busy} onSelect={() => {
          void controller.action({ type: 'tabClose', tabId: toTabId(target.id) }).catch(controller.reportError)
        }}><XIcon size={15} />{english ? 'Close tab' : '关闭标签'}</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => onDetail(target, anchor.trigger.closest<HTMLElement>('[data-pick]') ?? anchor.trigger)}>
          <EyeIcon size={15} />{english ? 'Plugin details' : '插件详情'}
        </DropdownMenuItem>
        {target.enabled && Boolean(target.homeCards?.length) && <>
          <DropdownMenuSeparator />
          {target.homeCards?.map(card => <DropdownMenuItem key={card.id} disabled={target.busy}
            onSelect={() => void controller.action({ type: 'openHomeCard', pluginId: target.id, cardId: card.id }).catch(controller.reportError)}>
            <span className="plugin-menu-glyph" style={{ color: card.color }}>{card.glyph || '↗'}</span>
            <span>{card.title}{card.explain && <small>{card.explain}</small>}</span>
          </DropdownMenuItem>)}
        </>}
        <DropdownMenuSeparator />
        {target.update && <DropdownMenuItem disabled={target.busy} onSelect={() => onUpdate(target)}>
          <ArrowUpIcon size={15} />{english ? 'Update to' : '更新到'} {target.latestVersion}
        </DropdownMenuItem>}
        <DropdownMenuItem disabled={target.busy} onSelect={() => onToggle(target)}>
          {target.enabled ? <UnplugIcon size={15} /> : <PlugIcon size={15} />}
          {target.enabled ? (english ? 'Disable' : '停用插件') : (english ? 'Enable' : '启用插件')}
        </DropdownMenuItem>
        <DropdownMenuItem danger disabled={target.busy} onSelect={() => void manage('uninstallPlugin', target).catch(controller.reportError)}>
          <Trash2Icon size={15} />{english ? 'Uninstall' : '卸载插件'}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>, document.body)
  return { actions, menu }
}
