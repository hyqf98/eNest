// 我的插件在原位管理。筛选、更新和翻页共用一份当前安装快照，市场目录刷新后重算有效页。
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowUpIcon, CheckIcon, PencilIcon } from '@renderer/components/icons'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Select } from '@renderer/components/ui/Select'
import { marketPlugins, type DesktopPlugin, type DesktopProps } from './desktop'
import { PluginPageDots } from './DesktopPageDots'
import type { DesktopLayout } from './desktopLayouts'
import type { DefaultWorkspaceController } from './WorkspaceController'

type Actions = Omit<DesktopProps, 'items' | 'total' | 'title' | 'editing' | 'controls' | 'onPick'>

/** 仅管理模式需要构造分类和可更新清单。 */
function ManagementOptions({ installed, matches, english, filter, onFilter, controller }: {
  installed: DesktopPlugin[]; matches: DesktopPlugin[]; english: boolean; filter: string
  onFilter: (filter: string) => void; controller: DefaultWorkspaceController
}) {
  const [updating, setUpdating] = useState(false)
  const categories = new Map(installed.map(plugin => ['category:' + plugin.category, plugin.categoryLabel]))
  const options = [
    { value: 'all', label: english ? 'All' : '全部' },
    { value: 'update', label: english ? 'Updates' : '可更新' },
    { value: 'off', label: english ? 'Disabled' : '已停用' },
    { value: 'open', label: english ? 'Open' : '已打开' },
    ...Array.from(categories, ([value, label]) => ({ value, label })),
  ]
  const updates = matches.filter(plugin => plugin.update && !plugin.busy)

  const updateAll = async () => {
    if (updating) return
    setUpdating(true)
    try {
      // 宿主逐项确认。用户取消、离开或目录已变更时停止提交后续任务。
      for (const plugin of updates) {
        const state = controller.getState()
        if (!state.visible || state.route.page !== 'catalog' || state.basePage !== 'installed') break
        const item = state.catalog?.items.find(item => item.pluginId === plugin.id)
        if (item?.installed && item.latestVersion === plugin.latestVersion) {
          await controller.manage({ type: 'updatePlugin', pluginId: plugin.id }, plugin.id)
        }
      }
    } catch (error) { controller.reportError(error) }
    finally { setUpdating(false) }
  }

  return <>
    <Select value={filter} options={options} className="desk-select" ariaLabel={english ? 'Filter my plugins' : '筛选我的插件'}
      onChange={onFilter} />
    {updates.length > 0 && <IconButton disabled={updating} onClick={updateAll} icon={<ArrowUpIcon />}
      label={english ? `Update group (${updates.length})` : `更新当前筛选的 ${updates.length} 个插件`} />}
  </>
}

export function useInstalledDesktop(plugins: DesktopPlugin[], layout: DesktopLayout, actions: Actions,
  controller: DefaultWorkspaceController) {
  const { english } = actions
  const { Desktop } = layout
  const [filter, setFilter] = useState('')
  const [offset, setOffset] = useState(0)
  const installed = useMemo(() => {
    const local = plugins.filter(plugin => plugin.installed)
    return layout.order?.(local) ?? local
  }, [plugins, layout])
  const hasInstalled = installed.length > 0
  const editing = hasInstalled && Boolean(filter)
  const title = hasInstalled ? (english ? 'My plugins' : '我的插件') : (english ? 'Recommended' : '推荐插件')
  const matches = useMemo(() => {
    if (!hasInstalled) return marketPlugins(plugins).slice(0, 9)
    if (!filter || filter === 'all') return installed
    return installed.filter(plugin => {
      switch (filter) {
        case 'update': return plugin.update
        case 'off': return !plugin.enabled
        case 'open': return plugin.open
        default: return 'category:' + plugin.category === filter
      }
    })
  }, [hasInstalled, plugins, installed, filter])
  const size = layout.pageSize ?? Math.max(1, matches.length)
  const count = Math.ceil(matches.length / size)
  const page = Math.max(0, Math.min(offset, count - 1))
  const items = useMemo(() => count > 1 ? matches.slice(page * size, (page + 1) * size) : matches, [matches, count, page, size])
  const finish = useCallback(() => {
    setFilter('')
    if (filter !== 'all') setOffset(0)
  }, [filter])
  useEffect(() => {
    if (!hasInstalled) setFilter('')
    else if (!matches.length && filter.startsWith('category:')) setFilter('all')
    if (page !== offset) setOffset(page)
  }, [hasInstalled, page, offset, filter, matches.length])

  const controls = useMemo(() => hasInstalled && <div className="desk-manage">
    {editing && <ManagementOptions installed={installed} matches={matches} english={english} filter={filter}
      controller={controller} onFilter={value => { setFilter(value); setOffset(0) }} />}
    <IconButton aria-pressed={editing} onClick={() => editing ? finish() : setFilter('all')}
      label={editing ? (english ? 'Done' : '完成') : (english ? 'Manage plugins' : '管理插件')}
      icon={editing ? <CheckIcon /> : <PencilIcon />} />
  </div>, [hasInstalled, editing, installed, matches, english, filter, controller, finish])
  const content = <>
    <Desktop {...actions} title={title} editing={editing} items={items} total={matches.length}
      controls={controls} onPick={editing || !hasInstalled ? actions.onDetail : actions.onLaunch} />
    {count > 1 && <PluginPageDots label={english ? 'My plugin pages' : '我的插件分页'}
      english={english} page={page} count={count} onChange={setOffset} />}
  </>
  return { editing, title, hasInstalled, content, finish }
}
