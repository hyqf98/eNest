/**
 * TraySettingsSection — 设置 → 通用 → 托盘
 * 每个往托盘放了菜单项或卡片的插件一行：插件级开关，展开后可分别关菜单组或单张卡片，
 * 多张卡片时用上移下移调整在面板里的顺序。没有任何插件注册时不显示。
 */
import { useCallback, useEffect, useState } from 'react'
import { ArrowDownIcon, ArrowUpIcon, ChevronRightIcon } from '@renderer/components/icons'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Button } from '@renderer/components/ui/Button'
import { Switch } from '@renderer/components/ui/Switch'
import { useShellStore } from '@renderer/stores/shellStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { shellApi } from '@renderer/services/shellApi'
import { notify } from '@renderer/features/notification/notifyService'
import type { TrayContributionEntry } from '@shared/types/tray'
import { Card } from './SettingsFields'
import { SettingsPluginRow } from './SettingsPluginRow'

/** 开关表里的保留值：表示整个菜单组。 */
const MENU_KEY = 'menu'

export function TraySettingsSection() {
  const { t } = useI18n()
  const [entries, setEntries] = useState<TrayContributionEntry[]>([])
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const plugins = useShellStore(state => state.plugins)

  const load = useCallback(async () => {
    try { setEntries(await shellApi.listTrayContributions()) }
    catch (error) { notify.error(error instanceof Error ? error.message : String(error)) }
    finally { setLoaded(true) }
  }, [])

  useEffect(() => { void load() }, [load])

  // 菜单与卡片来自清单声明：安装、停用、卸载或语言切换后主进程会广播 tray-changed。
  useEffect(() => {
    const off = shellApi.onEvent?.(payload => {
      if (payload.type === 'tray-changed' || payload.type === 'plugins-changed') void load()
    })
    return () => { off?.() }
  }, [load])

  const apply = async (write: () => Promise<TrayContributionEntry[]>, optimistic: TrayContributionEntry[]) => {
    if (busy) return
    setBusy(true)
    const previous = entries
    setEntries(optimistic)
    try { setEntries(await write()) }
    catch (error) {
      setEntries(previous)
      notify.error(error instanceof Error ? error.message : String(error))
    } finally { setBusy(false) }
  }

  const toggle = (entry: TrayContributionEntry, target: 'plugin' | 'menu' | string, enabled: boolean): void => {
    void apply(() => shellApi.setTraySwitch({ pluginId: entry.pluginId, target, disabled: !enabled }),
      entries.map(item => item.pluginId !== entry.pluginId ? item : {
        ...item,
        disabled: enabled ? item.disabled.filter(id => id !== target) : [...item.disabled, target]
      }))
  }

  const move = (entry: TrayContributionEntry, index: number, delta: -1 | 1): void => {
    const order = [...entry.cardOrder]
    const target = index + delta
    if (target < 0 || target >= order.length) return
    const moving = order[index]
    order[index] = order[target]
    order[target] = moving
    void apply(() => shellApi.setTrayCardOrder({ pluginId: entry.pluginId, cardIds: order }),
      entries.map(item => item.pluginId !== entry.pluginId ? item : { ...item, cardOrder: order }))
  }

  // 没有任何插件注册托盘内容时整张卡片不显示。
  if (!loaded || entries.length === 0) return null
  const hasCards = entries.some(entry => !entry.disabled.includes('plugin') && entry.cardOrder.some(id => !entry.disabled.includes(id)))
  const preview = async () => {
    setBusy(true)
    try { await shellApi.previewTrayPanel() }
    catch { notify.error(t('tray.card.openFailed')) }
    finally { setBusy(false) }
  }

  return (
    <Card title={t('tray.settings.title')} hint={t('tray.settings.hint')}
      actions={hasCards && <Button size="sm" disabled={busy} onClick={preview}>{t('tray.card.preview')}</Button>}>
      <div className="tray-settings">
        {entries.map(entry => {
          const pluginEnabled = !entry.disabled.includes('plugin')
          const summary = []
          if (entry.hasCards) summary.push(t('tray.card.cardCount', { count: String(entry.cardTitles.length) }))
          if (entry.hasMenu) summary.push(t('tray.settings.menu'))
          return (
            <details key={entry.pluginId} className="mcp-tool-group">
              <SettingsPluginRow
                as="summary"
                plugin={plugins.find(plugin => plugin.id === entry.pluginId) ?? { id: entry.pluginId, name: entry.pluginName }}
                detail={summary.join(' · ')}
              >
                <Switch
                  checked={pluginEnabled}
                  disabled={busy}
                  onCheckedChange={checked => toggle(entry, 'plugin', checked)}
                  aria-label={t('tray.settings.pluginSwitch', { name: entry.pluginName })}
                  title={t('tray.settings.pluginSwitch', { name: entry.pluginName })}
                />
                <ChevronRightIcon className="mcp-tool-group-caret" size={16} />
              </SettingsPluginRow>
              <div className="mcp-tool-group-body">
                {entry.hasMenu && (
                  <label className="tray-settings__item">
                    <span className="tray-settings__label">{t('tray.settings.menu')}</span>
                    <Switch
                      checked={pluginEnabled && !entry.disabled.includes(MENU_KEY)}
                      disabled={busy || !pluginEnabled}
                      onCheckedChange={checked => toggle(entry, 'menu', checked)}
                      aria-label={t('tray.settings.menuSwitch', { name: entry.pluginName })}
                    />
                  </label>
                )}
                {entry.hasCards && entry.cardOrder.map((cardId, index) => {
                  const card = entry.cardTitles.find(item => item.id === cardId)
                  if (!card) return null
                  return (
                    <div key={cardId} className="tray-settings__item">
                      <span className="tray-settings__label">{card.title}</span>
                      {entry.cardOrder.length > 1 && (
                        <>
                          <IconButton
                            label={t('tray.settings.moveUp', { name: card.title })}
                            disabled={busy || index === 0}
                            onClick={() => move(entry, index, -1)}
                            icon={<ArrowUpIcon size={14} />}
                          />
                          <IconButton
                            label={t('tray.settings.moveDown', { name: card.title })}
                            disabled={busy || index === entry.cardOrder.length - 1}
                            onClick={() => move(entry, index, 1)}
                            icon={<ArrowDownIcon size={14} />}
                          />
                        </>
                      )}
                      <Switch
                        checked={pluginEnabled && !entry.disabled.includes(cardId)}
                        disabled={busy || !pluginEnabled}
                        onCheckedChange={checked => toggle(entry, cardId, checked)}
                        aria-label={t('tray.settings.cardSwitch', { name: card.title })}
                      />
                    </div>
                  )
                })}
              </div>
            </details>
          )
        })}
      </div>
    </Card>
  )
}
